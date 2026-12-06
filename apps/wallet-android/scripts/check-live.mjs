import assert from 'node:assert/strict';

const labels = ['Wallet page', 'Web manifest', 'Android App Links', 'Service worker', 'Live health'];
let currentCheck = labels[0];

function mediaType(response) {
  return (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
}

async function get(url) {
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200, `expected HTTP 200, received ${response.status}`);
  return response;
}

async function getJson(url, manifest = false) {
  const response = await get(url);
  const allowed = manifest ? ['application/json', 'application/manifest+json'] : ['application/json'];
  assert.ok(allowed.includes(mediaType(response)), 'expected a JSON Content-Type');
  try {
    return await response.json();
  } catch {
    throw new Error('expected a valid JSON body');
  }
}

function manifestHref(html) {
  const markup = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  for (const link of markup.matchAll(/<link\b[^>]*>/gi)) {
    const attributes = new Map();
    for (const attribute of link[0].slice(5, -1).matchAll(/([^\s=<>/'"]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      attributes.set(attribute[1].toLowerCase(), attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
    }
    if (attributes.get('rel')?.toLowerCase().split(/\s+/).includes('manifest')) {
      const href = attributes.get('href');
      assert.ok(href, 'manifest link must have an href');
      return href.replace(/&amp;/gi, '&');
    }
  }
  throw new Error('page must link to a web manifest');
}

async function check(label, operation) {
  currentCheck = label;
  await operation();
  console.log(`PASS ${label}`);
}

async function main() {
  assert.ok(process.argv.length <= 3, 'usage: check-live.mjs [base URL]');
  let base;
  try {
    base = new URL(process.argv[2] ?? 'https://paxportwallet.com');
  } catch {
    throw new Error('base URL must be an absolute HTTP or HTTPS URL');
  }
  assert.ok(['http:', 'https:'].includes(base.protocol) && !base.username && !base.password,
    'base URL must use HTTP or HTTPS without credentials');
  const pageUrl = new URL('/wallet/', base);
  let html;
  await check(labels[0], async () => {
    const response = await get(pageUrl);
    assert.equal(mediaType(response), 'text/html', 'expected text/html');
    html = await response.text();
  });
  await check(labels[1], async () => {
    const url = new URL(manifestHref(html), pageUrl);
    assert.equal(url.origin, base.origin, 'manifest must be served from the wallet origin');
    const manifest = await getJson(url, true);
    assert.equal(manifest?.id, '/wallet/', 'manifest id must be /wallet/');
    assert.equal(manifest?.scope, '/wallet/', 'manifest scope must be /wallet/');
    assert.equal(typeof manifest?.start_url, 'string', 'manifest start_url must be a string');
    assert.ok(manifest.start_url.length > 0, 'manifest start_url must not be empty');
    const start = new URL(manifest.start_url, url);
    assert.ok(start.origin === base.origin && start.pathname.startsWith('/wallet/'),
      'manifest start_url must stay under /wallet/ on the wallet origin');
  });
  await check(labels[2], async () => {
    const associations = await getJson(new URL('/.well-known/assetlinks.json', base));
    assert.ok(Array.isArray(associations) && associations.some((entry) =>
      entry?.target?.namespace === 'android_app'
      && entry.target.package_name === 'com.paxeer.wallet'
      && Array.isArray(entry.relation)
      && entry.relation.includes('delegate_permission/common.handle_all_urls')),
    'assetlinks must associate com.paxeer.wallet with handle_all_urls');
  });
  await check(labels[3], async () => {
    const response = await get(new URL('/wallet/sw.js', base));
    assert.ok(['application/javascript', 'text/javascript', 'application/x-javascript',
      'application/ecmascript', 'text/ecmascript'].includes(mediaType(response)),
    'expected a JavaScript Content-Type');
    let script = (await response.text()).trimStart();
    while (script.startsWith('<!--')) {
      const commentEnd = script.indexOf('-->', 4);
      if (commentEnd === -1) break;
      script = script.slice(commentEnd + 3).trimStart();
    }
    assert.ok(!/^(?:<!doctype\s+html\b|<html\b|<head\b|<body\b)/i.test(script),
      'service worker must not be HTML');
  });
  await check(labels[4], async () => {
    await getJson(new URL('/wallet/api/health/live', base));
  });
}

try {
  await main();
} catch (error) {
  // Report the check without printing response bodies or request credentials.
  const message = error instanceof assert.AssertionError ? error.message.split('\n')[0]
    : error instanceof SyntaxError ? 'invalid URL or JSON' : error.message;
  console.error(`FAIL ${currentCheck}: ${message}`);
  process.exitCode = 1;
}
