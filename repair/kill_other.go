//go:build !linux

package main

import (
	"errors"
	"syscall"
)

// The repair runs inside a Linux machine only. This lets its tests run elsewhere.
func kill(int, syscall.Signal) error { return errors.New("only Linux has machines to repair") }
