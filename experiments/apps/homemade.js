// A server with a random number generator of its own, as games, simulations and older libraries have: xorshift128+,
// seeded once from the kernel when it starts, then kept in a variable. No tool that knows generators by name knows this
// one, and a clone of a running machine carries its state over like any other.
const seed = require("crypto").randomBytes(16);
let s0 = seed.readBigUInt64LE(0) | 1n, s1 = seed.readBigUInt64LE(8);
const mask = (1n << 64n) - 1n;
function next() {
  let x = s0;
  const y = s1;
  s0 = y;
  x = (x ^ (x << 23n)) & mask;
  s1 = x ^ y ^ (x >> 17n) ^ (y >> 26n);
  return (s1 + y) & mask;
}
const token = () => next().toString(16).padStart(16, "0") + next().toString(16).padStart(16, "0");
require("http").createServer((q, r) => r.end("homemade.token\t" + token() + "\n")).listen(8080);
