import { codes, type Code } from "./placeTable";

export type Mode = "off" | "count" | "on";

export function placeMode(value = process.env.PLACE_MODE ?? "count"): Mode {
  if (value === "off" || value === "count" || value === "on") return value;
  throw new Error("PLACE_MODE must be off, count or on");
}

export const causes = [
  "peer_unknown",
  "header_missing",
  "header_doubled",
  "header_malformed",
  "private_reserved",
  "unknown",
  "CA_unknown",
  "UA_unknown",
  "table_missing",
  "decision_error",
] as const;
type Cause = (typeof causes)[number];
export type Outcome = Code | Cause;

function zeros(keys: readonly string[]) {
  return Object.fromEntries(keys.map((key) => [key, 0]));
}

const restricted = codes.filter(
  (code) => code !== "open" && !causes.some((cause) => cause === code),
);

function windowCounts() {
  return {
    total: 0,
    open: 0,
    restricted: zeros(restricted),
    unknown: zeros(causes),
  };
}

export function placeCounts(mode: Mode) {
  let current = windowCounts();
  let first = windowCounts();
  let windows = 0,
    total = 0;
  let accumulated = zeros(causes);

  function record(code: Outcome, isFirst = false) {
    current.total++;
    if (isFirst) first.total++;
    if (code === "open") {
      current.open++;
      if (isFirst) first.open++;
      return "open";
    }
    if (Object.hasOwn(current.restricted, code)) {
      current.restricted[code]++;
      if (isFirst) first.restricted[code]++;
      return "restricted";
    }
    current.unknown[code]++;
    if (isFirst) first.unknown[code]++;
    return "unknown";
  }

  function flush() {
    console.info("Place counts " + JSON.stringify({ mode, ...current, first }));
    total += current.total;
    for (const cause of causes) accumulated[cause] += current.unknown[cause];
    current = windowCounts();
    first = windowCounts();
    windows++;
    if (total < 200 && windows < 6) return;

    const unknown = Object.values(accumulated).reduce((a, b) => a + b, 0);
    if (total >= 200 && unknown * 100 > total) {
      const cause = causes.reduce((a, b) =>
        accumulated[a] >= accumulated[b] ? a : b,
      );
      console.error(
        `Place alarm layer=page unknown=${unknown} total=${total} cause=${cause}`,
      );
    }
    accumulated = zeros(causes);
    windows = total = 0;
  }

  return { record, flush };
}
