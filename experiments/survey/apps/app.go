package main

import (
	crand "crypto/rand"
	"encoding/hex"
	"fmt"
	"math/rand"
	randv2 "math/rand/v2"
	"net/http"
)

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, "crypto/rand.Text\t%s\n", crand.Text())
		bytes := make([]byte, 16)
		rand.Read(bytes) // the global source of math/rand, seeded once at start
		fmt.Fprintf(w, "math/rand\t%s\n", hex.EncodeToString(bytes))
		fmt.Fprintf(w, "math/rand/v2\t%016x%016x\n", randv2.Uint64(), randv2.Uint64())
	})
	http.ListenAndServe(":8080", nil)
}
