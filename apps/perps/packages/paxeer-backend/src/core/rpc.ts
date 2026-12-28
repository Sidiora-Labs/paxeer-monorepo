// Layer 2 — RPC endpoint list + viem fallback transport factory.
//
// Only advertise public hosts known to accept browser preflights.
// Order of precedence:
//
//   1. `NEXT_PUBLIC_PAXEER_RPC_URLS` (comma-separated) — full override.
//   2. `NEXT_PUBLIC_PAXEER_RPC_URL` (single) — preferred host plus defaults.
//   3. Hard-coded defaults below.
//
// Adding endpoints is a no-code change once an operator wires the env
// var into Vercel — keep both forms here so a hot-fix can ship without
// a redeploy.

import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  HttpRequestError,
  InternalRpcError,
  RpcRequestError,
  TimeoutError,
  UserRejectedRequestError,
  fallback,
  http,
  type Transport,
  type FallbackTransport,
  type HttpTransport,
} from "viem";
import { precompileErrorName } from "./errors/classify";

// api1 is a load-balanced pool and can briefly serve a stale chain head.
const DEFAULT_PAXEER_RPCS = [2, 3, 9, 10, 14].map(
  (id) => `https://api${id}.mainnet-beta.paxeer.network`,
);
export const PAXEER_READ_RPC_TIMEOUT_MS = 3_000;
export const PAXEER_SUBMISSION_RPC_TIMEOUT_MS = 15_000;

// JSON-RPC endpoints that must never serve reads, no matter what a
// deploy env pins:
//
//   - *.rpcpaxeer.online — the pre-migration Evmos-era network. Still
//     answers JSON-RPC but with the DEAD chain's state, so a receipt or
//     balance query "succeeds" with empty/old data and viem's fallback
//     never fails over.
//   - api.hyperpax.xyz — live chain, but its tx-by-hash/receipt index
//     does not resolve fresh transactions (deposits confirmed on-chain
//     while eth_getTransactionReceipt kept returning null). It remains
//     the SPOT REST/WS data API host; only JSON-RPC moved off it, to
//     stats.paxscan.io.
const LEGACY_RPC_HOSTS = [
  ".rpcpaxeer.online",
  "rpcpaxeer.online",
  "api.hyperpax.xyz",
  "stats.paxscan.io",
];

function isLegacyRpcUrl(url: string): boolean {
  try {
    const endpoint = new URL(url);
    const host = endpoint.hostname.replace(/\.$/, "");
    if (
      /^api(?:\d+\.mainnet-beta|-mainnet-beta)\.paxeer\.network$/.test(host)
    ) {
      return !DEFAULT_PAXEER_RPCS.includes(endpoint.origin);
    }
    return LEGACY_RPC_HOSTS.some((h) => host === h || host.endsWith(h));
  } catch {
    return true;
  }
}

