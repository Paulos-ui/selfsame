package main

import (
	"os"
	"syscall"
)

// sameOwner gives a file the owner and group that another had, as a host key must keep them for sshd to accept it.
func sameOwner(path string, like os.FileInfo) error {
	if stat, ok := like.Sys().(*syscall.Stat_t); ok {
		return os.Lchown(path, int(stat.Uid), int(stat.Gid))
	}
	return nil
}
