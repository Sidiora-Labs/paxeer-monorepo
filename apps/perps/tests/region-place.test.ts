import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { addressResolver, createLookup } from "../apps/web/src/server/place";
import { codes, packed, placeTable } from "../apps/web/src/server/placeTable";
import { classify } from "../scripts/place";

const data = readFileSync(
  new URL("../apps/web/place/place.bin", import.meta.url),
);
const lookup = placeTable(data);

// Derive fixtures directly from the release table.
function sample(code: string, ipv6 = false) {
  const n = data.readUInt32BE(4);
  const count = ipv6 ? data.readUInt32BE(8) : n;
  const offset = ipv6 ? 12 + 5 * n : 12;
  const width = ipv6 ? 16 : 4;
  const start = offset + width * count;
  const i = data.subarray(start, start + count).indexOf(
    codes.findIndex((name) => name === code),
    2,
  );
  assert.ok(i >= 0);
  const bytes = data.subarray(offset + i * width, offset + (i + 1) * width);
  return ipv6
    ? bytes.toString("hex").match(/..../g)!.join(":")
    : bytes.join(".");
}

function resolved(value: ReturnType<ReturnType<typeof addressResolver>>) {
  assert.ok(Buffer.isBuffer(value));
  return lookup(value);
}

function request(
  peer: string,
  headers: Record<string, string | string[]> = {},
  rawHeaders: string[] = [],
) {
  return {
    socket: { remoteAddress: peer },
    headers,
    rawHeaders,
  } as IncomingMessage;
}

test("table integrity, region boundaries and unknown subdivisions", () => {
  assert.throws(() => placeTable(data.subarray(0, -1)));
  const corrupt = Buffer.from(data);
  corrupt[20] ^= 1;
  assert.throws(() => placeTable(corrupt));
  for (const code of codes.filter(
    (c) => c !== "unknown" && !c.endsWith("_unknown"),
  )) {
    for (const ipv6 of [false, true])
      assert.equal(lookup(packed(sample(code, ipv6))), code);
  }
  for (const cc of ["RU", "UA"]) {
    for (const region of ["Crimea", "Sevastopol", "Krym"])
      assert.equal(classify(cc, region), "UA_CRIMEA");
    assert.equal(classify(cc, "Donets’ka"), "UA_DONETSK");
    assert.equal(classify(cc, "Lugansk"), "UA_LUHANSK");
  }
  assert.equal(classify("RU", "Rostov"), "open");
  assert.equal(classify("UA", "Kyiv"), "open");
  assert.equal(classify("CA", "Quebec"), "open");
  assert.equal(classify("CA", ""), "CA_unknown");
  assert.equal(classify("UA", ""), "UA_unknown");
});

test("untrusted peer wins over conflicting, repeated and malformed headers", () => {
  const peer = sample("US"),
    fake = sample("open");
  const resolve = addressResolver("127.0.0.0/8,::1", "X-Client");
  for (const value of [fake, [fake, fake], fake + ",", "invalid"]) {
    const headers = {
      "x-real-ip": value,
      "x-forwarded-for": value,
      forwarded: value,
      "x-client": value,
    };
    assert.equal(resolved(resolve(request(peer, headers))!), "US");
    assert.equal(resolved(resolve(request("::ffff:" + peer, headers))!), "US");
  }
});

