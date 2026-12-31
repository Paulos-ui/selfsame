package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"os"
	"path/filepath"
)

// virtax gives a fork new addresses, a new host name and a reseeded kernel, but leaves /etc/machine-id as it was, so
// every fork of one point shares it. renewIdentity writes a new one where the machine has one, and the D-Bus copy of the
// same id beside it. It returns the files it wrote. A machine without an id, or with an empty one, is left as it is.
func renewIdentity(root string) ([]string, error) {
	etc := filepath.Join(root, "etc", "machine-id")
	old, err := os.ReadFile(etc)
	old = bytes.TrimSpace(old)
	if err != nil || len(old) == 0 || string(old) == "uninitialized" {
		return nil, nil
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		return nil, err
	}
	// As systemd makes them: a random version 4 UUID, written without dashes.
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	fresh := []byte(hex.EncodeToString(id) + "\n")
	if err := replace(etc, fresh); err != nil {
		return nil, err
	}
	written := []string{etc}
	dbus := filepath.Join(root, "var", "lib", "dbus", "machine-id")
	// A link to /etc/machine-id follows it already. Only a copy of the old id is written.
	if info, err := os.Lstat(dbus); err == nil && info.Mode().IsRegular() {
		if kept, err := os.ReadFile(dbus); err == nil && bytes.Equal(bytes.TrimSpace(kept), old) {
			if err := replace(dbus, fresh); err != nil {
				return written, err
			}
			written = append(written, dbus)
		}
	}
	return written, nil
}

// replace puts content in place of a file that is usually read-only, by renaming a new file over it, so that a reader
// never sees half an id. A file mounted from outside cannot be renamed over; that one is written in place.
func replace(path string, content []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".machine-id-")
	if err != nil {
		return os.WriteFile(path, content, 0o444)
	}
	temp := file.Name()
	_, err = file.Write(content)
	if closed := file.Close(); err == nil {
		err = closed
	}
	if err == nil {
		err = os.Chmod(temp, 0o444)
	}
	if err == nil {
		err = os.Rename(temp, path)
	}
	if err != nil {
		os.Remove(temp)
		return os.WriteFile(path, content, 0o444)
	}
	return nil
}