function dedupe(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const url = raw.trim();
    if (!url) continue;
    if (seen.has(url)) continue;
    if (isLegacyRpcUrl(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

export function getPaxeerRpcUrls(): string[] {
  const multi = (process.env.NEXT_PUBLIC_PAXEER_RPC_URLS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (multi.length > 0) {
    const urls = dedupe(multi);
    // If the env pinned only legacy endpoints, fall back to the
    // defaults rather than shipping a client with zero transports.
    if (urls.length > 0) return urls;
  }
  const single = (process.env.NEXT_PUBLIC_PAXEER_RPC_URL ?? "").trim();
  if (single) {
    const urls = dedupe([single, ...DEFAULT_PAXEER_RPCS]);
    if (urls.length > 0) return urls;
  }
  return [...DEFAULT_PAXEER_RPCS];
}

/**
 * Build a viem fallback transport across all configured RPCs.
 *
 * `rank: true` periodically re-orders endpoints by latency so the
 * fastest healthy node serves the bulk of traffic. `retryCount: 0`
 * on the inner http() transports keeps fallback's own retry budget
 * the only retry surface — otherwise both layers retry and we burn
 * 9 × the budget on a slow node.
 */
export interface PaxeerTransportOptions {
  /** Timeout for an individual JSON-RPC request. Reads retain the 3 second default. */
  timeout?: number;
  /** Retries performed by each HTTP transport. */
  retryCount?: number;
  /** Retries performed by the fallback transport. */
  fallbackRetryCount?: number;
}

export function buildPaxeerTransport(
  rank = true,
  options: PaxeerTransportOptions = {},
): FallbackTransport {
  const urls = getPaxeerRpcUrls();
  // viem accepts a single transport when the array has one element,
  // but using fallback() unconditionally simplifies upgrade paths
  // (adding a second URL is just an env change).
  const transports = urls.map((url) =>
    http(url, {
      timeout: options.timeout ?? 3_000,
      retryCount: options.retryCount ?? 0,
    }),
  );
  return fallback(transports, {
    rank: rank && {
      interval: 30_000,
      sampleCount: 3,
      timeout: 1_000,
      weights: { latency: 0.5, stability: 0.5 },
    },
    retryCount: options.fallbackRetryCount ?? 2,
    retryDelay: 200,
  });
}

/** A single long-budget transport for write preflight requests. */
export function buildPaxeerSubmissionTransport(): Transport {
  // Keep the write budget bounded. A failed or rate-limited node is replaced
  // by one of the next two, while rank keeps the recently healthy node first.
  const urls = getPaxeerRpcUrls().slice(0, 3);
  const transports = urls.map((url) =>
    http(url, {
      timeout: PAXEER_SUBMISSION_RPC_TIMEOUT_MS,
      retryCount: 0,
    }),
  );
  const ranked = fallback(transports, {
    rank: {
      interval: 30_000,
      sampleCount: 3,
      timeout: 1_000,
      weights: { latency: 0.5, stability: 0.5 },
    },
    // The fallback loop itself visits each endpoint once. Retrying the whole
    // fallback would multiply the three-endpoint cap.
    retryCount: 0,
    retryDelay: 200,
    // A decoded contract refusal is final for this request. Failover is only
    // for an unavailable or rate-limited endpoint.
    shouldThrow: isSubmissionRefusal,
  });
  return withGasEstimates(ranked, urls);
}

function isSubmissionRefusal(error: Error) {
  if (
    error instanceof InternalRpcError ||
    error instanceof RpcRequestError ||
    error instanceof UserRejectedRequestError
  )
    return true;
  if (error instanceof TimeoutError) return false;
  if (error instanceof HttpRequestError) {
    return !(
      error.status === undefined ||
      error.status === 429 ||
      error.status >= 500
    );
  }
  const value = error as { name?: unknown; message?: unknown };
  const name = typeof value.name === "string" ? value.name : "";
  const message =
    typeof value.message === "string" ? value.message : String(error);
  return (
    error instanceof ContractFunctionExecutionError ||
    error instanceof ContractFunctionRevertedError ||
    name === "ContractFunctionRevertedError" ||
    name === "ContractFunctionExecutionError" ||
    /execution reverted|vm exception|revert(?:ed)?/i.test(message)
  );
}

export function isHeightUnavailableError(raw: unknown): boolean {
  let current: unknown = raw;
  for (let depth = 0; depth < 12 && current; depth++) {
    const message =
      current instanceof Error ? current.message : String(current);
    if (
      /requested height .*not yet available|safe latest .*block height not yet available/i.test(
        message,
      )
    )
      return true;
    if (typeof current !== "object") return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

// An estimate can take longer than the read timeout on a large account.
// Reuse the last responsive endpoint without starting another ranker. Only
// race read-only estimates, never wallet requests or ordinary RPC reads.
export function withGasEstimates(
  base: FallbackTransport | HttpTransport,
  urls = getPaxeerRpcUrls(),
): Transport {
  return (config) => {
    const transport = base(config);
    let preferred = urls[0];
    if (transport.value && "onResponse" in transport.value)
      transport.value.onResponse(({ status, transport }) => {
        if (status === "success" && transport.value?.url)
          preferred = transport.value.url;
      });
    return {
      ...transport,
      request: ((request, options) => {
        if (request.method !== "eth_estimateGas")
          return transport.request(request, options);

        const controller = new AbortController();
        const first = preferred;
        const others = urls.filter((url) => url !== first);
        let hedge: ReturnType<typeof setTimeout> | undefined;
        let deadline: ReturnType<typeof setTimeout>;
        return new Promise((resolve, reject) => {
          let pending = 0;
          const launch = (url: string) => {
            pending++;
            const node = http(url, {
              retryCount: 0,
              timeout: 0,
              fetchOptions: { signal: controller.signal },
            })(config);
            node.request(request).then(resolve, (error) => {
              pending--;
              if (controller.signal.aborted) return;
              // A lagging or broken node cannot veto another node's estimate.
              if (!isHeightUnavailableError(error) && precompileErrorName(error))
                return reject(error);
              if (others.length) launch(others.shift()!);
              else if (!pending) reject(error);
            });
          };
          deadline = setTimeout(() => {
            reject(new TimeoutError({ body: request, url: first }));
          }, PAXEER_SUBMISSION_RPC_TIMEOUT_MS);
          if (others.length)
            hedge = setTimeout(() => {
              for (const url of others.splice(0)) launch(url);
            }, PAXEER_READ_RPC_TIMEOUT_MS);
          launch(first);
        }).finally(() => {
          clearTimeout(hedge);
          clearTimeout(deadline);
          controller.abort();
        });
      }) as typeof transport.request,
    };
  };
}
