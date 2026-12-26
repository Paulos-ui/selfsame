package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
)

// The two calls init makes are small and unary, so gRPC here is HTTP/2 from the standard library and a five byte
// frame. That keeps the program free of dependencies.

type method func(request []byte) ([]byte, error)

const largest = 1 << 20

func serve(methods map[string]method) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/grpc")
		end := func(code int, message string) {
			w.Header().Set(http.TrailerPrefix+"Grpc-Status", fmt.Sprint(code))
			if message != "" {
				w.Header().Set(http.TrailerPrefix+"Grpc-Message", url.PathEscape(message))
			}
		}
		call, known := methods[r.URL.Path]
		if !known {
			w.WriteHeader(http.StatusOK)
			end(12, "no such method")
			return
		}
		request, err := unframe(r.Body)
		if err != nil {
			w.WriteHeader(http.StatusOK)
			end(3, err.Error())
			return
		}
		answer, err := call(request)
		w.WriteHeader(http.StatusOK)
		if err != nil {
			end(13, err.Error())
			return
		}
		w.Write(frame(answer))
		end(0, "")
	})
}

func frame(message []byte) []byte {
	out := make([]byte, 5, 5+len(message))
	binary.BigEndian.PutUint32(out[1:], uint32(len(message)))
	return append(out, message...)
}

func unframe(from io.Reader) ([]byte, error) {
	var head [5]byte
	if _, err := io.ReadFull(from, head[:]); err != nil {
		return nil, fmt.Errorf("no message: %w", err)
	}
	if head[0] != 0 {
		return nil, errors.New("compressed messages are not taken")
	}
	size := binary.BigEndian.Uint32(head[1:])
	if size > largest {
		return nil, errors.New("the message is too long")
	}
	message := make([]byte, size)
	_, err := io.ReadFull(from, message)
	return message, err
}

// field gives the number or the bytes of one field of a protobuf message. A field that is not there is zero.
func field(message []byte, want uint64) (number uint64, text []byte, err error) {
	broken := errors.New("the message cannot be read")
	for len(message) > 0 {
		tag, n := binary.Uvarint(message)
		if n <= 0 {
			return 0, nil, broken
		}
		message = message[n:]
		switch tag & 7 {
		case 0:
			value, n := binary.Uvarint(message)
			if n <= 0 {
				return 0, nil, broken
			}
			message = message[n:]
			if tag>>3 == want {
				number = value
			}
		case 2:
			size, n := binary.Uvarint(message)
			if n <= 0 || size > uint64(len(message)-n) {
				return 0, nil, broken
			}
			if tag>>3 == want {
				text = message[n : n+int(size)]
			}
			message = message[n+int(size):]
		default:
			return 0, nil, broken
		}
	}
	return number, text, nil
}
