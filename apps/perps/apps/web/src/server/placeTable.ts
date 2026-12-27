import { createHash } from "node:crypto";
import { isIP } from "node:net";

export const codes = [
  "open",
  "unknown",
  "US",
  "CA_ON",
  "CA_unknown",
  "CU",
  "IR",
  "SY",
  "KP",
  "UA_CRIMEA",
  "UA_DONETSK",
  "UA_LUHANSK",
  "UA_unknown",
] as const;
export type Code = (typeof codes)[number];

export function packed(raw: string, mapV4 = true): Buffer {
  const version = isIP(raw);
  if (!version || raw.includes("%")) throw new Error("Invalid address");
  if (version === 4) return Buffer.from(raw.split(".").map(Number));
  const canonical = new URL(`http://[${raw}]/`).hostname.slice(1, -1);
  const [a, b] = canonical.split("::");
  const left = a ? a.split(":") : [];
  const right = b ? b.split(":") : [];
  const bytes = Buffer.alloc(16);
  left.forEach((part, i) => bytes.writeUInt16BE(parseInt(part, 16), i * 2));
  right.forEach((part, i) =>
    bytes.writeUInt16BE(parseInt(part, 16), (8 - right.length + i) * 2),
  );
  if (
    mapV4 &&
    bytes.readBigUInt64BE() === 0n &&
    bytes.readUInt32BE(8) === 65535
  )
    return bytes.subarray(12);
  return bytes;
}

const digest =
  "7f3fc9ed35063b8b46e0f57e9e5f5135a595a16ede7e3be6a8682cc378d5286c";

const ipv4Ranges = 140812;
const ipv6Ranges = 90460;

// Interior points in the edition, including Quebec and Kyiv.
const probes: [Code, string, string][] = [
  ["US", "1.32.233.1", "2001:3::1"],
  ["CA_ON", "2.16.167.1", "2001:410::1"],
  ["CU", "57.74.110.1", "2001:470:88de::1"],
  ["IR", "2.57.3.1", "2001:470:482d::1"],
  ["SY", "5.0.0.1", "2001:470:18aa::1"],
  ["KP", "57.73.214.1", "2001:470:18d7::1"],
  ["UA_CRIMEA", "5.3.41.1", "2001:678:128::1"],
  ["UA_DONETSK", "5.105.215.1", "2001:678:788::1"],
  ["UA_LUHANSK", "45.10.32.1", "2001:678:724::1"],
  ["open", "1.0.0.1", "2000::1"],
  ["open", "24.200.0.1", "2607:fa48::1"],
  ["open", "93.72.0.1", "2a02:2378::1"],
];

export function placeTable(data: Buffer) {
  if (data.length !== 12 + 5 * ipv4Ranges + 17 * ipv6Ranges)
    throw new Error("Place table length mismatch");
  const v4 = data.readUInt32BE(4);
  const v6 = data.readUInt32BE(8);
  if (v4 !== ipv4Ranges || v6 !== ipv6Ranges)
    throw new Error("Place table range count mismatch");
  if (
    data.toString("ascii", 0, 4) !== "PLC1" ||
    createHash("sha256").update(data).digest("hex") !== digest
  )
    throw new Error("Place table checksum or format mismatch");
  function lookup(ip: Buffer): Code {
    const width = ip.length;
    const count = width === 4 ? v4 : v6;
    const offset = width === 4 ? 12 : 12 + v4 * 5;
    let lo = 0,
      hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const start = offset + mid * width;
      if (ip.compare(data, start, start + width) < 0) hi = mid;
      else lo = mid + 1;
    }
    return lo ? codes[data[offset + count * width + lo - 1]] : "unknown";
  }
  for (const [expected, v4Address, v6Address] of probes) {
    if (
      lookup(packed(v4Address)) !== expected ||
      lookup(packed(v6Address)) !== expected
    )
      throw new Error(`Place table sample mismatch for ${expected}`);
  }
  return lookup;
}
