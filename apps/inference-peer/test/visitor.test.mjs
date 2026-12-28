import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { PeerIdentity } from "../src/identity.mjs";
import { PeerPage } from "../src/page.mjs";
import { fixedIdentity, manifest } from "./host-signal.mjs";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const v1 = Buffer.from(manifest.subarray(0, -13));
v1.writeUInt16BE(1);
const adapter = {
  info: { description: "Test GPU" },
  limits: { maxBufferSize: 256 * 1048576 },
};
const unknown = "not told by this browser";

async function visit(t, { gpu, memory, identity = fixedIdentity }) {
  const dom = new JSDOM(html, { url: "https://peer.example/" });
  const { document, navigator, Event } = dom.window;
  const field = (id) => document.getElementById(id);
  const text = (id) => field(id).textContent;
  Object.defineProperties(navigator, {
    gpu: { value: gpu }, deviceMemory: { value: memory },
  });
  t.mock.method(PeerIdentity, "open", identity);
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(65536), { headers: { "content-length": "65536" } }));
  const page = new PeerPage(document);
  t.after(() => { page.dispose(); dom.window.close(); });
  await page.start();
  function edit(id, value) {
    field(id).value = value;
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  }
  async function measure() {
    assert.equal(field("measure-form").checkValidity(), true);
    assert.equal(field("measure").disabled, false);
    field("measure").click();
    while (field("measure").disabled) await setImmediate();
    assert.equal(fetch.mock.callCount(), 3);
    assert.equal(fetch.mock.calls[0].arguments[0].href, "https://peer.example/probe");
    assert.match(text("bandwidth"), /class [1-4]/i);
    assert.equal(text("measured-region"), "Not supplied");
    assert.equal(field("join").disabled, true);
  }
  return { field, text, edit, page, fetch, measure };
}

for (const [name, gpu, memory] of [
  ["no WebGPU", undefined, undefined],
  ["null adapter", { requestAdapter: async () => null }, 8],
  ["adapter refused", { requestAdapter: async () => { throw Error("unavailable"); } }, 4],
]) {
  test("empty visitor measurement with " + name, { timeout: 5000 }, async (t) => {
    const { field, text, edit, measure } = await visit(t, { gpu, memory });
    await measure();
    assert.match(text("adapter"), /not told by this browser/);
    assert.equal(text("max-buffer"), unknown);
    assert.equal(text("system-memory"), memory ? memory * 1024 + " MiB" : unknown);
    edit("region", "gb");
    edit("manifest-v1", v1.toString("hex"));
    assert.equal(field("join").disabled, true);
    assert.match(text("connection"), /WebGPU/);
  });
}

test("measurement works when identity storage is unavailable", { timeout: 5000 }, async (t) => {
  const { measure, edit, field, text } = await visit(t, {
    gpu: { requestAdapter: async () => adapter },
    identity: async () => { throw Error("IndexedDB is unavailable"); },
  });
  await measure();
  edit("manifest-v1", v1.toString("hex"));
  edit("region", "GB");
  assert.equal(field("join").disabled, true);
  assert.match(text("connection"), /identity/i);
});

for (const memory of [8, undefined]) {
  test("Join builds v2 from one measurement with " + (memory ? "reported" : "unknown") +
    " memory", { timeout: 5000 }, async (t) => {
    const { page, field, text, edit, measure, fetch } = await visit(t, {
      gpu: { requestAdapter: async () => adapter }, memory,
    });
    await measure();
    assert.equal(text("error"), "");
    assert.match(text("adapter"), /Test GPU/);
    assert.equal(text("max-buffer"), "256 MiB");
    assert.equal(text("system-memory"), memory ? "8192 MiB" : unknown);
    const input = field("manifest-v1");
    assert.equal(input.getAttribute("aria-invalid"), "false");
    input.focus();
    input.blur();
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.equal(input.form.id, "join-form");
    assert.equal(input.closest("[data-step]").dataset.step, "join");
    for (const invalid of ["", "xyz", "0001", Buffer.from(manifest).toString("hex")]) {
      edit("manifest-v1", invalid);
      assert.equal(input.getAttribute("aria-invalid"), "true");
      assert.match(input.getAttribute("aria-describedby"), /manifest-v1-error/);
      assert.match(text("manifest-v1-error"), /manifest/i);
      assert.equal(field("join").disabled, true);
      assert.equal(field("manifest").dataset.valueReady, "false");
    }
    edit("manifest-v1", v1.toString("hex"));
    assert.equal(input.getAttribute("aria-invalid"), "false");
    assert.equal(field("join").disabled, true);
    edit("region", "g1");
    assert.equal(field("join").disabled, true);
    edit("region", "gb");
    assert.equal(text("measured-region"), "gb");
    assert.equal(field("join").disabled, false);
    const measured = JSON.parse(text("manifest"));
    const expected = Buffer.concat([v1, Buffer.alloc(13)]);
    expected.writeUInt16BE(2);
    expected.writeUInt32BE(256, v1.length);
    expected.writeUInt32BE(memory ? 8192 : 0, v1.length + 4);
    expected[v1.length + 8] = Number(text("bandwidth").match(/class ([1-4])/i)[1]);
    expected.write("gb", v1.length + 9);
    expected[v1.length + 11] = 255;
    assert.equal(measured.bytes, expected.toString("hex"));
    assert.equal(fetch.mock.callCount(), 3);
    edit("manifest-v1", "bad");
    assert.equal(field("join").disabled, true);
    assert.equal(field("manifest").dataset.valueReady, "false");
    await assert.rejects(page.join(), /manifest/i);
    edit("manifest-v1", v1.toString("hex"));
    assert.equal(field("join").disabled, false);
    edit("probe-url", "https://peer.example/other");
    assert.equal(field("join").disabled, true);
    assert.equal(field("manifest").dataset.valueReady, "false");
  });
}


test("measurement explains the estimate, probe ceiling and empty manifest", async (t) => {
  const { field, text, measure } = await visit(t, { memory: 8 });
  await measure();
  assert.match(field("system-memory").parentElement.textContent, /browser estimate/i);
  assert.match(field("system-memory").parentElement.textContent, /cap/i);
  if (/class 4/i.test(text("bandwidth"))) assert.match(text("bandwidth"), /at least/i);
  const style = field("manifest").ownerDocument.querySelector("style").textContent;
  assert.match(style, /#manifest\[data-value-ready="true"\]\s*\{[^}]*block-size: var\(--manifest-size\)/);
  assert.match(style, /details\s*\{[^}]*margin-block-start: var\(--space-/);
});
