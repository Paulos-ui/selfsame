// Runs in a machine next to the one it asks. Prints one JSON object of what it was told, and when.
//   ask HOST PORT KIND COUNT      one request after another
//   watch HOST PORT KIND SECONDS  a new connection every 5 ms, from before the machine is there
const net = require("net");
const [mode, host, port, kind, amount] = process.argv.slice(1);
const request = kind === "redis" ? "ACL GENPASS\r\n" : `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`;
const random = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9a-f]{32,}\b|\b0\.\d{10,}/g;
const began = performance.now();
const now = () => Math.round(performance.now() - began);
const answers = [];
let tried = 0;

function once(limit) {
  tried++;
  return new Promise((done) => {
    const sent = now();
    let text = "";
    const socket = net.connect({ host, port: Number(port) }, () => socket.write(request));
    const timer = setTimeout(() => socket.destroy(), limit);
    socket.on("data", (bytes) => {
      text += bytes;
      if (kind === "redis" && /\$64\r\n[0-9a-f]{64}\r\n/.test(text)) socket.destroy();
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      clearTimeout(timer);
      const values = text.match(random);
      if (values) answers.push({ sent, got: now(), values });
      done();
    });
  });
}

(async () => {
  if (mode === "ask") {
    for (let i = 0; i < Number(amount); i++) await once(2000);
  } else {
    console.error("watching");
    const open = new Set();
    const until = Number(amount) * 1000;
    await new Promise((over) => {
      const beat = setInterval(() => {
        if (now() >= until) return clearInterval(beat), over();
        const one = once(250).then(() => open.delete(one));
        open.add(one);
      }, 5);
    });
    await Promise.all(open);
  }
  process.stdout.write(JSON.stringify({ tried, answers }) + "\n");
})();
