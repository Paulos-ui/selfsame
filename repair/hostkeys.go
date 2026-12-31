package main

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
)

// A fork also keeps the SSH host keys of its point, so whoever holds one fork's key can pass for every other. These are
// made anew, of the same kind and size, with the same comment, owner and rights, and the SSH server is told to read them.

// hostKey is one key as its .pub file describes it.
type hostKey struct {
	path    string // the private key, such as /etc/ssh/ssh_host_ed25519_key
	kind    string // ssh-ed25519, ecdsa-sha2-nistp256, ssh-rsa
	bits    int    // for RSA only
	comment string
}

// renewHostKeys writes a new key in place of each host key in /etc/ssh that has a public half beside it. It returns the
// keys it wrote and, apart, those it kept and why: a key with a certificate would no longer match it, and a kind it
// does not know, such as DSA, is left as it is.
func renewHostKeys(root string) (written []string, kept map[string]string, err error) {
	paths, _ := filepath.Glob(filepath.Join(root, "etc", "ssh", "ssh_host_*_key"))
	kept = map[string]string{}
	for _, path := range paths {
		if info, statErr := os.Lstat(path); statErr != nil || !info.Mode().IsRegular() {
			continue
		}
		if _, certErr := os.Stat(path + "-cert.pub"); certErr == nil {
			kept[path] = "it has a certificate, which a new key would not match"
			continue
		}
		key, readErr := readHostKey(path)
		if readErr != nil {
			kept[path] = readErr.Error()
			continue
		}
		private, public, makeErr := makeHostKey(key)
		if makeErr != nil {
			return written, kept, fmt.Errorf("%s: %w", path, makeErr)
		}
		// The public half first: a reader that finds a new private key then finds its public one too.
		if err := replaceLike(path+".pub", public); err != nil {
			return written, kept, err
		}
		if err := replaceLike(path, private); err != nil {
			return written, kept, err
		}
		written = append(written, path)
	}
	return written, kept, nil
}

func readHostKey(path string) (hostKey, error) {
	line, err := os.ReadFile(path + ".pub")
	if err != nil {
		return hostKey{}, errors.New("it has no public half to read its kind from")
	}
	fields := strings.Fields(string(line))
	if len(fields) < 2 {
		return hostKey{}, errors.New("its public half cannot be read")
	}
	key := hostKey{path: path, kind: fields[0], comment: strings.Join(fields[2:], " ")}
	switch key.kind {
	case "ssh-ed25519", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521":
	case "ssh-rsa":
		blob, err := base64.StdEncoding.DecodeString(fields[1])
		if err != nil {
			return hostKey{}, errors.New("its public half cannot be read")
		}
		// string "ssh-rsa", mpint e, mpint n
		parts, err := sshStrings(blob, 3)
		if err != nil {
			return hostKey{}, errors.New("its public half cannot be read")
		}
		key.bits = new(big.Int).SetBytes(parts[2]).BitLen()
		if key.bits < 2048 {
			key.bits = 3072
		}
	default:
		return hostKey{}, fmt.Errorf("a %s key is not made anew", key.kind)
	}
	return key, nil
}

