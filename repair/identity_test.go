package main

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

const oldID = "0123456789abcdef0123456789abcdef\n"

func machineWith(t *testing.T, files map[string]string) string {
	t.Helper()
	root := t.TempDir()
	for name, content := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o444); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestAForkGetsAMachineIdOfItsOwn(t *testing.T) {
	root := machineWith(t, map[string]string{"etc/machine-id": oldID, "var/lib/dbus/machine-id": oldID})
	written, err := renewIdentity(root)
	if err != nil || len(written) != 2 {
		t.Fatalf("wrote %v, %v", written, err)
	}
	id := readFile(t, filepath.Join(root, "etc/machine-id"))
	if id == oldID || !regexp.MustCompile(`^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}\n$`).MatchString(id) {
		t.Fatalf("new id %q", id)
	}
	if dbus := readFile(t, filepath.Join(root, "var/lib/dbus/machine-id")); dbus != id {
		t.Fatalf("the D-Bus copy is %q, not %q", dbus, id)
	}
	again, _ := renewIdentity(root)
	if len(again) != 2 || readFile(t, filepath.Join(root, "etc/machine-id")) == id {
		t.Fatal("a second fork got the same id as the first")
	}
}

func TestAMachineWithoutAnIdIsLeftAlone(t *testing.T) {
	for name, files := range map[string]map[string]string{
		"none":          {},
		"empty":         {"etc/machine-id": "\n"},
		"uninitialized": {"etc/machine-id": "uninitialized\n"},
	} {
		root := machineWith(t, files)
		if written, err := renewIdentity(root); err != nil || written != nil {
			t.Fatalf("%s: wrote %v, %v", name, written, err)
		}
	}
}

func TestADBusIdOfItsOwnOrALinkIsNotWritten(t *testing.T) {
	root := machineWith(t, map[string]string{"etc/machine-id": oldID, "var/lib/dbus/machine-id": "ffffffffffffffffffffffffffffffff\n"})
	if written, _ := renewIdentity(root); len(written) != 1 {
		t.Fatalf("wrote %v", written)
	}
	if readFile(t, filepath.Join(root, "var/lib/dbus/machine-id")) != "ffffffffffffffffffffffffffffffff\n" {
		t.Fatal("a D-Bus id that was not a copy was changed")
	}
	linked := machineWith(t, map[string]string{"etc/machine-id": oldID})
	if err := os.MkdirAll(filepath.Join(linked, "var/lib/dbus"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/etc/machine-id", filepath.Join(linked, "var/lib/dbus/machine-id")); err != nil {
		t.Skip("no symbolic links here")
	}
	if written, _ := renewIdentity(linked); len(written) != 1 {
		t.Fatalf("wrote %v", written)
	}
}
