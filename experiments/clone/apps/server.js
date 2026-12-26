const c = require("crypto");
require("http").createServer((q, r) => r.end(
  "crypto.randomUUID\t" + c.randomUUID() + "\n" +
  "crypto.randomBytes\t" + c.randomBytes(16).toString("hex") + "\n" +
  "Math.random\t" + Math.random() + "\n"
)).listen(8080);
