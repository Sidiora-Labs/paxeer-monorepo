import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { join } from "node:path";
import type { GetServerSidePropsContext } from "next";
import { getRequestMeta } from "next/dist/server/request-meta";
import { packed, placeTable } from "./placeTable";
import { placeCounts, placeMode, type Outcome } from "./placeCounts";
import type { Place } from "@paxeer-network/paxeer-backend/region";

function networks(setting: string) {
  const list = new BlockList();
  for (const item of setting.split(",")) {
    const [address, bits, ...extra] = item.trim().split("/");
    const family = isIP(address);
    if (!family || extra.length || address.includes("%")) continue;
    const type = family === 4 ? "ipv4" : "ipv6";
    if (bits === undefined) list.addAddress(address, type);
    else if (/^\d+$/.test(bits) && Number(bits) <= (family === 4 ? 32 : 128))
      list.addSubnet(address, Number(bits), type);
  }
  return list;
}

const local = networks(
  [
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.0.0.0/24",
    "192.0.2.0/24",
    "192.168.0.0/16",
    "192.88.99.0/24",
    "198.18.0.0/15",
    "198.51.100.0/24",
    "203.0.113.0/24",
    "224.0.0.0/3",
    "2001:2::/48",
    "3fff::/20",
    "2001:db8::/32",
  ].join(","),
);

export function addressResolver(peers = "", header = "x-real-ip") {
  const trusted = networks(peers);
  const key = header.trim().toLowerCase();
  return (req: IncomingMessage) => {
    const peer = req.socket.remoteAddress;
    if (!peer || !isIP(peer) || peer.includes("%"))
      return "peer_unknown" as const;
    let raw = peer;
    if (trusted.check(peer, isIP(peer) === 4 ? "ipv4" : "ipv6")) {
      const value = req.headers[key];
      if (value === undefined) return "header_missing" as const;
      if (Array.isArray(value)) return "header_doubled" as const;
      // Some singleton headers are silently deduplicated by the HTTP parser.
      let seen = 0;
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        if (req.rawHeaders[i].toLowerCase() === key && ++seen > 1)
          return "header_doubled" as const;
      raw = value;
    }
    if (raw.length > 45 || raw.includes("%") || !isIP(raw))
      return "header_malformed" as const;
    const ip = packed(raw);
    // Public IPv6 unicast is in 2000::/3. Mapped addresses use the IPv4 checks.
    if (
      (ip.length === 16 && (ip[0] & 0xe0) !== 0x20) ||
      local.check(raw, isIP(raw) === 4 ? "ipv4" : "ipv6")
    )
      return "private_reserved" as const;
    return ip;
  };
}

export function createLookup(
  load: () => Promise<Buffer>,
  mode = placeMode(),
  address = addressResolver(
    process.env.PLACE_TRUSTED_PEERS,
    process.env.PLACE_CLIENT_HEADER,
  ),
) {
  const counts = placeCounts(mode);
  const ready =
    mode === "off" ? Promise.resolve(undefined) : load().then(placeTable);

  async function decide(req: IncomingMessage, first = false): Promise<Place> {
    if (mode === "off") return "open";
    const lookup = await ready.catch(() => undefined);
    let code: Outcome = "table_missing";
    if (lookup) {
      try {
        const ip = address(req);
        code = Buffer.isBuffer(ip) ? lookup(ip) : ip;
      } catch {
        code = "decision_error";
      }
    }
    const place = counts.record(code, first);
    return mode === "count" ? "open" : place;
  }
  return { ready, decide, flush: counts.flush, mode };
}

const shared = globalThis as typeof globalThis & {
  __place?: ReturnType<typeof createLookup>;
};

export function placeService() {
  if (!shared.__place) {
    const service = createLookup(async () => {
      try {
        return await readFile(join(process.cwd(), "place/place.bin"));
      } catch {
        throw new Error("Place table missing or unreadable");
      }
    });
    setInterval(service.flush, 600_000).unref();
    shared.__place = service;
  }
  return shared.__place;
}

export async function region(
  req: IncomingMessage,
  res: ServerResponse,
  first = false,
) {
  res.setHeader("Cache-Control", "private, no-store");
  return placeService().decide(req, first);
}

export async function getServerSideProps({
  req,
  res,
}: GetServerSidePropsContext) {
  // Next also runs server props for in-app navigation via /_next/data.
  const first = !getRequestMeta(req, "isNextDataReq");
  return { props: { place: await region(req, res, first) } };
}
