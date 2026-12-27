package main

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
)

const caughtTerm = 1 << (syscall.SIGTERM - 1)

func nginx() []process {
	return []process{
		{pid: 40, parent: 1, name: "nginx", born: 100, caught: 1, first: true, ports: []int{8080}, title: "nginx: master process nginx"},
		{pid: 41, parent: 40, name: "nginx", born: 101, title: "nginx: worker process"},
		{pid: 42, parent: 40, name: "nginx", born: 101, title: "nginx: worker process"},
		{pid: 50, parent: 1, name: "sh", born: 90},
	}
}

// acts plays the system: each look gives the next picture, and the last one stays.
func acts(sent *[]syscall.Signal, pictures ...[]process) machine {
	at := 0
	return machine{
		look: func() ([]process, error) {
			picture := pictures[min(at, len(pictures)-1)]
			at++
			return picture, nil
		},
		send:  func(_ int, signal syscall.Signal) error { *sent = append(*sent, signal); return nil },
		pause: func() { time.Sleep(time.Millisecond) },
	}
}

func TestReloadWaitsUntilOldWorkersTakeNoRequests(t *testing.T) {
	mixed := append(nginx(), process{pid: 60, parent: 40, name: "nginx", born: 200, title: "nginx: worker process"})
	closing := append(nginx(), process{pid: 60, parent: 40, name: "nginx", born: 200, title: "nginx: worker process"})
	closing[1].title, closing[2].title = "nginx: worker process is shutting down", "nginx: worker process is shutting down"

	var sent []syscall.Signal
	if err := acts(&sent, nginx(), nginx(), mixed, closing).renew(Rule{"nginx", "reload"}, false, time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if len(sent) != 1 || sent[0] != syscall.SIGHUP {
		t.Fatalf("sent %v", sent)
	}
	err := acts(&sent, nginx(), mixed).renew(Rule{"nginx", "reload"}, false, time.Now().Add(20*time.Millisecond))
	if err == nil || !strings.Contains(err.Error(), "old worker") {
		t.Fatalf("a reload that is not done was taken as done: %v", err)
	}
}

func TestReloadRefusesAProgramThatWouldDieOfIt(t *testing.T) {
	var sent []syscall.Signal
	plain := []process{{pid: 7, parent: 1, name: "node", born: 5}}
	if err := acts(&sent, plain).renew(Rule{"node", "reload"}, false, time.Now()); err == nil || len(sent) != 0 {
		t.Fatalf("err %v, sent %v", err, sent)
	}
}

func TestRestartEndsWithListeningAgain(t *testing.T) {
	old := process{pid: 7, parent: 1, name: "redis-server", born: 5, caught: caughtTerm, first: true, ports: []int{6379}}
	deaf := process{pid: 9, parent: 1, name: "redis-server", born: 50}
	ready := deaf
	ready.ports = []int{6379}
	var sent []syscall.Signal
	rule := Rule{"redis-server", "restart"}
	if err := acts(&sent, []process{old}, []process{old}, nil, []process{deaf}, []process{ready}).renew(rule, false, time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if len(sent) != 1 || sent[0] != syscall.SIGTERM {
		t.Fatalf("sent %v", sent)
	}
	for want, picture := range map[string][]process{"did not end": {old}, "not listening": {deaf}} {
		if err := acts(&sent, []process{old}, picture).renew(rule, false, time.Now().Add(20*time.Millisecond)); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("want %q, got %v", want, err)
		}
	}
}

func TestRestartKillsAFirstProcessThatIgnoresTerm(t *testing.T) {
	old := process{pid: 7, parent: 1, name: "node", born: 5, first: true}
	var sent []syscall.Signal
	if err := acts(&sent, []process{old}, []process{{pid: 9, parent: 1, name: "node", born: 6}}).renew(Rule{"node", "restart"}, false, time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if sent[0] != syscall.SIGKILL {
		t.Fatalf("sent %v", sent)
	}
}

// As Node.js does: it handles the first TERM by dropping its handler and sending TERM to itself, which does nothing.
func TestRestartEndsAProgramThatDropsItsHandler(t *testing.T) {
	old := process{pid: 7, parent: 1, name: "node", born: 5, first: true, caught: caughtTerm, ports: []int{8080}}
	dropped := old
	dropped.caught = 0
	again := process{pid: 9, parent: 1, name: "node", born: 60, first: true, caught: caughtTerm, ports: []int{8080}}
	var sent []syscall.Signal
	if err := acts(&sent, []process{old}, []process{old}, []process{dropped}, []process{dropped}, []process{again}).renew(Rule{"node", "restart"}, false, time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(sent, []syscall.Signal{syscall.SIGTERM, syscall.SIGKILL}) {
		t.Fatalf("sent %v", sent)
	}
}

func TestConfig(t *testing.T) {
	for _, none := range []string{"", "null", `{"hold":2000}`} {
		if got, err := parse([]byte(none)); err != nil || got.asked || len(got.rules) != 1 || got.rules[0].How != "reload" || (got.hold > 0) != strings.Contains(none, "hold") {
			t.Errorf("%q: %+v %v", none, got, err)
		}
	}
	if got, err := parse([]byte(`{"hold":1500,"programs":[{"program":"redis-server","how":"restart"}]}`)); err != nil || !got.asked || got.hold != 1500*time.Millisecond || got.rules[0].Program != "redis-server" {
		t.Errorf("%+v %v", got, err)
	}
	for _, bad := range []string{`{`, `{"programs":[{"program":"a","how":"kill"}]}`, `{"programs":[{"how":"restart"}]}`, `{"hold":10}`, `{"hold":-1}`, `{"hold":60000}`} {
		if _, err := parse([]byte(bad)); err == nil {
			t.Errorf("%s was taken", bad)
		}
	}
}

// As init calls it: gRPC over HTTP/2, on a unix socket where the repair really runs.
func TestInitCanCallIt(t *testing.T) {
	var sent []syscall.Signal
	fresh := []process{nginx()[0], {pid: 60, parent: 40, name: "nginx", born: 200}}
	// The first look is for the usual rules, the second is the renewal's own.
	s := &service{config: config{rules: usual}, machine: acts(&sent, nginx(), nginx(), fresh)}
	network, address := "tcp", "127.0.0.1:0"
	if runtime.GOOS == "linux" {
		network, address = "unix", filepath.Join(t.TempDir(), "s.sock")
	}
	listener, err := net.Listen(network, address)
	if err != nil {
		t.Fatal(err)
	}
	var protocols http.Protocols
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{Handler: serve(s.methods()), Protocols: &protocols}
	go server.Serve(listener)
	defer server.Close()
	client := &http.Client{Transport: &http.Transport{Protocols: &protocols, DialContext: func(context.Context, string, string) (net.Conn, error) {
		return net.Dial(network, listener.Addr().String())
	}}}

	call := func(path string, message []byte) (status, answer string) {
		t.Helper()
		request, _ := http.NewRequest("POST", "http://init"+path, bytes.NewReader(frame(message)))
		request.Header.Set("Content-Type", "application/grpc")
		response, err := client.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, _ := io.ReadAll(response.Body)
		if len(body) >= 5 {
			body = body[5:]
		}
		return response.Trailer.Get("Grpc-Status"), string(body)
	}

	if status, _ := call("/virtax.init.Guest/Configure", append([]byte{0x0a, 4}, "null"...)); status != "0" {
		t.Fatalf("configure: %s", status)
	}
	// Without a hold there is nothing to do before a capture.
	if status, _ := call("/virtax.init.Guest/Hook", nil); status != "0" || len(sent) != 0 {
		t.Fatalf("before-capture: %s, sent %v", status, sent)
	}
	if status, _ := call("/virtax.init.Guest/Hook", []byte{0x08, afterStartFromPoint}); status != "0" || len(sent) != 1 {
		t.Fatalf("after-start-from-point: %s, sent %v", status, sent)
	}
	if _, answer := call("/selfsame.Repair/Last", nil); !strings.Contains(answer, `"renewed":true`) {
		t.Fatalf("last: %s", answer)
	}
	if status, _ := call("/virtax.init.Guest/Configure", append([]byte{0x0a, 1}, '{')); status != "13" {
		t.Fatalf("a broken config was taken: %s", status)
	}
	if status, _ := call("/nothing", nil); status != "12" {
		t.Fatalf("unknown method: %s", status)
	}
}
