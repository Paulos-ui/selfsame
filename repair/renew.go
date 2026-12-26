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

func rules(config []byte) (given []Rule, asked bool, err error) {
	var parsed *struct {
		Programs []Rule `json:"programs"`
	}
	if len(config) > 0 {
		if err := json.Unmarshal(config, &parsed); err != nil {
			return nil, false, fmt.Errorf("the config cannot be read: %w", err)
		}
	}
	if parsed == nil {
		return usual, false, nil
	}
	for _, rule := range parsed.Programs {
		if rule.Program == "" {
			return nil, false, errors.New("a rule names no program")
		}
		if rule.How != "reload" && rule.How != "restart" {
			return nil, false, fmt.Errorf("%s: how must be reload or restart, not %q", rule.Program, rule.How)
		}
	}
	return parsed.Programs, true, nil
}

// machine is what a renewal needs of the system, so that tests can stand in for it.
type machine struct {
	look  func() ([]process, error)
	send  func(pid int, signal syscall.Signal) error
	pause func()
}

// renew applies one rule and returns once the program is seen to have new processes, or the time is up.
func (m machine) renew(rule Rule, until time.Time) error {
	all, err := m.look()
	if err != nil {
		return err
	}
	old := heads(all, rule.Program)
	if len(old) == 0 {
		return errors.New("it is not running")
	}
	for _, head := range old {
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
	fresh := false
	for _, p := range children(now, head) {
		if !slices.ContainsFunc(past, func(o process) bool { return same(p, o) }) {
			fresh = true
		} else if !strings.Contains(p.title, "shutting down") {
			return "an old worker still takes requests"
		}
	}
	if !fresh {
		return "no new worker has started"
	}
	return ""
}
