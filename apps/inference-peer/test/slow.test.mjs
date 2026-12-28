import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { measureDevice } from "../src/identity.mjs";

// A 1 MiB probe, as scripts/serve.mjs sends it, to a visitor on a slow line.
for (const mbps of [1, 3]) {
  test(`a ${mbps} Mbps line is measured as class 1`, { timeout: 20000 }, async (t) => {
    const body = Buffer.alloc(1024 * 1024);
    const step = 4096;
    let requests = 0;
    const server = createServer((_, response) => {
      requests++;
      response.writeHead(200, { "content-length": body.length });
      const start = performance.now();
      let sent = 0;
      const timer = setInterval(() => {
        if (response.destroyed) return clearInterval(timer);
        const due = Math.min(body.length, Math.floor((performance.now() - start) * mbps * 125));
        while (sent < due) { response.write(body.subarray(sent, Math.min(sent + step, due))); sent = Math.min(sent + step, due); }
        if (sent === body.length) { clearInterval(timer); response.end(); }
      }, 10);
    });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const result = await measureDevice({ mode: "browser", navigator: {}, probeUrl: `http://127.0.0.1:${server.address().port}/probe` });
    assert.equal(result.bandwidthClass, 1);
    assert.equal(requests, 1);
  });
}

for (const [name, size, close, accept] of [
  ["less than 64 KiB before timeout", 65535, false, false],
  ["exactly 64 KiB before timeout", 65536, false, true],
  ["premature EOF after 64 KiB", 65536, true, false],
]) {
  test(name, async (t) => {
    const server = createServer((_, response) => {
      response.writeHead(200, { "content-length": 1048576, connection: "close" });
      response.write(Buffer.alloc(size));
      if (close) response.end();
    });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const result = measureDevice({
      mode: "browser", navigator: {}, timeoutMs: 500,
      probeUrl: `http://127.0.0.1:${server.address().port}/probe`,
    });
    if (accept) assert.equal((await result).bandwidthClass, 1);
    else await assert.rejects(result);
  });
}

test("a line too slow to measure is told in words", { timeout: 20000 }, async (t) => {
  for (const sent of [null, 4096]) {
    const server = createServer((_, response) => {
      if (sent === null) return;
      response.writeHead(200, { "content-length": 1024 * 1024 });
      response.write(Buffer.alloc(sent));
    });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    t.after(() => { server.closeAllConnections(); server.close(); });
    await assert.rejects(
      measureDevice({ mode: "browser", navigator: {}, probeUrl: `http://127.0.0.1:${server.address().port}/probe` }),
      { message: "Your line is too slow to measure, or it stopped. Try again." },
    );
  }
});
