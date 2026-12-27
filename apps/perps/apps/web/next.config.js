const path = require("node:path");
const fs = require("node:fs");
module.exports = {
  reactStrictMode: true,
  distDir:
    process.env.PAXEER_NETWORK_BUILD_DIR ||
    (process.env.NODE_ENV === "production" ? ".next-production" : ".next-dev"),
  output: "standalone",
  outputFileTracingIncludes: { "/*": ["./place/place.bin"] },
  // Keep installed shortcuts, wallet icons and cached preview URLs working.
  async rewrites() {
    return {
      beforeFiles: [{ source: "/404", destination: "/page-missing" }],
      afterFiles: [
        ...["/android/:file.png", "/ios/:file.png", "/windows/:file.png",
          "/icons/sidiora-:size.png", "/brand/paxeer-x.png", "/brand/sidiora-labs.png",
          "/vaults/paxeer-network_vault_card_bg.png"].map((source) => ({
            source, destination: "/icons/icon-512.png",
          })),
        ...["/assets/logo.svg", "/paxeer-network.svg", "/paxeer-network-logo.svg",
          "/paxeer-network_logo.svg", "/paxeer-network-white.svg"].map((source) => ({
            source, destination: "/logos/xTrades-logo-on-dark.svg",
          })),
        ...["/paxeer-network-symbol.svg", "/paxeer-network-logo-secondary.svg",
          "/pax-white.svg", "/icons/paxeer-wallet.svg"].map((source) => ({
            source, destination: "/icons/favicon.svg",
          })),
        { source: "/paxeer-network-black.svg", destination: "/logos/xTrades-symbol-on-light.svg" },
        { source: "/image.png", destination: "/social/xTrades-OG-dark.png" },
        { source: "/pnl/poster_bg_:id.png", destination: "/pnl/xTrades.png" },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
  outputFileTracingRoot: path.join(__dirname, "../.."),
  turbopack: {},
  serverExternalPackages: ["@sentry/nextjs"],
  transpilePackages: fs
    .readdirSync(path.join(__dirname, "../../packages"))
    .filter((name) =>
      fs.existsSync(
        path.join(__dirname, "../../packages", name, "package.json"),
      ),
    )
    .map(
      (name) =>
        require(path.join(__dirname, "../../packages", name, "package.json"))
          .name,
    ),
  images: { unoptimized: true },
  experimental: { cpus: 2 },
  webpack(config) {
    config.externals.push("pino-pretty", "lokijs", "encoding");
    return config;
  },
};
