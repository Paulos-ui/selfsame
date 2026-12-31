//go:build !linux

package main

import "os"

// The repair runs inside a Linux machine only, where files have an owner to keep. This lets its tests run elsewhere.
func sameOwner(string, os.FileInfo) error { return nil }
