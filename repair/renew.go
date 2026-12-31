package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"syscall"
	"time"
)

// Rule says how one program gets new random state.
//
// "reload" suits a program that replaces its workers on HUP, as nginx does: the new ones are seeded afresh and open
// connections are kept. "restart" ends the program and leaves it to init to start it again, which loses what it held
// in memory, so it is never done unless the config asks.
type Rule struct {
	Program string `json:"program"`
	How     string `json:"how"`
}

type Result struct {
	Rule
	Renewed bool   `json:"renewed"`
	Millis  int64  `json:"ms"`
	Why     string `json:"why,omitempty"`
}

// usual is what happens without a config: only what costs a program nothing.
var usual = []Rule{{Program: "nginx", How: "reload"}}

type config struct {
	rules []Rule
	asked bool          // the rules come from the config
	hold  time.Duration // the longest the programs stand still for a capture, or 0 to leave them running
	keep  bool          // keep /etc/machine-id as the point had it
	keys  bool          // keep the SSH host keys as the point had them
}

func parse(given []byte) (config, error) {
	usually := config{rules: usual}
	var parsed struct {
		Hold      int64  `json:"hold"` // milliseconds
		Programs  []Rule `json:"programs"`
		MachineID *bool  `json:"machine_id"` // false keeps the point's /etc/machine-id
		HostKeys  *bool  `json:"host_keys"`  // false keeps the point's SSH host keys
	}
	if len(given) > 0 {
		if err := json.Unmarshal(given, &parsed); err != nil {
			return config{}, fmt.Errorf("the config cannot be read: %w", err)
		}
	}
	if parsed.Hold != 0 && (parsed.Hold < 1000 || parsed.Hold > 30000) {
		return config{}, fmt.Errorf("hold must be 1000 to 30000 milliseconds, not %d", parsed.Hold)
	}
	usually.hold = time.Duration(parsed.Hold) * time.Millisecond
	usually.keep = parsed.MachineID != nil && !*parsed.MachineID
	usually.keys = parsed.HostKeys != nil && !*parsed.HostKeys
	if parsed.Programs == nil {
		return usually, nil
	}
	for _, rule := range parsed.Programs {
		if rule.Program == "" {
			return config{}, errors.New("a rule names no program")
		}
		if rule.How != "reload" && rule.How != "restart" {
			return config{}, fmt.Errorf("%s: how must be reload or restart, not %q", rule.Program, rule.How)
		}
	}
	return config{rules: parsed.Programs, asked: true, hold: usually.hold, keep: usually.keep, keys: usually.keys}, nil
}

// machine is what a renewal needs of the system, so that tests can stand in for it.
type machine struct {
	look  func() ([]process, error)
	send  func(pid int, signal syscall.Signal) error
	pause func()
}

// renew applies one rule and returns once the program is seen to have new processes, or the time is up. A held program
// stands still, and none of its processes with copied state may run again.
func (m machine) renew(rule Rule, held bool, until time.Time) error {
	all, err := m.look()
	if err != nil {
		return err
	}
	old := heads(all, rule.Program)
	if len(old) == 0 {
		return errors.New("it is not running")
	}
	if held && rule.How == "restart" {
		// To handle TERM they would have to go on first, and could answer meanwhile.
		for _, p := range named(all, []string{rule.Program}) {
			if err := m.send(p.pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
				return err
			}
		}
	}
	for _, head := range old {
		if held && rule.How == "restart" {
			break
		}
		signal := syscall.SIGHUP
		if rule.How == "restart" {
			signal = syscall.SIGTERM
			if deaf(head) {
				signal = syscall.SIGKILL
			}
		} else if !head.handles(int(signal)) {
			return errors.New("it does not handle HUP, so it cannot be reloaded")
		}
		if err := m.send(head.pid, signal); err != nil {
			return err
		}
		if held {
			// Only the one that starts the workers goes on. It answers nobody itself.
			if err := m.send(head.pid, sigCont); err != nil {
				return err
			}
		}
	}
	killed := map[int]bool{}
	for {
		now, err := m.look()
		if err != nil {
			return err
		}
		for _, p := range now {
			// Node.js handles TERM once, to tidy up, then sends it to itself again without a handler, and stays.
			if rule.How == "restart" && !killed[p.pid] && deaf(p) && slices.ContainsFunc(old, func(o process) bool { return same(o, p) && !deaf(o) }) {
				killed[p.pid] = true
				if err := m.send(p.pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
					return err
				}
			}
		}
		for _, head := range old {
			if !held || rule.How != "reload" || !hasFresh(all, now, head) {
				continue
			}
			// New workers have taken over the listening sockets, so the stopped ones can end without a word.
			for _, p := range children(all, head) {
				if !killed[p.pid] && slices.ContainsFunc(now, func(o process) bool { return same(o, p) }) {
					killed[p.pid] = true
					if err := m.send(p.pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
						return err
					}
				}
			}
		}
		waiting := ""
		for _, head := range old {
			if rule.How == "restart" {
				waiting = restarted(now, head)
			} else {
				waiting = reloaded(all, now, head)
			}
			if waiting != "" {
				break
			}
		}
		if waiting == "" {
			return nil
		}
		if !time.Now().Before(until) {
			return errors.New(waiting)
		}
		m.pause()
	}
}

// deaf tells of a program that TERM cannot end: the kernel drops one that process 1 of a namespace does not handle.
// Nothing of the program would have run on it anyway, so ending it with KILL takes nothing from it.
func deaf(p process) bool { return p.first && !p.handles(int(syscall.SIGTERM)) }

func same(a, b process) bool { return a.pid == b.pid && a.born == b.born }

func restarted(now []process, old process) string {
	if slices.ContainsFunc(now, func(p process) bool { return same(p, old) }) {
		return "it did not end in time"
	}
	for _, p := range heads(now, old.name) {
		if !slices.ContainsFunc(old.ports, func(port int) bool { return !slices.Contains(p.ports, port) }) {
			return ""
		}
	}
	return "it ended, and was not listening again in time"
}

func reloaded(before, now []process, head process) string {
	past := children(before, head)
	if len(past) == 0 {
		return "it has no workers to replace"
	}
	if !hasFresh(before, now, head) {
		return "no new worker has started"
	}
	for _, p := range children(now, head) {
		if slices.ContainsFunc(past, func(o process) bool { return same(p, o) }) && !strings.Contains(p.title, "shutting down") {
			return "an old worker still takes requests"
		}
	}
	return ""
}

func hasFresh(before, now []process, head process) bool {
	past := children(before, head)
	return slices.ContainsFunc(children(now, head), func(p process) bool {
		return !slices.ContainsFunc(past, func(o process) bool { return same(p, o) })
	})
}
