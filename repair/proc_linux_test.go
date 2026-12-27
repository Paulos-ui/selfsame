package main

import (
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"
	"testing"
	"time"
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

// Not a test of its own: the program that the next one stops.
func TestStandsAround(t *testing.T) {
	if os.Getenv("STAND_AROUND") == "" {
		t.Skip("only for TestStopsARunningProgram")
	}
	time.Sleep(30 * time.Second)
}

func TestStopsARunningProgram(t *testing.T) {
	// Under a name of its own, so that nothing else on this computer is stopped.
	file := filepath.Join(t.TempDir(), "selfsame-stands")
	binary, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, binary, 0o755); err != nil {
		t.Fatal(err)
	}
	program := exec.Command(file, "-test.run=^TestStandsAround$")
	program.Env = append(os.Environ(), "STAND_AROUND=1")
	if err := program.Start(); err != nil {
		t.Fatal(err)
	}
	defer program.Wait()
	defer program.Process.Kill()

	m := machine{look: func() ([]process, error) { return processes("/proc") }, send: kill, pause: func() { time.Sleep(10 * time.Millisecond) }}
	held, err := m.freeze([]string{"selfsame-stands"}, time.Now().Add(5*time.Second))
	if err != nil || len(held) != 1 || held[0].pid != program.Process.Pid {
		t.Fatalf("%+v %v", held, err)
	}
	if p, err := read("/proc", program.Process.Pid); err != nil || !p.stopped {
		t.Fatalf("after the freeze: %+v %v", p, err)
	}
	if err := m.thaw(held); err != nil {
		t.Fatal(err)
	}
	for range 100 {
		if p, err := read("/proc", program.Process.Pid); err == nil && !p.stopped {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("it did not go on")
}
