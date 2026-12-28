import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { DefaultConfigStore } from "../packages/core/src/configStore/defaultConfigStore";
import { useMainTokenStore } from "../packages/hooks/src/provider/store/mainTokenStore";

test("source contains no retired addresses", () => {
  const forbidden = new RegExp(
    ["paxeer-network", "(-i)?[.](org|network)"].join(""),
    "i",
  );
  const hits: string[] = [];
  function scan(dir: string) {
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (file.name === "node_modules" || file.name.startsWith(".next"))
        continue;
      const path = join(dir, file.name);
      if (file.isDirectory()) scan(path);
      else if (file.isFile() && forbidden.test(readFileSync(path, "utf8")))
        hits.push(path);
    }
  }
  ["apps", "packages", "scripts"].forEach(scan);
  assert.deepEqual(hits, []);
});

test("missing store address sets error without fetching", async (t) => {
  const fetchSpy = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected request");
  });
  await useMainTokenStore.getState().fetchData();
  assert.equal(fetchSpy.mock.callCount(), 0);
  assert.match(useMainTokenStore.getState().error?.message ?? "", /baseUrl/);
  assert.equal(useMainTokenStore.getState().loading, false);
});

test("DefaultConfigStore requires each address", () => {
  const urls = {
    apiBaseUrl: "https://api.invalid",
    publicWsUrl: "wss://public.invalid",
    privateWsUrl: "wss://private.invalid",
    operatorUrl: "https://operator.invalid",
  };
  for (const key of Object.keys(urls)) {
    assert.throws(
      () => new DefaultConfigStore({ ...urls, [key]: undefined }),
      new RegExp(key),
    );
  }
  assert.equal(new DefaultConfigStore(urls).get("apiBaseUrl"), urls.apiBaseUrl);
});

function check(script?: string, file = "static/main.js") {
  return checkFiles(
    script === undefined ? {} : { [`.next-production/${file}`]: script },
  );
}

function checkFiles(files: Record<string, string>) {
  const web = mkdtempSync(join(tmpdir(), "built-hosts-"));
  for (const [file, contents] of Object.entries(files)) {
    const path = join(web, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  return spawnSync(process.execPath, ["scripts/built-hosts.mjs", web], {
    encoding: "utf8",
  });
}

test("allowed build", () => {
  const result = check('"https://docs.paxeer.app/perpetuals"');
  assert.equal(result.status, 0, result.stderr);
});
for (const url of [
  "https://foreign.invalid/path",
  "wss:\\/\\/foreign.invalid",
  "HTTP://FOREIGN.INVALID",
  '"//foreign.invalid"',
  "'\\/\\/foreign.invalid'",
  "ws://${region}foreign.invalid",
  "https://${region}.foreign.invalid",
]) {
  test("reject " + url, () => {
    const result = check(url);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /foreign\.invalid/);
    assert.match(result.stderr, /main\.js/);
  });
}
test("reject missing or scriptless build", () => {
  for (const result of [check(), check("{}", "server/data.json")]) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, /build/i);
  }
});

const cleanBuild = { ".next-production/static/main.js": "void 0" };
const foreign = '"https://foreign.invalid/path"';
const serverMap = ".next-production/server/chunks/main.js.map";

test("skip a foreign host only in a server source map", () => {
  const result = checkFiles({ ...cleanBuild, [serverMap]: foreign });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Checked 1 files, 1 build scripts, 0 unapproved hosts/,
  );
});

for (const file of [
  ".next-production/server/chunks/main.js",
  ".next-production/static/chunks/main.js.map",
  "public/main.js.map",
  ".next-production/server/data.json",
]) {
  test("reject a foreign host in " + file, () => {
    const result = checkFiles({ ...cleanBuild, [file]: foreign });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /foreign\.invalid/);
    assert.ok(result.stderr.includes(file));
  });
}

test("reject a foreign host in a public SVG", () => {
  const result = checkFiles({
    ...cleanBuild,
    "public/icons/logo.svg": '<image href="//foreign.invalid/x" />',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /public\/icons\/logo\.svg/);
});

test("reject a build containing only server maps", () => {
  const result = checkFiles({ [serverMap]: foreign });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no build scripts/);
  assert.match(
    result.stdout,
    /Checked 0 files, 0 build scripts, 0 unapproved hosts/,
  );
});

test("literal subdomains are not covered by a listed host", () => {
  const result = check("https://extra.docs.paxeer.app");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /extra\.docs\.paxeer\.app/);
});

test("CLI has no marketplace destinations without configuration", () => {
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const assert = require("node:assert/strict");
    const config = require("./packages/cli/src/internal/constants");
    assert.equal(config.MARKETPLACE_WEB_LOGIN_URL, undefined);
    assert.equal(config.MARKETPLACE_API_PLUGINS_URL, undefined);
    assert.throws(() => config.getMarketplaceApiPluginUrl("demo"), /PAXEER_NETWORK_API_URL/);
  `,
    ],
    {
      env: {
        ...process.env,
        PAXEER_NETWORK_WEB_URL: "",
        PAXEER_NETWORK_API_URL: "",
      },
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0, result.stderr);
});
