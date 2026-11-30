import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile, stat } from "node:fs/promises";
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
const colourPattern = String.raw`(?:#[0-9a-f]{3,8}\b|rgba?\([^)]*\))`;
function tokenPair(name) {
  const match = tokenSheet.match(
    new RegExp(
      `--${name}:\\s*light-dark\\(\\s*(${colourPattern}),\\s*(${colourPattern})\\s*\\)`,
      "i",
    ),
  );
  assert.ok(match, `token has light and dark values: ${name}`);
  return [match[1], match[2]];
}
function normaliseColour(value) {
  return value
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(
      /rgba?\(([^)]+)\)/g,
      (match, channels) =>
        `${match.slice(0, match.indexOf("("))}(${channels.split(",").map(Number).join(",")})`,
    );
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
async function dashboard_takes_its_colours_from_the_palette_of_the_explorer() {
  const palette = await readFile(
    new URL(
      "../../../../../../apps/explorer/toolkit/theme/foundations/palette.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const schemes = ["LIGHT", "DARK"].map((scheme) => {
    const block = palette.match(
      new RegExp(`const ${scheme}_ROLES = \\{([\\s\\S]*?)\\};`),
    );
    assert.ok(block, `explorer ${scheme} roles are present`);
    return new Map(
      [...block[1].matchAll(/(\w+):\s*'([^']+)'/g)].map((match) => [
        match[1],
        match[2],
      ]),
    );
  });
  const tokenRoles = [
    ["background", "canvas"],
    ["surface", "surface"],
    ["surface-sunken", "surface"],
    ["border", "hairline"],
    ["surface-hover", "raised"],
    ["surface-active", "accentSoft"],
    ["foreground", "textPrimary"],
    ["foreground-secondary", "textSecondary"],
    ["muted-foreground", "textSecondary"],
    ["faint-foreground", "textMuted"],
    ["disabled-foreground", "textMuted"],
    ["border-strong", "borderStrong"],
    ["primary", "accent"],
    ["accent", "accent"],
    ["primary-hover", "accent"],
    ["primary-active", "accent"],
    ["primary-foreground", "onAccent"],
    ["accent-foreground", "onAccent"],
    ["accent-soft", "accentSoft"],
    ["accent-soft-strong", "accentSoft"],
    ["destructive", "negative"],
    ["destructive-strong", "negative"],
    ["destructive-foreground", "onAccent"],
    ["destructive-soft", "negativeSoft"],
    ["warning", "warning"],
    ["warning-soft", "warningSoft"],
    ["info", "accent"],
    ["info-soft", "accentSoft"],
    ["surface-inverse", "textPrimary"],
    ["accent-strong", "accent"],
    ["success", "positive"],
    ["success-foreground", "onAccent"],
    ["success-soft", "positiveSoft"],
    ["warning-foreground", "onAccent"],
  ];
  for (const [token, role] of tokenRoles) {
    const values = tokenPair(token);
    for (const [index, scheme] of ["light", "dark"].entries()) {
      const value = schemes[index].get(role);
      assert.ok(value, `explorer role is present: ${role} ${scheme}`);
      assert.equal(
        normaliseColour(values[index]),
        normaliseColour(value),
        `${token} carries ${role} in ${scheme}`,
      );
    }
  }
  assert.match(
    globals,
    /--overlay:\s*color-mix\(in srgb, var\(--surface-inverse\) 72%, transparent\);/,
  );
  const allowed = new Set(
    schemes.flatMap((scheme) => [...scheme.values()].map(normaliseColour)),
  );
  const block = globals.match(/:root\s*\{([^}]*)\}/);
  assert.ok(block, "dashboard declares its tokens");
  const colourTokens = new Set(tokenRoles.map(([token]) => token));
  for (const [, name, value] of block[1].matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    if (colourTokens.has(name) || name === "overlay") continue;
    if (["font-family-sans", "font-family-mono", "font-mono"].includes(name))
      continue;
    assert.match(
      value.trim(),
      /^(?:none|[\d.]+(?:rem|px|ms)?|calc\([\d\s/.]+\))$/,
      `non-colour token contains only a measure or no shadow: ${name}`,
    );
  }
  for (const [literal] of block[1].matchAll(
    /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi,
  )) {
    assert.ok(
      allowed.has(normaliseColour(literal)),
      `token colour belongs to the explorer palette: ${literal}`,
    );
  }
}
await test(dashboard_takes_its_colours_from_the_palette_of_the_explorer);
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

