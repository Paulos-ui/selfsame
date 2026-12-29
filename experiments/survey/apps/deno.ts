const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
Deno.serve({ port: 8080, hostname: "0.0.0.0" }, () =>
  new Response(
    `crypto.randomUUID\t${crypto.randomUUID()}\n` +
      `crypto.getRandomValues\t${hex(crypto.getRandomValues(new Uint8Array(16)))}\n` +
      `Math.random\t${Math.random()}\n`,
  ));
