import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

type Settings = { also?: string; gateway?: string };

function check(script: string, settings: Settings = {}) {
  return checkFiles({ ".next-production/static/main.js": script }, settings);
}

function checkFiles(files: Record<string, string>, settings: Settings = {}) {
  const web = mkdtempSync(join(tmpdir(), "built-hosts-"));
  for (const [file, contents] of Object.entries(files)) {
    const path = join(web, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  }
  const env = { ...process.env };
  delete env.BUILT_HOSTS_ALSO;
  delete env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
  if (settings.also !== undefined) env.BUILT_HOSTS_ALSO = settings.also;
  if (settings.gateway !== undefined)
    env.NEXT_PUBLIC_PERPS_GATEWAY_URL = settings.gateway;
  return spawnSync(process.execPath, ["scripts/built-hosts.mjs", web], {
    encoding: "utf8",
    env,
  });
}

const cleanBuild = { ".next-production/static/main.js": "void 0" };
const bundle = "public/static/charting_library/bundles/x.js";

for (const host of [
  "twemoji.maxcdn.com",
  "redux.js.org",
  "react-dnd.github.io",
  "securepubads.g.doubleclick.net",
  "adservice.google",
  "www.google-analytics.com",
  "cdnjs.cloudflare.com",
  "twitter.com",
]) {
  const url = "https://" + host;
  test("allow chart bundle to reference " + host, () => {
    const result = checkFiles({ ...cleanBuild, [bundle]: url });
    assert.equal(result.status, 0, result.stderr);
  });

  for (const file of [
    ".next-production/static/x.js",
    ".next-production/server/x.js",
    "public/x.js",
    "public/static/charting_library_other/x.js",
  ]) {
    test("reject " + host + " in " + file, () => {
      const result = checkFiles({ ...cleanBuild, [file]: url });
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(host + " " + file));
    });
  }
}

test("keep ordinary allowed hosts and placeholders in chart files", () => {
  const result = checkFiles({
    ...cleanBuild,
    [bundle]: 'https://example.com https://${a}.sourcify.dev',
  });
  assert.equal(result.status, 0, result.stderr);
});

for (const host of [
  "foreign.invalid",
  "x.twitter.com",
  "${a}.twitter.com",
  "${a}.maxcdn.com",
]) {
  test("reject chart bundle reference to " + host, () => {
    const result = checkFiles({ ...cleanBuild, [bundle]: "https://" + host });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(bundle));
  });
}

test("allow only the exact Supabase sign-in host on a built page", () => {
  const allowed = check("https://supabase.paxeer.app");
  assert.equal(allowed.status, 0, allowed.stderr);

  for (const host of ["supabase2.paxeer.app", "supabase.paxeer.app.example.com"]) {
    const result = check("https://" + host);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(host + " .next-production/static/main.js"));
  }
});

const staging = {
  also: "api-staging.invalid",
  gateway: "https://api-staging.invalid",
};

test("allow the exact staging gateway and announce it once", () => {
  const result = check(staging.gateway, staging);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    result.stdout.split("\n").filter((line) => line.startsWith("Extra host")),
    ["Extra host of this build: match"],
  );
  assert.ok(!result.stdout.includes(staging.also));
  assert.ok(!result.stderr.includes(staging.also));
});

test("allow the staging gateway with one closing slash", () => {
  const gateway = staging.gateway + "/";
  const result = check(gateway, { ...staging, gateway });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Extra host of this build: match$/m);
  assert.ok(!result.stdout.includes(staging.also));
  assert.ok(!result.stderr.includes(staging.also));
});

for (const [form, gateway] of [
  ["http", "http://" + staging.also],
  ["port 8443", staging.gateway + ":8443"],
  ["port 443", staging.gateway + ":443"],
  ["name and password", "https://user:pass@" + staging.also],
  ["path", staging.gateway + "/path"],
  ["two closing slashes", staging.gateway + "//"],
  ["query", staging.gateway + "?a=b"],
  ["empty query", staging.gateway + "?"],
  ["hash", staging.gateway + "#section"],
  ["empty hash", staging.gateway + "#"],
  ["leading space", " " + staging.gateway],
  ["trailing space", staging.gateway + " "],
  ["uppercase hostname", "https://" + staging.also.toUpperCase()],
  ["uppercase scheme", "HTTPS://" + staging.also],
]) {
  test("reject staging gateway with " + form, () => {
    const result = check("void 0", { ...staging, gateway });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "BUILT_HOSTS_ALSO: mismatch\n");
  });
}

for (const host of [
  "x.api-staging.invalid",
  "${a}.api-staging.invalid",
  "foreign.invalid",
]) {
  test("reject " + host + " in staging", () => {
    const result = check("https://" + host, staging);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /main\.js/);
  });
}

test("the staging gateway cannot grant a placeholder suffix", () => {
  const also = "api.staging.invalid";
  const result = check("https://${a}.staging.invalid", {
    also,
    gateway: "https://" + also,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /staging\.invalid/);
});

const production = readFileSync("deploy/build-args.production.env", "utf8")
  .match(/^NEXT_PUBLIC_PERPS_GATEWAY_URL=(.+)$/m)?.[1];
assert.ok(production);

for (const also of [undefined, ""]) {
  const state = also === undefined ? "unset" : "empty";
  test("reject staging with BUILT_HOSTS_ALSO " + state, () => {
    const result = check(staging.gateway, { gateway: staging.gateway, also });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /api-staging\.invalid/);
  });

  test("allow production with BUILT_HOSTS_ALSO " + state, () => {
    const result = check(production, { gateway: production, also });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /Extra host of this build/);
  });
}

function rejectSetting(settings: Settings) {
  const result = check("void 0", settings);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /BUILT_HOSTS_ALSO/);
}

for (const also of [staging.also, new URL(production).hostname]) {
  test("fail a clean production build with " + also, () => {
    rejectSetting({ gateway: production, also });
  });
}

for (const also of [
  " ",
  "single",
  "Api.invalid",
  "a.invalid b.invalid",
  "*.invalid",
  "https://a.invalid",
  "a.invalid:443",
  "a.invalid/path",
  ".a.invalid",
  "a.invalid.",
  "a..invalid",
  "a_b.invalid",
  "-a.invalid",
  "a-.invalid",
  "a".repeat(64) + ".invalid",
  "192.0.2.1",
]) {
  test("reject malformed BUILT_HOSTS_ALSO " + JSON.stringify(also), () => {
    rejectSetting({ also, gateway: "https://" + also });
  });
}

for (const suffix of ["org", "network"]) {
  for (const name of ["paxeer-network", "paxeer-network-i"]) {
    for (const prefix of ["", "api."]) {
      const also = prefix + [name, suffix].join(".");
      test("reject retired gateway " + also, () => {
        rejectSetting({ also, gateway: "https://" + also });
      });
    }
  }
}

test("a gateway setting cannot allow a chart host outside the library", () => {
  const gateway = "https://twitter.com";
  const result = check(gateway, { gateway, also: "twitter.com" });
  assert.equal(result.status, 1);
});

test("reject a missing gateway", () => {
  rejectSetting({ also: staging.also });
});

test("reject an unreadable gateway", () => {
  rejectSetting({ also: staging.also, gateway: "not a URL" });
});
