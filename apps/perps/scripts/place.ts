import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { codes, packed, type Code } from "../apps/web/src/server/placeTable";

export function classify(country: string, region: string): Code {
  const r = region.toLowerCase().replace(/['’]/g, "").trim();
  switch (country) {
    case "":
    case "ZZ":
      return "unknown";
    case "US":
    case "CU":
    case "IR":
    case "SY":
    case "KP":
      return country;
    case "CA":
      return r === "ontario" ? "CA_ON" : r ? "open" : "CA_unknown";
    case "RU":
    case "UA":
      if (/crimea|krym|sebastopol|sevastopol/.test(r)) return "UA_CRIMEA";
      if (r.startsWith("donetsk")) return "UA_DONETSK";
      if (/^lu[gh]ansk/.test(r)) return "UA_LUHANSK";
      if (!r && country === "UA") return "UA_unknown";
  }
  return "open";
}

function ranges(width: number) {
  const starts: Buffer[] = [];
  const values: number[] = [];
  let next = Buffer.alloc(width);
  function add(start: Buffer, code: Code) {
    const value = codes.indexOf(code);
    if (values.at(-1) === value) return;
    starts.push(start);
    values.push(value);
  }
  return {
    row(start: Buffer, end: Buffer, code: Code) {
      if (!start.equals(next)) add(next, "unknown");
      add(start, code);
      next = end;
      for (let i = width - 1; i >= 0; i--) {
        next[i]++;
        if (next[i]) break;
      }
    },
    get count() {
      return values.length;
    },
    bytes: () => Buffer.concat([...starts, Buffer.from(values)]),
  };
}

async function generate(input: string, output: string) {
  const v4 = ranges(4),
    v6 = ranges(16);
  const rows = createInterface({
    input: createReadStream(input).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  const counts: Record<string, number> = {};
  for await (const line of rows) {
    // Only the first five fields are needed. Quoted fields may contain commas.
    const fields = line.match(/(?:"(?:[^"]|"")*"|[^,]*),/g);
    if (!fields || fields.length < 5) throw new Error("Incomplete row");
    const [first, last, , country, region] = fields
      .slice(0, 5)
      .map((field) =>
        field.slice(0, -1).replace(/^"|"$/g, "").replace(/""/g, '"'),
      );
    const start = packed(first, false);
    const code = classify(country, region);
    counts[code] = (counts[code] ?? 0) + 1;
    (start.length === 4 ? v4 : v6).row(start, packed(last, false), code);
  }
  const header = Buffer.alloc(12);
  header.write("PLC1");
  header.writeUInt32BE(v4.count, 4);
  header.writeUInt32BE(v6.count, 8);
  writeFileSync(output, Buffer.concat([header, v4.bytes(), v6.bytes()]));
  console.log({ counts, v4: v4.count, v6: v6.count });
}
if (process.argv[1]?.endsWith("/place.ts"))
  void generate(process.argv[2], process.argv[3]);