// makeHostKey makes a key of the same kind, in OpenSSH's own format, unencrypted, as ssh-keygen writes host keys.
func makeHostKey(key hostKey) (private, public []byte, err error) {
	var pub, priv []byte
	switch key.kind {
	case "ssh-ed25519":
		p, s, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, nil, err
		}
		pub = join(str(key.kind), str(p))
		priv = join(str(key.kind), str(p), str(s))
	case "ssh-rsa":
		k, err := rsa.GenerateKey(rand.Reader, key.bits)
		if err != nil {
			return nil, nil, err
		}
		e := big.NewInt(int64(k.E))
		pub = join(str(key.kind), mpint(e), mpint(k.N))
		priv = join(str(key.kind), mpint(k.N), mpint(e), mpint(k.D), mpint(k.Precomputed.Qinv), mpint(k.Primes[0]), mpint(k.Primes[1]))
	default:
		curve := map[string]elliptic.Curve{"nistp256": elliptic.P256(), "nistp384": elliptic.P384(), "nistp521": elliptic.P521()}
		name := strings.TrimPrefix(key.kind, "ecdsa-sha2-")
		k, err := ecdsa.GenerateKey(curve[name], rand.Reader)
		if err != nil {
			return nil, nil, err
		}
		exchange, err := k.ECDH()
		if err != nil {
			return nil, nil, err
		}
		// The point uncompressed, 0x04 then X and Y, as SSH writes it, and the scalar.
		point := exchange.PublicKey().Bytes()
		pub = join(str(key.kind), str(name), str(point))
		priv = join(str(key.kind), str(name), str(point), mpint(new(big.Int).SetBytes(exchange.Bytes())))
	}
	check := make([]byte, 4)
	if _, err := rand.Read(check); err != nil {
		return nil, nil, err
	}
	section := join(check, check, priv, str(key.comment))
	for i := byte(1); len(section)%8 != 0; i++ {
		section = append(section, i)
	}
	// As PROTOCOL.key describes it: no cipher, no KDF, one key.
	whole := join([]byte("openssh-key-v1\x00"), str("none"), str("none"), str(""), u32(1), str(pub), str(section))
	encoded := base64.StdEncoding.EncodeToString(whole)
	var out bytes.Buffer
	out.WriteString("-----BEGIN OPENSSH PRIVATE KEY-----\n")
	for len(encoded) > 70 {
		out.WriteString(encoded[:70] + "\n")
		encoded = encoded[70:]
	}
	out.WriteString(encoded + "\n-----END OPENSSH PRIVATE KEY-----\n")
	line := key.kind + " " + base64.StdEncoding.EncodeToString(pub)
	if key.comment != "" {
		line += " " + key.comment
	}
	return out.Bytes(), []byte(line + "\n"), nil
}

func u32(n int) []byte { return binary.BigEndian.AppendUint32(nil, uint32(n)) }

func join(parts ...[]byte) []byte { return bytes.Join(parts, nil) }

func str[T ~string | ~[]byte](s T) []byte { return append(u32(len(s)), s...) }

// mpint is SSH's signed big-endian integer: a leading zero where the top bit is set, nothing at all for zero.
func mpint(n *big.Int) []byte {
	b := n.Bytes()
	if len(b) > 0 && b[0]&0x80 != 0 {
		b = append([]byte{0}, b...)
	}
	return str(b)
}

// sshStrings reads count length-prefixed fields.
func sshStrings(blob []byte, count int) ([][]byte, error) {
	var out [][]byte
	for range count {
		if len(blob) < 4 {
			return nil, errors.New("too short")
		}
		n := binary.BigEndian.Uint32(blob)
		if uint64(len(blob)-4) < uint64(n) {
			return nil, errors.New("too short")
		}
		out = append(out, blob[4:4+n])
		blob = blob[4+n:]
	}
	return out, nil
}

// replaceLike puts content in place of a file with the rights and owner that file had.
func replaceLike(path string, content []byte) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".selfsame-")
	if err != nil {
		return os.WriteFile(path, content, info.Mode().Perm())
	}
	temp := file.Name()
	_, err = file.Write(content)
	if closed := file.Close(); err == nil {
		err = closed
	}
	if err == nil {
		err = os.Chmod(temp, info.Mode().Perm())
	}
	if err == nil {
		err = sameOwner(temp, info)
	}
	if err == nil {
		err = os.Rename(temp, path)
	}
	if err != nil {
		os.Remove(temp)
		return os.WriteFile(path, content, info.Mode().Perm())
	}
	return nil
}

// reloadSSH has every SSH server read its host keys again. On HUP sshd starts itself anew in the same process and
// listens again; the sessions it has open go on. It returns once each listens on its ports again, or the time is up.
func (m machine) reloadSSH(until time.Time) error {
	all, err := m.look()
	if err != nil {
		return err
	}
	servers := heads(all, "sshd")
	for _, server := range servers {
		if !server.handles(int(syscall.SIGHUP)) {
			return errors.New("sshd does not handle HUP, so it cannot read its new keys")
		}
		if err := m.send(server.pid, syscall.SIGHUP); err != nil {
			return err
		}
	}
	for len(servers) > 0 {
		m.pause()
		now, err := m.look()
		if err != nil {
			return err
		}
		waiting := ""
		for _, server := range servers {
			i := slices.IndexFunc(now, func(p process) bool { return same(p, server) })
			if i < 0 {
				waiting = "sshd ended instead of reading its keys again"
				break
			}
			if slices.ContainsFunc(server.ports, func(port int) bool { return !slices.Contains(now[i].ports, port) }) {
				waiting = "sshd is not listening again yet"
			}
		}
		if waiting == "" {
			return nil
		}
		if !time.Now().Before(until) {
			return errors.New(waiting)
		}
	}
	return nil
}
