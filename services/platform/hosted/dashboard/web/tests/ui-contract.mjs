import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  gatewayOriginConfigured,
  readGatewayTenant,
} from "../app/runtime-config.ts";

assert.equal(readGatewayTenant("tenant-01.example"), "tenant-01.example");
assert.equal(readGatewayTenant(undefined), undefined);
assert.equal(readGatewayTenant("Tenant"), undefined);
assert.equal(readGatewayTenant("a".repeat(96)), undefined);
assert.equal(gatewayOriginConfigured("https://gateway.example"), true);
assert.equal(gatewayOriginConfigured(""), false);
assert.equal(gatewayOriginConfigured(undefined), false);

const pageSource = await readFile(
  new URL("../app/page.tsx", import.meta.url),
  "utf8",
);
const source = await readFile(
  new URL("../app/dashboard-client.tsx", import.meta.url),
  "utf8",
);
for (const surface of [
  "API keys",
  "Requests",
  "Webhook endpoints",
  "Delivery log",
  "test payments",
  "verified receipts",
]) {
  assert.match(
    source,
    new RegExp(surface, "i"),
    `developer surface missing: ${surface}`,
  );
}
assert.match(
  source,
  /from "@layerx\/ui"/,
  "dashboard must consume the owner UI package",
);
assert.doesNotMatch(
  source,
  /x-layerx-principal/i,
  "dashboard must never trust an identity header",
);

const globalsPath = fileURLToPath(
  new URL("../app/globals.css", import.meta.url),
);
const globals = await readFile(globalsPath, "utf8");
const sourceMatch = globals.match(/@source\s+["']([^"']+)["']/);
assert.ok(sourceMatch, "dashboard styles must name the UI source");
const uiSourcePath = resolve(dirname(globalsPath), sourceMatch[1]);
assert.equal(
  (await stat(uiSourcePath)).isDirectory(),
  true,
  "dashboard UI source must resolve to a directory",
);
assert.equal(
  (await stat(resolve(uiSourcePath, "components/app-shell.tsx"))).isFile(),
  true,
  "dashboard UI source must include app-shell.tsx",
);

