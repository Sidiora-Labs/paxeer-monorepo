const path = require("node:path");
const fs = require("node:fs");
module.exports = {
  reactStrictMode: true,
  distDir:
    process.env.PAXEER_NETWORK_BUILD_DIR ||
    (process.env.NODE_ENV === "production" ? ".next-production" : ".next-dev"),
  output: "standalone",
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
