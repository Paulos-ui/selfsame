// Selfsame's repair: a virtax guest service that gives programs new random state in a machine started from a point.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// Init waits five seconds for an answer to a hook. The rest is for the answer's way back.
const patience = 4500 * time.Millisecond

const (
	beforeCapture       = 0
	afterStartFromPoint = 1
	afterWake           = 2
)

type service struct {
	sync.Mutex
	machine machine
	config  config
	last    []Result

	root  string    // where the machine's files are, / unless a test says otherwise
	held  []process // what stands still for a capture
	since time.Time
	turn  int
}

func (s *service) configure(request []byte) ([]byte, error) {
	_, given, err := field(request, 1)
	if err != nil {
		return nil, err
	}
	parsed, err := parse(given)
	if err != nil {
		return nil, err
	}
	s.Lock()
	defer s.Unlock()
	s.config = parsed
	return []byte{0x08, 1}, nil
}

func (s *service) hook(request []byte) ([]byte, error) {
	moment, _, err := field(request, 1)
	if err != nil {
		return nil, err
	}
	s.Lock()
	defer s.Unlock()
	switch moment {
	case beforeCapture:
		err = s.holdAll()
	case afterStartFromPoint:
		err = s.renewAll(time.Now().Add(patience))
	case afterWake:
		// It is the same machine, so nothing repeats.
		if s.held != nil {
			err = s.goOn()
		}
	}
	if err != nil {
		return nil, err
	}
	return []byte{0x08, 1}, nil
}

// present gives the rules to follow. The usual ones are a guess at what runs here, so one without its program is left out.
func (s *service) present() ([]Rule, error) {
	if s.config.asked {
		return s.config.rules, nil
	}
	all, err := s.machine.look()
	if err != nil {
		return nil, err
	}
	var rules []Rule
	for _, rule := range s.config.rules {
		if len(heads(all, rule.Program)) > 0 {
			rules = append(rules, rule)
		}
	}
	return rules, nil
}

// renewAll works on every program at once, as they share the time init gives. A held one that cannot be renewed stays
// stopped: no answer is better than a copied one.
func (s *service) renewAll(until time.Time) error {
	held := s.held
	s.held = nil
	rules, err := s.present()
	if err != nil {
		return err
	}
	results := make([]Result, len(rules))
	var identity error
	if !s.config.keep && s.root != "" {
		began := time.Now()
		var written []string
		written, identity = renewIdentity(s.root)
		if identity != nil || len(written) > 0 {
			r := Result{Rule: Rule{Program: "/etc/machine-id", How: "rewrite"}, Renewed: identity == nil, Millis: time.Since(began).Milliseconds()}
			if identity != nil {
				r.Why = identity.Error()
			}
			defer func() { s.last = append(s.last, r) }()
		}
	}
	var wait sync.WaitGroup
	var keys *Result
	if !s.config.keys && s.root != "" {
		// Beside the programs, for an RSA key can take a while to make.
		wait.Add(1)
		go func() {
			defer wait.Done()
			began := time.Now()
			written, kept, err := renewHostKeys(s.root)
			if err == nil && len(written) > 0 && s.root == "/" {
				err = s.machine.reloadSSH(until)
			}
			for path, why := range kept {
				log.Printf("kept %s: %s", path, why)
			}
			if err != nil || len(written) > 0 {
				keys = &Result{Rule: Rule{Program: "/etc/ssh host keys", How: "rewrite"}, Renewed: err == nil, Millis: time.Since(began).Milliseconds()}
				if err != nil {
					keys.Why = err.Error()
				}
			}
		}()
	}
	for i, rule := range rules {
		wait.Add(1)
		go func() {
			defer wait.Done()
			began := time.Now()
			err := s.machine.renew(rule, len(named(held, []string{rule.Program})) > 0, until)
			results[i] = Result{Rule: rule, Renewed: err == nil, Millis: time.Since(began).Milliseconds()}
			if err != nil {
				results[i].Why = err.Error()
			}
		}()
	}
	wait.Wait()
	if keys != nil {
		results = append(results, *keys)
	}
	s.last = results
	var failed []string
	for _, r := range results {
		log.Printf("%s %s: renewed=%t in %d ms %s", r.How, r.Program, r.Renewed, r.Millis, r.Why)
		if !r.Renewed {
			failed = append(failed, r.Program+": "+r.Why)
		}
	}
	if identity != nil {
		failed = append(failed, "/etc/machine-id: "+identity.Error())
	}
	if len(failed) > 0 {
		return errors.New(strings.Join(failed, "; "))
	}
	return nil
}

// report answers with the last renewal as JSON, for `vx machine call`.
func (s *service) report([]byte) ([]byte, error) {
	s.Lock()
	defer s.Unlock()
	if s.last == nil {
		return []byte("[]\n"), nil
	}
	out, err := json.Marshal(s.last)
	return append(out, '\n'), err
}

func (s *service) methods() map[string]method {
	return map[string]method{
		"/virtax.init.Guest/Configure": s.configure,
		"/virtax.init.Guest/Hook":      s.hook,
		"/selfsame.Repair/Last":        s.report,
		"/selfsame.Repair/Release":     s.release,
	}
}

func main() {
	log.SetFlags(0)
	log.SetPrefix("selfsame: ")
	if len(os.Args) < 2 || strings.HasPrefix(os.Args[len(os.Args)-1], "-") {
		fmt.Fprintln(os.Stderr, "virtax starts this program with the path of its socket as the last argument")
		os.Exit(2)
	}
	socket := os.Args[len(os.Args)-1]
	if err := os.Remove(socket); err != nil && !os.IsNotExist(err) {
		log.Fatal(err)
	}
	listener, err := net.Listen("unix", socket)
	if err != nil {
		log.Fatal(err)
	}
	s := &service{root: "/", config: config{rules: usual}, machine: machine{
		look:  func() ([]process, error) { return processes("/proc") },
		send:  kill,
		pause: func() { time.Sleep(10 * time.Millisecond) },
	}}
	var protocols http.Protocols
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{Handler: serve(s.methods()), Protocols: &protocols}
	log.Fatal(server.Serve(listener))
}