function title_that_takes_the_focus_by_script_draws_no_ring() {
  const ring = globals.match(
    /:is\(\.dashboard-shell, \.dashboard-signed-out\)\s*:where\(button, input, \[tabindex\]\):focus-visible\s*\{[^}]*\}/,
  );
  const title = globals.match(
    /:is\(\.dashboard-shell, \.dashboard-signed-out\)\s*:is\(h1, h2, h3\)\[tabindex="-1"\]:focus-visible\s*\{\s*outline: none;\s*\}/,
  );
  assert.ok(ring, "dashboard controls have a visible-focus ring rule");
  assert.ok(title, "script-focused dashboard titles draw no outline");
  const ringEnd = ring.index + ring[0].length;
  assert.ok(title.index >= ringEnd, "the title rule follows the ring rule");
  assert.equal(
    globals.slice(ringEnd, title.index).trim(),
    "",
    "the title rule immediately follows the ring rule",
  );
  for (const ref of ["signInHeading", "receiptHeading"]) {
    assert.ok(
      source.includes(`${ref}.current?.focus()`),
      `${ref} receives focus by script`,
    );
    const heading = source.match(
      new RegExp(`<h[123]\\b([^>]*\\bref=\\{${ref}\\}[^>]*)>`),
    );
    assert.ok(heading, `${ref} belongs to a heading of the first three levels`);
    assert.match(
      heading[1],
      /\btabIndex=\{-1\}/,
      `${ref} stays outside the tab order`,
    );
  }
}

