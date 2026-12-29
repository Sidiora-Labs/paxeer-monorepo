const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const PACKAGES = path.join(__dirname, "..", "..");
const OWNER = "Paxeer-Network";

// A fresh process without any PAXEER_NETWORK_* variable: what a user gets who
// has set nothing.
function defaultConstants() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("PAXEER_NETWORK_"),
    ),
  );
  const file = path.join(__dirname, "..", "src", "internal", "constants.js");
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        "-e",
        "process.stdout.write(JSON.stringify(require(process.argv[1])))",
        file,
      ],
      { env, encoding: "utf8" },
    ),
  );
}

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(js|mjs|ts)$/.test(entry.name) ? [full] : [];
  });
}

test("with no address set, sign-in and page go to our own hosts", () => {
  const constants = defaultConstants();
  assert.equal(
    constants.AUTH_API_BASE_URL,
    "https://dex-api.paxeer.network/api/auth",
  );
  assert.equal(
    constants.MARKETPLACE_API_BASE_URL,
    "https://dex-api.paxeer.network/api/marketplace",
  );
  assert.equal(
    constants.MARKETPLACE_WEB_LOGIN_URL,
    "https://dex.paxeer.network/en/cli/login",
  );
});

test("the template, the skills and the SDK source come from our own GitHub account", () => {
  assert.equal(
    defaultConstants().PAXEER_NETWORK_SKILLS_REPO,
    `${OWNER}/paxeer-network-skills`,
  );
  const read = (file) => fs.readFileSync(path.join(PACKAGES, file), "utf8");
  assert.match(
    read("cli/src/commands/create/plugin.js"),
    /^const TEMPLATE_REPO = "Paxeer-Network\/paxeer-network-plugin-template";$/m,
  );
  assert.match(
    read("sdk-docs/src/fetchSdkSource.ts"),
    /^const DEFAULT_OWNER = "Paxeer-Network";$/m,
  );
});

test("no source file of the two packages names another owner of our repositories", () => {
  const found = [];
  const files = ["cli/src", "sdk-docs/src", "sdk-docs/scripts"].flatMap((dir) =>
    sourceFiles(path.join(PACKAGES, dir)),
  );
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const named =
      /(?<![\w@.-])([\w-]+)\/(?:js-sdk|paxeer-network-(?:plugin-template|skills))\b/g;
    for (const [, owner] of text.matchAll(named)) {
      found.push(owner);
      assert.equal(owner, OWNER, path.relative(PACKAGES, file));
    }
  }
  assert.ok(found.length >= 6, `only ${found.length} names found`);
});
