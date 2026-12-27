package main

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// box is a small Linux with one nginx or one single program in it, which obeys signals as the real ones do.
type box struct {
	sync.Mutex
	all    []process
	next   int
	log    []string
	stuck  bool // STOP does nothing
	broken bool // the program does not come back
}

func (b *box) machine() machine {
	return machine{look: b.look, send: b.send, pause: func() { time.Sleep(time.Millisecond) }}
}

func (b *box) look() ([]process, error) {
	b.Lock()
	defer b.Unlock()
	return slices.Clone(b.all), nil
}

func (b *box) send(pid int, signal syscall.Signal) error {
	b.Lock()
	defer b.Unlock()
	at := slices.IndexFunc(b.all, func(p process) bool { return p.pid == pid })
	if at < 0 {
		return syscall.ESRCH
	}
	b.log = append(b.log, fmt.Sprintf("%d:%d", pid, int(signal)))
	p := b.all[at]
	switch signal {
	case sigStop:
		b.all[at].stopped = !b.stuck
	case sigCont:
		b.all[at].stopped = false
		if p.name == "nginx" && p.first && slices.Contains(b.log, fmt.Sprintf("%d:1", pid)) {
			b.start(process{parent: pid, name: "nginx", title: "nginx: worker process"})
		}
	case syscall.SIGKILL:
		b.all = slices.Delete(b.all, at, at+1)
		if p.first && !b.broken {
			p.stopped = false
			b.start(p)
		}
	}
	return nil
}

func (b *box) start(p process) {
	b.next++
	p.pid, p.born = 1000+b.next, uint64(1000+b.next)
	b.all = append(b.all, p)
}

// standing tells which processes are stopped, by pid.
func (b *box) standing() (still, going []int) {
	all, _ := b.look()
	for _, p := range all {
		if p.stopped {
			still = append(still, p.pid)
		} else {
			going = append(going, p.pid)
		}
	}
	return
}

func redis() []process {
	return []process{
		{pid: 7, parent: 1, name: "redis-server", born: 5, first: true, caught: caughtTerm, ports: []int{6379}},
		{pid: 8, parent: 7, name: "redis-server", born: 6},
		{pid: 50, parent: 1, name: "sh", born: 9},
	}
}

func held(t *testing.T, b *box, given string) *service {
	t.Helper()
	parsed, err := parse([]byte(given))
	if err != nil {
		t.Fatal(err)
	}
	s := &service{config: parsed, machine: b.machine()}
	if _, err := s.hook(nil); err != nil {
		t.Fatal(err)
	}
	return s
}

const restartRedis = `{"hold":1000,"programs":[{"program":"redis-server","how":"restart"}]}`

func TestACloneNeverRunsAHeldProgramAgain(t *testing.T) {
	b := &box{all: redis()}
	s := held(t, b, restartRedis)
	if still, going := b.standing(); !slices.Equal(still, []int{7, 8}) || !slices.Equal(going, []int{50}) {
		t.Fatalf("before the capture: stopped %v, running %v", still, going)
	}
	if _, err := s.hook([]byte{0x08, afterStartFromPoint}); err != nil {
		t.Fatal(err)
	}
	if want := []string{"7:19", "8:19", "7:9", "8:9"}; !slices.Equal(b.log, want) {
		t.Fatalf("sent %v, want %v", b.log, want)
	}
	// The time for a release ends after the renewal, and must change nothing.
	time.Sleep(1200 * time.Millisecond)
	if len(b.log) != 4 {
		t.Fatalf("sent later: %v", b.log[4:])
	}
}

func TestAHeldReloadEndsTheOldWorkersWithoutWakingThem(t *testing.T) {
	b := &box{all: nginx()}
	s := held(t, b, `{"hold":1000}`)
	if _, err := s.hook([]byte{0x08, afterStartFromPoint}); err != nil {
		t.Fatal(err)
	}
	if want := []string{"40:19", "41:19", "42:19", "40:1", "40:18", "41:9", "42:9"}; !slices.Equal(b.log, want) {
		t.Fatalf("sent %v, want %v", b.log, want)
	}
}

func TestTheSourceGoesOnWhenReleased(t *testing.T) {
	b := &box{all: redis()}
	s := held(t, b, restartRedis)
	if answer, err := s.release(nil); err != nil || !strings.Contains(string(answer), `"held":true`) {
		t.Fatalf("%s %v", answer, err)
	}
	if still, _ := b.standing(); len(still) != 0 {
		t.Fatalf("still stopped: %v", still)
	}
	if answer, _ := s.release(nil); !strings.Contains(string(answer), `"held":false`) {
		t.Fatalf("a second release: %s", answer)
	}
	// A release must not cut short the hold of the next capture.
	time.Sleep(600 * time.Millisecond)
	if _, err := s.hook(nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(700 * time.Millisecond)
	if still, _ := b.standing(); len(still) != 2 {
		t.Fatalf("the first hold's end freed the second: stopped %v", still)
	}
}

func TestTheSourceGoesOnByItself(t *testing.T) {
	b := &box{all: redis()}
	held(t, b, restartRedis)
	time.Sleep(700 * time.Millisecond)
	if still, _ := b.standing(); len(still) != 2 {
		t.Fatalf("it went on too early: stopped %v", still)
	}
	for range 100 {
		if still, _ := b.standing(); len(still) == 0 {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("it never went on")
}

func TestAWokenMachineGoesOnUnchanged(t *testing.T) {
	b := &box{all: redis()}
	s := held(t, b, restartRedis)
	if _, err := s.hook([]byte{0x08, afterWake}); err != nil {
		t.Fatal(err)
	}
	if want := []string{"7:19", "8:19", "7:18", "8:18"}; !slices.Equal(b.log, want) {
		t.Fatalf("sent %v, want %v", b.log, want)
	}
}

func TestAProgramThatDoesNotStopIsLetGo(t *testing.T) {
	b := &box{all: redis(), stuck: true}
	got, err := b.machine().freeze([]string{"redis-server"}, time.Now().Add(20*time.Millisecond))
	if err == nil || len(got) != 2 {
		t.Fatalf("%v %v", got, err)
	}
}

func TestAHeldProgramThatFailsToRenewIsReported(t *testing.T) {
	b := &box{all: redis(), broken: true}
	s := held(t, b, restartRedis)
	if err := s.renewAll(time.Now().Add(20 * time.Millisecond)); err == nil {
		t.Fatal("a program that did not come back was taken as renewed")
	}
}
