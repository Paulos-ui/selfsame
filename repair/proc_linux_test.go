package main

import (
	"net"
	"os"
	"os/signal"
	"slices"
	"syscall"
	"testing"
)

// The test reads itself, as a program that listens and handles HUP.
func TestReadsARunningProgram(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	defer signal.Stop(hup)

	all, err := processes("/proc")
	if err != nil {
		t.Fatal(err)
	}
	at := slices.IndexFunc(all, func(p process) bool { return p.pid == os.Getpid() })
	if at < 0 {
		t.Fatal("it did not find itself")
	}
	me := all[at]
	if port := listener.Addr().(*net.TCPAddr).Port; !slices.Contains(me.ports, port) {
		t.Errorf("ports %v, want %d", me.ports, port)
	}
	if !me.handles(int(syscall.SIGHUP)) || me.parent != os.Getppid() || me.born == 0 || me.title == "" || me.name != "repair.test" {
		t.Errorf("read as %+v", me)
	}
}
