package main

import (
	"encoding/json"
	"errors"
	"log"
	"slices"
	"syscall"
	"time"
)

// Holding closes the time in which a clone answers from copied state. The programs are stopped before a capture, so a
// clone starts with them stopped, and only a renewal gets them going there. The source has the same memory and cannot
// tell that it is not the clone, so whoever captures calls Release on it. A call reaches one machine, never its clones.
// Without that call the source goes on by itself after the time the config gives.

// Linux's numbers, on x86-64 and arm64. The syscall package lacks these names on other systems, where only tests run.
const (
	sigCont = syscall.Signal(18)
	sigStop = syscall.Signal(19)
)

const tick = 50 * time.Millisecond

// A capture goes on without a service that takes longer than five seconds.
const freezeWithin = 2 * time.Second

func named(all []process, names []string) []process {
	var out []process
	for _, p := range all {
		if slices.Contains(names, p.name) {
			out = append(out, p)
		}
	}
	return out
}

// freeze stops every process of the programs, and returns once all are seen to stand still.
func (m machine) freeze(names []string, until time.Time) ([]process, error) {
	var sent []process
	for {
		all, err := m.look()
		if err != nil {
			return sent, err
		}
		still := true
		for _, p := range named(all, names) {
			if !slices.ContainsFunc(sent, func(o process) bool { return same(o, p) }) {
				// One that ended by itself needs no stopping.
				if err := m.send(p.pid, sigStop); err != nil && !errors.Is(err, syscall.ESRCH) {
					return sent, err
				}
				sent = append(sent, p)
				still = false
			} else if !p.stopped {
				still = false
			}
		}
		if still {
			return sent, nil
		}
		if !time.Now().Before(until) {
			return sent, errors.New("the programs did not stop in time")
		}
		m.pause()
	}
}

func (m machine) thaw(held []process) error {
	all, err := m.look()
	if err != nil {
		return err
	}
	var failed error
	for _, p := range all {
		if slices.ContainsFunc(held, func(o process) bool { return same(o, p) }) {
			if err := m.send(p.pid, sigCont); err != nil && !errors.Is(err, syscall.ESRCH) {
				failed = err
			}
		}
	}
	return failed
}

// holdAll stops the programs before a capture. The caller has the lock, as in all that follows.
func (s *service) holdAll() error {
	if s.config.hold == 0 {
		return nil
	}
	rules, err := s.present()
	if err != nil {
		return err
	}
	var names []string
	for _, rule := range rules {
		names = append(names, rule.Program)
	}
	began := time.Now()
	held, err := s.machine.freeze(names, began.Add(freezeWithin))
	if err != nil {
		return errors.Join(err, s.machine.thaw(held))
	}
	if len(held) == 0 {
		return nil
	}
	s.held, s.since = held, began
	s.turn++
	go s.letGo(s.turn, int(s.config.hold/tick))
	return nil
}

// letGo ends a hold that nobody released. It counts naps and not the clock, which may leap when a machine starts from
// a point, and would then free a clone's programs before their renewal.
func (s *service) letGo(turn, naps int) {
	for range naps {
		time.Sleep(tick)
	}
	s.Lock()
	defer s.Unlock()
	if s.turn == turn && s.held != nil {
		log.Printf("nobody released the programs in %s, so they go on", s.config.hold)
		if err := s.goOn(); err != nil {
			log.Print(err)
		}
	}
}

func (s *service) goOn() error {
	held := s.held
	s.held = nil
	return s.machine.thaw(held)
}

// release lets the source go on after its capture, for `vx machine call`. It answers how long the programs stood still.
func (s *service) release([]byte) ([]byte, error) {
	s.Lock()
	defer s.Unlock()
	answer := struct {
		Held   bool  `json:"held"`
		Millis int64 `json:"ms"`
	}{Held: s.held != nil}
	if answer.Held {
		if err := s.goOn(); err != nil {
			return nil, err
		}
		answer.Millis = time.Since(s.since).Milliseconds()
	}
	out, err := json.Marshal(answer)
	return append(out, '\n'), err
}
