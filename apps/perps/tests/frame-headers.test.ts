import type { NextApiRequest, NextApiResponse } from "next";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { expect, it, vi } from "vitest";
import nextConfig from "../apps/web/next.config.js";

it.each(["/", "/trade", "/made-up", "/_next/static/chunk.js", "/api/build-id"])(
  "limits framing of %s to the same origin",
  async (url) => {
    const { headers } = await unstable_getResponseFromNextConfig({
      url,
      nextConfig,
    });
    expect(headers.get("Content-Security-Policy")).toBe(
      "frame-ancestors 'self'",
    );
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
  },
);

it("keeps the site frame policy when forwarding candle HEAD metadata", async () => {
  vi.stubEnv("MARKET_PROXY_ORIGIN", "https://127.0.0.1");
  vi.stubEnv("NEXT_PUBLIC_PERPS_GATEWAY_URL", "https://127.0.0.1");
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(null, {
        headers: {
          "Content-Security-Policy": "frame-ancestors *",
          "X-Frame-Options": "DENY",
          ETag: '"v1"',
        },
      }),
  );
  try {
    const { default: candle } =
      await import("../apps/web/src/pages/api/candle/[...path]");
    const req = {
      method: "HEAD",
      query: { path: ["config"] },
      socket: { remoteAddress: "127.0.0.1" },
    } as NextApiRequest;
    const setHeader = vi.fn();
    const res = {
      setHeader,
      status: vi.fn().mockReturnThis(),
      end: vi.fn(),
    } as unknown as NextApiResponse;
    await candle(req, res);
    expect(setHeader.mock.calls).toEqual([["etag", '"v1"']]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