for (const control of [
  "Create key & sign in",
  "Use browser key",
  "Sign in with token",
  "Sign out",
  "Copy public key",
  "Issue key",
  "Rotate",
  "Revoke",
  "Copy secret",
  "This secret is shown once",
  "No active key holds a request quota.",
]) {
  assert.ok(
    source.includes(control),
    `dashboard session control is present: ${control}`,
  );
}
for (const scope of [
  "activity:write",
  "program:call",
  "program:read",
  "program:simulate",
  "receipt:read",
  "state:read",
]) {
  assert.ok(source.includes(scope), `dashboard key scope is present: ${scope}`);
}
assert.match(
  source,
  /quota_requests|key-quota-requests/,
  "key issuance exposes request quota",
);
assert.match(
  source,
  /quota_window_seconds|key-quota-window/,
  "key issuance exposes quota window",
);
assert.match(
  source,
  /<DashboardDialog[\s\S]*title="Revoke this key\?"/,
  "revoke requires confirmation",
);
assert.match(
  source,
  /<DashboardDialog[\s\S]*title="Your new key secret"/,
  "key secret is shown in a dialog",
);
const dialogSource = await readFile(
  new URL("../app/dashboard-dialog.tsx", import.meta.url),
  "utf8",
);
assert.match(
  dialogSource,
  /<dialog[\s\S]*aria-labelledby=\{titleId\}/,
  "key dialogs have native modal semantics and a name",
);
assert.match(
  dialogSource,
  /element\.showModal\(\)/,
  "key dialogs open with native focus containment",
);
assert.match(
  dialogSource,
  /onCancel=[\s\S]*onOpenChange\(false\)/,
  "Escape requests dialog dismissal",
);
assert.match(
  source,
  /autoFocus[\s\S]*>\s*Keep key\s*<\/Button>/,
  "revocation starts on the safe action",
);
assert.match(
  source,
  /trailingCaption=\{\s*key.disabled\s*\?\s*undefined\s*:/,
  "revoked keys omit the remaining count",
);
assert.match(
  source,
  /operationKey\(\)/,
  "key writes use fresh idempotency keys",
);
assert.match(source, /onRefresh\(\)/, "key writes refresh the dashboard");
assert.match(
  source,
  /const readHeldBrowserKey = useCallback\(async \(\) =>[\s\S]*browserKeyState\(\)[\s\S]*setHeldBrowserKey\(\{ ed25519: false, hasKey: false \}\)/,
  "the shell rereads browser-key state and treats reader failures as no key",
);
assert.match(
  source,
  /onSignedIn=\{onSignedIn\}[\s\S]*KeysPanel\s+keys=\{overview\.keys\}\s+browserKey=\{heldBrowserKey\}/,
  "the post-sign-in browser key state reaches the Keys view",
);
assert.match(
  source,
  /createDeveloperKey\(\)[\s\S]*setKeyState\(\{ ed25519: true, hasKey: true, publicKey \}\)[\s\S]*onSignedIn\(\)/,
  "a key created during sign-in is used by the dashboard without a reload",
);
assert.match(
  source,
  /disabled=\{busy !== undefined \|\| !browserKey\?\.publicKey\}/,
  "issuance stays disabled until a browser public key is held",
);
assert.match(
  source,
  /if \(needsSession\) \{\s*return \([\s\S]*?<SignInView/,
  "a refused read presents the sign-in view",
);
assert.match(
  source,
  /notificationControl=\{signOutControl\}/,
  "the shell presents sign-out on desktop and mobile",
);
assert.match(
  source,
  /sessionRequest\("\/session", \{\}, "DELETE"\)/,
  "sign-out removes the host session cookie",
);
assert.match(
  source,
  /does not support Ed25519/,
  "the token path explains browser key support",
);

assert.match(
  source,
  /role="tablist"\s+aria-label="Dashboard section"/,
  "dashboard sections expose a named tab group",
);
assert.match(
  source,
  /aria-selected=\{active === tab.value\}/,
  "tabs expose their selected section",
);
assert.match(
  source,
  /tabIndex=\{active === tab.value \? 0 : -1\}/,
  "only the selected tab is in sequential focus order",
);
for (const key of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
  assert.ok(
    source.includes(`event.key === "${key}"`),
    `section tabs support ${key}`,
  );
}
assert.match(
  source,
  /role="tabpanel"/,
  "the selected section exposes a tab panel",
);
assert.match(
  source,
  /aria-labelledby=\{`tab-\$\{active\}`\}/,
  "the selected tab names its panel",
);
assert.doesNotMatch(
  pageSource,
  /gateway-tenant/,
  "the server page does not render a tenant field",
);
assert.doesNotMatch(
  source,
  /gateway-tenant|name="tenant"|Gateway tenant/,
  "the sign-in view does not collect a tenant",
);
assert.match(
  pageSource,
  /dynamic\s*=\s*"force-dynamic"/,
  "the page reads runtime settings for each request",
);
assert.match(
  pageSource,
  /DASHBOARD_GATEWAY_TENANT/,
  "the page receives the gateway tenant from its runtime setting",
);
assert.match(
  source,
  /registrationProof\(gatewayTenant\)[\s\S]*sessionProof\(gatewayTenant\)/,
  "key proofs use the runtime gateway tenant",
);
assert.match(
  source,
  /name="token"\s+type="password"\s+autoComplete="current-password"/,
  "token sign-in supports credential autofill",
);
assert.match(
  source,
  /onInvalid=\{\(event\) =>/,
  "native token validation exposes an error after interaction",
);
assert.match(
  globals,
  /overflow-wrap: anywhere/,
  "long identifiers stay readable inside their card",
);
assert.match(
  globals,
  /\.dashboard-card \[role="listitem"\]\s*\{(?=[^}]*display:\s*flex)(?=[^}]*flex-wrap:\s*nowrap)(?=[^}]*align-items:\s*center)/,
  "dashboard rows keep horizontal tracks aligned at the center",
);
assert.match(
  globals,
  /min-block-size: var\(--touch-target\)/,
  "controls use the shared touch target",
);
assert.doesNotMatch(
  globals.replace(/:root\s*\{[^}]*\}/g, ""),
  /#[0-9a-f]{3,8}\b|(?:rgb|hsl|oklch)\(/i,
  "dashboard components read the declared colour roles",
);

const tokenSheet = globals;
function tokenPair(name) {
  const match = tokenSheet.match(
    new RegExp(`--${name}:\\s*light-dark\\((#[0-9a-f]+),\\s*(#[0-9a-f]+)\\)`),
  );
  assert.ok(match, `token has light and dark values: ${name}`);
  return [match[1], match[2]];
}
function luminance(hex) {
  const channels = [0, 2, 4].map(
    (offset) => Number.parseInt(hex.slice(offset + 1, offset + 3), 16) / 255,
  );
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function contrast(foreground, background) {
  const light = luminance(foreground);
  const dark = luminance(background);
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
}
const brandTokenSheet = await readFile(
  new URL(
    "../../../../../../apps/launchpad/web/src/app/tokens.css",
    import.meta.url,
  ),
  "utf8",
);
for (const [token, brandRole] of [
  ["background", "canvas"],
  ["surface", "surface-1"],
  ["surface-sunken", "surface-2"],
  ["border", "surface-3"],
  ["surface-hover", "surface-hover"],
  ["surface-active", "surface-active"],
  ["foreground", "text"],
  ["foreground-secondary", "text-muted"],
  ["muted-foreground", "text-muted"],
  ["faint-foreground", "text-faint"],
  ["disabled-foreground", "text-disabled"],
  ["border-strong", "control-edge"],
  ["primary", "accent"],
  ["accent", "accent"],
  ["primary-hover", "accent-hover"],
  ["primary-active", "accent-active"],
  ["primary-foreground", "on-accent"],
  ["accent-foreground", "on-accent"],
  ["accent-soft", "accent-soft"],
  ["accent-soft-strong", "accent-soft-strong"],
  ["destructive", "danger"],
  ["destructive-strong", "danger-strong"],
  ["destructive-foreground", "on-danger"],
  ["destructive-soft", "danger-soft"],
  ["warning", "warning"],
  ["warning-soft", "warning-soft"],
  ["info", "info"],
  ["info-soft", "info-soft"],
  ["surface-inverse", "surface-inverse"],
  ["accent-strong", "focus"],
]) {
  const values = tokenPair(token);
  for (const [index, scheme] of ["light", "dark"].entries()) {
    const value = brandTokenSheet.match(
      new RegExp(`--sl-${brandRole}-${scheme}:\\s*(#[0-9a-f]+);`),
    );
    assert.ok(value, `brand role is present: ${brandRole} ${scheme}`);
    assert.equal(
      values[index],
      value[1],
      `${token} carries ${brandRole} in ${scheme}`,
    );
  }
}
const [primaryLight, primaryDark] = tokenPair("primary");
const [primaryForegroundLight, primaryForegroundDark] =
  tokenPair("primary-foreground");
for (const [foreground, background, scheme] of [
  [primaryForegroundLight, primaryLight, "light"],
  [primaryForegroundDark, primaryDark, "dark"],
]) {
  assert.ok(
    contrast(foreground, background) >= 4.5,
    `busy control contrast holds in ${scheme} scheme`,
  );
}
assert.match(
  globals,
  /dashboard-busy-control\[aria-busy="true"\][\s\S]*background-color: var\(--primary\)[\s\S]*color: var\(--primary-foreground\)[\s\S]*opacity: 1/,
  "busy controls use opaque primary colours from the view class",
);

const layoutSource = await readFile(
  new URL("../app/layout.tsx", import.meta.url),
  "utf8",
);

function signed_out_visitor_makes_no_dashboard_read() {
  assert.match(source, /sessionPresent: boolean/);
  assert.match(
    source,
    /const \[needsSession, setNeedsSession\] = useState\(!sessionPresent\)/,
  );
  const refresh = source.slice(
    source.indexOf("const refresh = useCallback"),
    source.indexOf("const onSignedIn = useCallback"),
  );
  assert.match(
    refresh,
    /const refresh = useCallback\(async \(\) => \{\s*if \(needsSession\) return;[\s\S]*Promise\.all\(\[/,
  );
  for (const path of [
    "/overview",
    "/requests?limit=100",
    "/webhook-deliveries?limit=100",
  ]) {
    assert.equal(
      source.split(`read("${path}",`).length - 1,
      1,
      `one read site for ${path}`,
    );
    assert.ok(
      refresh.includes(`read("${path}",`),
      `${path} is behind the session guard`,
    );
  }
  assert.match(
    refresh,
    /useEffect\(\(\) => \{\s*if \(needsSession\) return;\s*void refresh\(\);\s*\}, \[refresh, needsSession\]\)/,
  );
  assert.match(
    source,
    /const onSignedIn = useCallback\(async \(\) => \{\s*await readHeldBrowserKey\(\);\s*setNeedsSession\(false\);/,
  );
  assert.match(
    source,
    /sessionRequest\("\/session", \{\}, "DELETE"\)[\s\S]*setNeedsSession\(true\)/,
  );
}

function sign_in_view_draws_no_shell() {
  const start = source.indexOf("  if (needsSession) {\n    return (");
  const end = source.indexOf("  return (\n    <DashboardShell", start);
  assert.ok(
    start >= 0 && end > start,
    "signed-out return precedes the shell return",
  );
  const signedOut = source.slice(start, end);
  assert.match(
    signedOut,
    /<header className="dashboard-sign-in-header">\s*<DashboardMark \/>\s*<h1>Developer dashboard<\/h1>/,
  );
  assert.match(
    signedOut,
    /<main className="dashboard-sign-in-main">\s*<SignInView/,
  );
  assert.equal((signedOut.match(/<h1[ >]/g) ?? []).length, 1);
  assert.equal((source.match(/<SignInView[\s>]/g) ?? []).length, 1);
  assert.doesNotMatch(
    signedOut,
    /<DashboardShell|<AppShell|<DashboardTabs|<nav|user=|principal=/,
  );
  const signedIn = source.slice(end, source.indexOf("function SignInView"));
  assert.match(
    signedIn,
    /<DashboardShell[\s\S]*notificationControl=\{signOutControl\}[\s\S]*principal=\{overview\?\.principal/,
  );
  assert.match(
    signedIn,
    /<DashboardShell[\s\S]*<DashboardTabs active=\{active\}/,
  );
  const shell = source.slice(
    source.indexOf("function DashboardShell"),
    source.indexOf("function DashboardIdentifier"),
  );
  assert.match(
    shell,
    /<AppShell[\s\S]*nav=\{\[[\s\S]*user=\{\{ name: principal/,
  );
  assert.match(source, /<svg[\s\S]*role="img"[\s\S]*aria-label="Paxeer X"/);
}

async function dashboard_loads_the_font_of_the_brand() {
  assert.match(layoutSource, /import localFont from "next\/font\/local"/);
  assert.match(layoutSource, /const manrope = localFont\(\{/);
  assert.match(layoutSource, /variable: "--font-manrope"/);
  assert.match(layoutSource, /<html lang="en" className=\{manrope\.variable\}/);
  for (const [name, weight] of [
    ["medium", "500"],
    ["semibold", "600"],
    ["bold", "700"],
  ]) {
    assert.match(
      layoutSource,
      new RegExp(
        `path: "\\./fonts/manrope-${name}\\.otf",\\s*weight: "${weight}"`,
      ),
    );
    const file = await readFile(
      new URL(`../app/fonts/manrope-${name}.otf`, import.meta.url),
    );
    assert.ok(file.byteLength > 0, `${name} is available locally`);
    const brand = await readFile(
      new URL(
        `../../../../../../apps/launchpad/web/public/fonts/manrope-${name}.otf`,
        import.meta.url,
      ),
    );
    assert.deepEqual(file, brand, `${name} retains the brand font bytes`);
  }
}

function page_hands_only_the_presence_of_the_session_to_the_client() {
  assert.match(pageSource, /import \{ headers \} from "next\/headers"/);
  assert.match(
    pageSource,
    /import \{ sessionCookiePresent \} from "\.\/session-server"/,
  );
  assert.match(pageSource, /async function DashboardPage\(\)/);
  assert.match(
    pageSource,
    /const sessionPresent = sessionCookiePresent\(\(await headers\(\)\)\.get\("cookie"\)\)/,
  );
  assert.match(
    pageSource,
    /<DashboardClient\s+sessionPresent=\{sessionPresent\}/,
  );
  for (const text of [pageSource, source]) {
    assert.doesNotMatch(text, /__Host-layerx-session/);
    assert.doesNotMatch(text, /(?:cookie|sessionToken|cookieHeader)=\{/);
  }
  assert.match(source, /sessionPresent: boolean/);
}

signed_out_visitor_makes_no_dashboard_read();
console.log("signed_out_visitor_makes_no_dashboard_read passed");
sign_in_view_draws_no_shell();
console.log("sign_in_view_draws_no_shell passed");
await dashboard_loads_the_font_of_the_brand();
console.log("dashboard_loads_the_font_of_the_brand passed");
page_hands_only_the_presence_of_the_session_to_the_client();
console.log("page_hands_only_the_presence_of_the_session_to_the_client passed");