function controls_and_tabs_keep_the_focus_ring() {
  assert.match(
    globals,
    /:is\(\.dashboard-shell, \.dashboard-signed-out\)\s*:where\(button, input, \[tabindex\]\):focus-visible\s*\{\s*outline: var\(--focus-ring-width\) solid var\(--accent-strong\);\s*outline-offset: var\(--focus-ring-offset\);\s*\}/,
    "buttons, fields and tabindex elements keep their visible-focus ring",
  );
  assert.match(
    globals,
    /\.dashboard-panel:focus-visible\s*\{\s*outline-offset: calc\(-1 \* var\(--focus-ring-width\)\);\s*\}/,
    "the tab panel keeps its inset focus ring",
  );
  const title = globals.match(
    /(:is\(\.dashboard-shell, \.dashboard-signed-out\)[^{]*)\{\s*outline: none;\s*\}/,
  );
  assert.ok(title, "dashboard titles have an outline exception");
  assert.doesNotMatch(title[1], /button|input|\[role\b/);
  assert.deepEqual(
    Array.from(title[1].matchAll(/\[tabindex=([^\]]+)\]/g), (match) => match[1]),
    ['"-1"'],
    "the outline exception names only tabindex minus one",
  );
  assert.match(
    title[1],
    /:is\(h1, h2, h3\)\[tabindex="-1"\]:focus-visible\s*$/,
    "the outline exception is limited to headings",
  );
  assert.match(
    source,
    /role="tab"[^>]*tabIndex=\{active === tab.value \? 0 : -1\}/,
    "tabs keep their roving tab order",
  );
  assert.match(
    source,
    /role="tabpanel"[^>]*tabIndex=\{0\}/,
    "the tab panel stays in the tab order",
  );
}

async function dashboard_names_the_families_and_radii_of_the_explorer() {
  const foundation =
    "../../../../../../apps/explorer/toolkit/theme/foundations/";
  const typography = await readFile(
    new URL(`${foundation}typography.ts`, import.meta.url),
    "utf8",
  );
  const borders = await readFile(
    new URL(`${foundation}borders.ts`, import.meta.url),
    "utf8",
  );
  const document = await readFile(
    new URL(
      "../../../../../../apps/explorer/pages/_document.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const bodyFamily = typography.match(
    /export const BODY_TYPEFACE =[^;]*\?\? '([^']+)'/,
  );
  const monoFamily = typography.match(/export const MONO_TYPEFACE = '([^']+)'/);
  assert.ok(bodyFamily, "explorer declares a default body family");
  assert.ok(monoFamily, "explorer declares a mono family");
  const property = (name) => {
    const match = globals.match(new RegExp(`--${name}:([^;]+);`));
    assert.ok(match, `dashboard declares ${name}`);
    return match[1].trim().replace(/\s+/g, " ");
  };
  assert.equal(
    property("font-family-sans"),
    `${bodyFamily[1]}, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`,
  );
  assert.equal(property("font-family-mono"), monoFamily[1]);
  assert.equal(property("font-mono"), "var(--font-family-mono)");
  assert.match(
    globals,
    /:is\(code, kbd, pre, \.font-mono, \.tabular-nums\)[^{]*\{\s*font-family: var\(--font-family-mono\)/,
  );
  const radius = (role) => {
    const match = borders.match(
      new RegExp(`${role}: \\{ value: '([^']+)' \\}`),
    );
    assert.ok(match, `explorer declares the ${role} radius`);
    return match[1];
  };
  for (const name of ["sm", "md"])
    assert.equal(property(`lx-radius-${name}`), radius("control"));
  for (const name of ["lg", "xl", "sheet"])
    assert.equal(property(`lx-radius-${name}`), radius("card"));
  assert.equal(property("radius-pill"), radius("pill"));
  for (const name of ["sm", "card", "overlay"])
    assert.equal(property(`lx-shadow-${name}`), "none");
  assert.match(
    globals,
    /\.dashboard-badge\s*\{[^}]*border-radius: var\(--radius-pill\)/,
  );
  assert.match(
    globals,
    /button\[class\]\s*\{[^}]*border-radius: var\(--radius-md\)/,
  );
  assert.match(
    globals,
    /\.dashboard-card\s*\{[^}]*border-radius: var\(--radius-lg\)/,
  );
  assert.match(
    globals,
    /\.dashboard-dialog\s*\{[^}]*border-radius: var\(--radius-lg\)/,
  );
  assert.doesNotMatch(
    layoutSource,
    /next\/font\/local|localFont|manrope|\.\/fonts\//i,
  );
  assert.match(layoutSource, /<html lang="en">/);
  const fontFiles = async (directory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    return (
      await Promise.all(
        entries.map((entry) =>
          entry.isDirectory()
            ? fontFiles(new URL(`${entry.name}/`, directory))
            : [entry.name],
        ),
      )
    ).flat();
  };
  assert.deepEqual(
    await fontFiles(new URL("../app/fonts/", import.meta.url)),
    [],
  );
  const fallback = document.match(/@font-face\s*\{([^}]+)\}/);
  const layoutFallback = layoutSource.match(/@font-face\s*\{([^}]+)\}/);
  assert.ok(fallback, "explorer declares fallback font metrics");
  assert.ok(layoutFallback, "dashboard declares fallback font metrics");
  assert.equal(
    layoutFallback[1].replace(/\s+/g, " ").trim(),
    fallback[1].replace(/\s+/g, " ").trim(),
  );
  const stylesheet = document.match(/body\?\.url \?\? '([^']+)'/);
  assert.ok(stylesheet, "explorer declares a default font stylesheet");
  assert.ok(layoutSource.includes(`href="${stylesheet[1]}"`));
  assert.match(layoutSource, /href="https:[^"]+"\s+rel="stylesheet"/);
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
await test(title_that_takes_the_focus_by_script_draws_no_ring);
console.log("title_that_takes_the_focus_by_script_draws_no_ring passed");
await test(controls_and_tabs_keep_the_focus_ring);
console.log("controls_and_tabs_keep_the_focus_ring passed");
await test(dashboard_names_the_families_and_radii_of_the_explorer);
page_hands_only_the_presence_of_the_session_to_the_client();
console.log("page_hands_only_the_presence_of_the_session_to_the_client passed");
