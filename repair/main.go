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

const afterStartFromPoint = 1

type service struct {
	sync.Mutex
	machine machine
	rules   []Rule
	asked   bool
	last    []Result
}

func (s *service) configure(request []byte) ([]byte, error) {
	_, config, err := field(request, 1)
	if err != nil {
		return nil, err
	}
	given, asked, err := rules(config)
	if err != nil {
		return nil, err
	}
	s.Lock()
	defer s.Unlock()
	s.rules, s.asked = given, asked
	return []byte{0x08, 1}, nil
}

func (s *service) hook(request []byte) ([]byte, error) {
	moment, _, err := field(request, 1)
	if err != nil {
		return nil, err
	}
	if moment != afterStartFromPoint {
		return []byte{0x08, 1}, nil
	}
	s.Lock()
	defer s.Unlock()
	if err := s.renewAll(time.Now().Add(patience)); err != nil {
		return nil, err
	}
	return []byte{0x08, 1}, nil
}

// renewAll works on every program at once, as they share the time init gives.
func (s *service) renewAll(until time.Time) error {
	rules := s.rules
	if !s.asked {
		// The usual rules are a guess at what runs here. One without its program has nothing to do.
		all, err := s.machine.look()
		if err != nil {
			return err
		}
		rules = nil
		for _, rule := range s.rules {
			if len(heads(all, rule.Program)) > 0 {
				rules = append(rules, rule)
			}
		}
	}
	results := make([]Result, len(rules))
	var wait sync.WaitGroup
	for i, rule := range rules {
		wait.Add(1)
		go func() {
			defer wait.Done()
			began := time.Now()
			err := s.machine.renew(rule, until)
			results[i] = Result{Rule: rule, Renewed: err == nil, Millis: time.Since(began).Milliseconds()}
			if err != nil {
				results[i].Why = err.Error()
			}
		}()
	}
	wait.Wait()
	s.last = results
	var failed []string
	for _, r := range results {
		log.Printf("%s %s: renewed=%t in %d ms %s", r.How, r.Program, r.Renewed, r.Millis, r.Why)
		if !r.Renewed {
			failed = append(failed, r.Program+": "+r.Why)
		}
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
	s := &service{rules: usual, machine: machine{
		look:  func() ([]process, error) { return processes("/proc") },
		send:  kill,
		pause: func() { time.Sleep(10 * time.Millisecond) },
	}}
	var protocols http.Protocols
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{Handler: serve(s.methods()), Protocols: &protocols}
	log.Fatal(server.Serve(listener))
}
