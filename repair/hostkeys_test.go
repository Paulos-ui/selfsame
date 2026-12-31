package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// keygen runs OpenSSH's own ssh-keygen, which is the judge of whether a key is one OpenSSH reads.
func keygen(t *testing.T, args ...string) string {
	t.Helper()
	out, err := exec.Command("ssh-keygen", args...).CombinedOutput()
	if err != nil {
		t.Fatalf("ssh-keygen %v: %v\n%s", args, err, out)
	}
	return string(out)
}

func TestAForkGetsHostKeysOfItsOwnThatOpenSSHReads(t *testing.T) {
	if _, err := exec.LookPath("ssh-keygen"); err != nil {
		t.Skip("ssh-keygen is not here to judge the keys")
	}
	root := t.TempDir()
	dir := filepath.Join(root, "etc", "ssh")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	kinds := map[string][]string{
		"ed25519": {"-t", "ed25519"},
		"ecdsa":   {"-t", "ecdsa", "-b", "384"},
		"rsa":     {"-t", "rsa", "-b", "2048"},
	}
	before := map[string]string{}
	for name, how := range kinds {
		path := filepath.Join(dir, "ssh_host_"+name+"_key")
		keygen(t, append(how, "-q", "-N", "", "-C", "root@source", "-f", path)...)
		before[name] = keygen(t, "-l", "-f", path+".pub")
	}
	written, kept, err := renewHostKeys(root)
	if err != nil || len(written) != 3 || len(kept) != 0 {
		t.Fatalf("wrote %v, kept %v, %v", written, kept, err)
	}
	for name := range kinds {
		path := filepath.Join(dir, "ssh_host_"+name+"_key")
		after := keygen(t, "-l", "-f", path+".pub")
		// bits, fingerprint, comment, (kind)
		old, now := strings.Fields(before[name]), strings.Fields(after)
		if old[1] == now[1] {
			t.Fatalf("%s: the key is the one the point had", name)
		}
		if old[0] != now[0] || old[2] != now[2] || old[3] != now[3] {
			t.Fatalf("%s: was %q, is %q", name, before[name], after)
		}
		// The public key that ssh-keygen derives from the new private key must be the one written beside it.
		derived := strings.Fields(keygen(t, "-y", "-f", path))
		pub := strings.Fields(readFile(t, path+".pub"))
		if derived[0] != pub[0] || derived[1] != pub[1] {
			t.Fatalf("%s: the private key does not belong to its public half", name)
		}
		if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
			t.Fatalf("%s: the private key is now %v", name, info.Mode().Perm())
		}
	}
	again, _, _ := renewHostKeys(root)
	if len(again) != 3 {
		t.Fatalf("a second fork renewed %v", again)
	}
}

func TestHostKeysThatCannotBeMadeAnewAreKept(t *testing.T) {
	root := machineWith(t, map[string]string{
		"etc/ssh/ssh_host_ed25519_key":          "private",
		"etc/ssh/ssh_host_ed25519_key.pub":      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA root@source\n",
		"etc/ssh/ssh_host_ed25519_key-cert.pub": "ssh-ed25519-cert-v01@openssh.com AAAA\n",
		"etc/ssh/ssh_host_dsa_key":              "private",
		"etc/ssh/ssh_host_dsa_key.pub":          "ssh-dss AAAA root@source\n",
		"etc/ssh/ssh_host_rsa_key":              "private",
	})
	written, kept, err := renewHostKeys(root)
	if err != nil || len(written) != 0 || len(kept) != 3 {
		t.Fatalf("wrote %v, kept %v, %v", written, kept, err)
	}
	if readFile(t, filepath.Join(root, "etc/ssh/ssh_host_ed25519_key")) != "private" {
		t.Fatal("a key with a certificate was changed")
	}
	if written, kept, err := renewHostKeys(t.TempDir()); err != nil || written != nil || len(kept) != 0 {
		t.Fatalf("a machine without SSH: wrote %v, kept %v, %v", written, kept, err)
	}
}

func TestSSHReadsItsKeysAgainOnHUP(t *testing.T) {
	sshd := []process{{pid: 7, parent: 1, name: "sshd", born: 70, caught: 1, ports: []int{22}}}
	// It closes its socket, starts itself anew in the same process, and listens again.
	closed := []process{{pid: 7, parent: 1, name: "sshd", born: 70, caught: 1}}
	var sent []syscall.Signal
	if err := acts(&sent, sshd, closed, sshd).reloadSSH(time.Now().Add(time.Second)); err != nil || len(sent) != 1 || sent[0] != syscall.SIGHUP {
		t.Fatalf("sent %v, %v", sent, err)
	}
	sent = nil
	if err := acts(&sent, sshd, closed).reloadSSH(time.Now().Add(20 * time.Millisecond)); err == nil {
		t.Fatal("an sshd that does not listen again was taken as done")
	}
	deafSSH := []process{{pid: 7, parent: 1, name: "sshd", born: 70, ports: []int{22}}}
	sent = nil
	if err := acts(&sent, deafSSH).reloadSSH(time.Now()); err == nil || len(sent) != 0 {
		t.Fatalf("an sshd that does not handle HUP: sent %v, %v", sent, err)
	}
	sent = nil
	if err := acts(&sent, nginx()).reloadSSH(time.Now()); err != nil || len(sent) != 0 {
		t.Fatalf("a machine without sshd: sent %v, %v", sent, err)
	}
}