test("trusted peers accept exactly one public IP on the configured header", () => {
  const real = sample("CA_ON"),
    fake = sample("open");
  const resolve = addressResolver("127.0.0.0/8,::1,fd00::/64", "X-Client");
  for (const peer of ["127.0.0.3", "::ffff:127.0.0.1", "::1", "fd00::5"]) {
    const headers = {
      "x-real-ip": fake,
      "x-forwarded-for": fake,
      forwarded: fake,
    };
    assert.equal(resolve(request(peer, headers)), "header_missing");
    for (const value of [real, "::ffff:" + real, sample("CA_ON", true)]) {
      assert.equal(
        resolved(resolve(request(peer, { ...headers, "x-client": value }))!),
        "CA_ON",
      );
    }
    for (const value of [
      [real],
      real + ", " + fake,
      "",
      real + ":80",
      "::1",
      "fe80::1",
      "fc00::1",
      "fec0::1",
      "4000::1",
      "::ffff:10.0.0.1",
      "192.168.1.1",
      "192.88.99.1",
      "127.0.0.1",
      "100.64.0.1",
    ]) {
      assert.equal(
        typeof resolve(request(peer, { "x-client": value })),
        "string",
      );
    }
    assert.equal(
      resolve(
        request(peer, { "x-client": real }, [
          "X-Client",
          real,
          "X-client",
          fake,
        ]),
      ),
      "header_doubled",
    );
  }
});

test("missing and corrupt tables reject readiness and never allow opening", async () => {
  for (const load of [
    async () => {
      throw new Error("missing");
    },
    async () => data.subarray(0, 10),
  ]) {
    const service = createLookup(load, "on");
    await assert.rejects(service.ready);
    assert.equal(await service.decide(request(sample("US"))), "unknown");
  }
});

test("a pending read has no early fallback", async () => {
  let finish!: (data: Buffer) => void;
  const service = createLookup(
    () =>
      new Promise<Buffer>((resolve) => {
        finish = resolve;
      }),
    "on",
  );
  const decision = service.decide(request(sample("US")));
  assert.equal(
    await Promise.race([
      decision,
      new Promise((resolve) => setTimeout(resolve, 200, "waiting")),
    ]),
    "waiting",
  );
  finish(data);
  assert.equal(await decision, "restricted");
});

test("every decision has a fixed counter and only on exposes it", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const proxy = sample("open");
  const real = sample("US");
  const resolve = addressResolver(proxy, "x-client");
  const via = (value: string | string[], raw?: string[]) =>
    request(proxy, { "x-client": value }, raw);
  for (const mode of ["on", "off", "count"] as const) {
    let reads = 0;
    const table = Buffer.from(data);
    const service = createLookup(
      async () => {
        reads++;
        return table;
      },
      mode,
      resolve,
    );
    await service.ready;
    assert.equal(reads, Number(mode !== "off"));
    const check = async (req: IncomingMessage, expected: string) => {
      assert.equal(
        await service.decide(req),
        mode === "on" ? expected : "open",
      );
    };
    await check(request(real, { "x-client": proxy }), "restricted");
    await check(via(sample("open", true)), "open");
    await check(request(""), "unknown");
    await check(request(proxy), "unknown");
    await check(via(real, ["X-Client", real, "X-Client", real]), "unknown");
    await check(via(real + ":80"), "unknown");
    await check(via("::1"), "unknown");
    await check(
      {
        get socket() {
          throw new Error("unavailable");
        },
      } as unknown as IncomingMessage,
      "unknown",
    );
    // Substitute gap and subdivision codes absent from public ranges in this edition.
    const offset = 12 + data.readUInt32BE(4) * 4;
    const index =
      offset + data.subarray(offset).indexOf(codes.indexOf("US"), 2);
    for (const code of ["unknown", "CA_unknown", "UA_unknown"] as const) {
      table[index] = codes.indexOf(code);
      await check(via(real), "unknown");
    }
    service.flush();
    const line = info.mock.calls.at(-1)!.arguments[0] as string;
    assert.ok(!line.includes(real) && !line.includes(proxy));
    const counts = JSON.parse(line.slice("Place counts ".length));
    assert.equal(counts.mode, mode);
    const active = Number(mode !== "off");
    assert.equal(counts.total, active * 11);
    assert.equal(counts.open, active);
    assert.equal(counts.restricted.US, active);
    assert.deepEqual(counts.unknown, {
      peer_unknown: active,
      header_missing: active,
      header_doubled: active,
      header_malformed: active,
      private_reserved: active,
      decision_error: active,
      unknown: active,
      CA_unknown: active,
      UA_unknown: active,
      table_missing: 0,
    });
  }
});
