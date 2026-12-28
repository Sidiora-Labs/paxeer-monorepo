import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isIP } from "node:net";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const web =
  process.argv[2] ?? fileURLToPath(new URL("../apps/web/", import.meta.url));
const build = join(web, ".next-production");
const allowed = new Set(
  readFileSync(new URL("./built-hosts.txt", import.meta.url), "utf8")
    .trim()
    .split(/\s+/),
);

// Only the chart library copied into the image needs these hosts.
const chartDir = join(web, "public", "static", "charting_library") + sep;
const chartHosts = new Set([
  "twemoji.maxcdn.com",
  "redux.js.org",
  "react-dnd.github.io",
  "securepubads.g.doubleclick.net",
  "adservice.google",
  "www.google-analytics.com",
  "cdnjs.cloudflare.com",
  "twitter.com",
]);

function invalidSetting(reason) {
  console.error("BUILT_HOSTS_ALSO:", reason);
  process.exit(1);
}

const also = process.env.BUILT_HOSTS_ALSO;
if (also) {
  const labels = also.split(".");
  const validLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (
    also.length > 253 ||
    labels.length < 2 ||
    isIP(also) ||
    labels.some((label) => !validLabel.test(label))
  )
    invalidSetting("expected one plain lower-case hostname with a dot");
  const retired = new RegExp(
    ["paxeer-network", "(-i)?[.](org|network)"].join(""),
  );
  if (retired.test(also)) invalidSetting("retired host");
  if (allowed.has(also)) invalidSetting("host already in built-hosts.txt");
  if (chartHosts.has(also)) invalidSetting("host reserved for the chart library");

  const gateway = process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
  if (!gateway || !URL.canParse(gateway))
    invalidSetting("missing or invalid NEXT_PUBLIC_PERPS_GATEWAY_URL");
  const expected = "https://" + also;
  if (gateway !== expected && gateway !== expected + "/")
    invalidSetting("mismatch");
  console.log("Extra host of this build: match");
}

const rejected = new Map();
let scripts = 0;
let files = 0;

function scan(path) {
  const inChart = path.startsWith(chartDir);
  const source = readFileSync(path, "utf8").replace(/\\+\//g, "/");
  // Keep URL credentials out of diagnostics. Only a leading interpolation
  // permits matching a known host suffix instead of an exact hostname.
  const urls =
    /(?:(?:https?|wss?):|["'`])\/\/(?:[^\s/"'`@?#<>]*@)?(\$\{[^{}]*\}\.?)?(\[[\da-f:.]+\]|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)/giu;
  for (const [, placeholder, literal] of source.matchAll(urls)) {
    const host = literal.toLowerCase();
    if (allowed.has(host)) continue;
    if (!placeholder && (host === also || (inChart && chartHosts.has(host))))
      continue;
    if (
      placeholder &&
      host.includes(".") &&
      [...allowed].some((name) => name.endsWith("." + host))
    )
      continue;
    if (!rejected.has(host)) rejected.set(host, new Set());
    rejected.get(host).add(relative(web, path));
  }
}

function walk(dir, root) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, root);
    else if (
      entry.isFile() &&
      /\.(?:[cm]?js|css|html|json|txt|svg|map)$/i.test(entry.name)
    ) {
      // Server maps are neither executed nor served to browsers.
      if (root === "server" && entry.name.endsWith(".map")) continue;
      if (root !== "public" && /\.[cm]?js$/i.test(entry.name)) scripts++;
      files++;
      scan(path);
    }
  }
}
walk(join(build, "static"), "static");
walk(join(build, "server"), "server");
walk(join(web, "public"), "public");
if (!scripts) {
  console.error("Missing production build or no build scripts in", build);
  process.exitCode = 1;
}
for (const [host, paths] of rejected) {
  console.error(host, ...paths);
  process.exitCode = 1;
}
console.log(
  `Checked ${files} files, ${scripts} build scripts, ${rejected.size} unapproved hosts`,
);
