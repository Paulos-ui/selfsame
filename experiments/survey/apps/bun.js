Bun.serve({
  port: 8080,
  fetch: () =>
    new Response(
      `crypto.randomUUID\t${crypto.randomUUID()}\n` +
        `crypto.getRandomValues\t${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}\n` +
        `Math.random\t${Math.random()}\n`,
    ),
});
