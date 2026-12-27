package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// process is one running program, as /proc shows it.
type process struct {
	pid, parent int
	name        string // of its file, such as redis-server
	title       string // its command line, which some programs rewrite to say what they do
	born        uint64
	first       bool   // it is process 1 of its own namespace
	caught      uint64 // the signals it handles, one bit each
	ports       []int  // the TCP ports it listens on
	stopped     bool   // every thread of it stands still after a STOP
}

func (p process) handles(signal int) bool { return p.caught&(1<<(signal-1)) != 0 }

func processes(root string) ([]process, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	var all []process
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil {
			continue
		}
		// One that ends while it is read is left out.
		if p, err := read(root, pid); err == nil {
			all = append(all, p)
		}
	}
	return all, nil
}

func read(root string, pid int) (process, error) {
	dir := filepath.Join(root, strconv.Itoa(pid))
	p := process{pid: pid}
	stat, err := os.ReadFile(filepath.Join(dir, "stat"))
	if err != nil {
		return p, err
	}
	// The name stands in brackets and may hold any character, so the rest is read from the last one.
	open, shut := strings.IndexByte(string(stat), '('), strings.LastIndexByte(string(stat), ')')
	if open < 0 || shut < open {
		return p, errors.New("stat cannot be read")
	}
	rest := strings.Fields(string(stat[shut+1:]))
	if len(rest) < 20 {
		return p, errors.New("stat cannot be read")
	}
	if rest[0] == "Z" || rest[0] == "X" {
		return p, errors.New("it has ended")
	}
	p.parent, _ = strconv.Atoi(rest[1])
	p.born, _ = strconv.ParseUint(rest[19], 10, 64)
	p.name = string(stat[open+1 : shut])
	if file, err := os.Readlink(filepath.Join(dir, "exe")); err == nil {
		p.name = strings.TrimSuffix(filepath.Base(file), " (deleted)")
	}
	title, _ := os.ReadFile(filepath.Join(dir, "cmdline"))
	p.title = strings.TrimSpace(strings.ReplaceAll(string(title), "\x00", " "))

	status, _ := os.ReadFile(filepath.Join(dir, "status"))
	for line := range strings.Lines(string(status)) {
		key, value, _ := strings.Cut(line, ":")
		switch key {
		case "SigCgt":
			p.caught, _ = strconv.ParseUint(strings.TrimSpace(value), 16, 64)
		case "NSpid":
			ids := strings.Fields(value)
			p.first = len(ids) > 0 && ids[len(ids)-1] == "1"
		}
	}
	p.ports = ports(dir)
	p.stopped = stopped(dir)
	return p, nil
}

func stopped(dir string) bool {
	threads, err := os.ReadDir(filepath.Join(dir, "task"))
	if err != nil {
		return false
	}
	some := false
	for _, thread := range threads {
		stat, err := os.ReadFile(filepath.Join(dir, "task", thread.Name(), "stat"))
		if err != nil {
			continue // it ended meanwhile
		}
		_, state, _ := strings.Cut(string(stat[strings.LastIndexByte(string(stat), ')')+1:]), " ")
		switch state[:min(1, len(state))] {
		case "T":
			some = true
		case "Z", "X":
		default:
			return false
		}
	}
	return some
}

func ports(dir string) []int {
	listening := map[string]int{}
	for _, table := range []string{"net/tcp", "net/tcp6"} {
		text, _ := os.ReadFile(filepath.Join(dir, table))
		for line := range strings.Lines(string(text)) {
			cells := strings.Fields(line)
			if len(cells) < 10 || cells[3] != "0A" {
				continue
			}
			_, hex, _ := strings.Cut(cells[1], ":")
			if port, err := strconv.ParseInt(hex, 16, 32); err == nil {
				listening["socket:["+cells[9]+"]"] = int(port)
			}
		}
	}
	var found []int
	files, _ := os.ReadDir(filepath.Join(dir, "fd"))
	for _, file := range files {
		to, _ := os.Readlink(filepath.Join(dir, "fd", file.Name()))
		if port, ok := listening[to]; ok && !slices.Contains(found, port) {
			found = append(found, port)
		}
	}
	slices.Sort(found)
	return found
}

// heads gives the processes of a program that no other process of it started, and children those one of them started.
func heads(all []process, name string) []process {
	own := map[int]bool{}
	for _, p := range all {
		if p.name == name {
			own[p.pid] = true
		}
	}
	var out []process
	for _, p := range all {
		if p.name == name && !own[p.parent] {
			out = append(out, p)
		}
	}
	return out
}

func children(all []process, of process) []process {
	var out []process
	for _, p := range all {
		if p.parent == of.pid && p.name == of.name {
			out = append(out, p)
		}
	}
	return out
}
