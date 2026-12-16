import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./check-live.mjs', import.meta.url));
const paths = ['/wallet/', '/wallet/app.webmanifest', '/.well-known/assetlinks.json',
  '/wallet/sw.js', '/wallet/api/health/live'];
const labels = ['Wallet page', 'Web manifest', 'Android App Links', 'Service worker', 'Live health'];
const json = (value) => ({ type: 'application/json; charset=utf-8', body: JSON.stringify(value) });
const html = { type: 'text/html; charset=utf-8', body: '<!doctype html><html><body>Wallet</body></html>' };
const manifest = { id: '/wallet/', scope: '/wallet/', start_url: './?source=android' };
const association = {
  relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: 'com.paxeer.wallet',
    sha256_cert_fingerprints: ['REPLACE_WITH_RELEASE_CERTIFICATE_SHA256'] },
};

function run(base, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, base], { stdio: ['ignore', 'pipe', 'pipe'], timeout });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function serve(t, overrides = {}) {
  const routes = {
    '/wallet/': { ...html, body: '<!doctype html><html><head>'
      + '<!-- <link rel="manifest" href="/wrong.webmanifest"> -->'
      + '<link type="application/manifest+json" HREF="./app.webmanifest" REL="alternate MANIFEST">'
      + '</head><body>Wallet</body></html>' },
    '/wallet/app.webmanifest': { ...json(manifest), type: 'application/manifest+json' },
    '/.well-known/assetlinks.json': json([association]),
    '/wallet/sw.js': { type: 'text/javascript; charset=utf-8', body: 'self.addEventListener("fetch", () => {});' },
    '/wallet/api/health/live': json({ status: 'ok' }),
    ...overrides,
  };
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, path: request.url });
    const route = routes[request.url] ?? { status: 404, type: 'text/plain', body: 'Not found' };
    response.writeHead(route.status ?? 200, { 'content-type': route.type });
    response.end(route.body);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { base: `http://127.0.0.1:${server.address().port}`, requests };
}

test('the served wallet contract passes through the command line', async (t) => {
  const { base, requests } = await serve(t);
  const result = await run(base);
  assert.equal(result.signal, null);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, labels.map((label) => `PASS ${label}\n`).join(''));
  assert.deepEqual(requests, paths.map((path) => ({ method: 'GET', path })));
});

test('a service worker with many leading comments completes', async (t) => {
  const { base } = await serve(t, {
    '/wallet/sw.js': { type: 'application/javascript',
      body: '<!-- cached -->\n'.repeat(64) + 'self.addEventListener("fetch", () => {});' },
  });
  const result = await run(base, 5_000);
  assert.equal(result.signal, null);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, labels.map((label) => `PASS ${label}\n`).join(''));
});

const failures = [
  { name: 'wallet page is missing', index: 0,
    response: { ...html, status: 404 }, message: 'expected HTTP 200' },
  { name: 'wallet page is not HTML', index: 0,
    response: json({ status: 'ok' }), message: 'expected text/html' },
  { name: 'manifest id changes', index: 1,
    response: json({ ...manifest, id: '/' }), message: 'manifest id must be /wallet/' },
  { name: 'manifest scope is the origin root', index: 1,
    response: json({ ...manifest, scope: '/' }), message: 'manifest scope must be /wallet/' },
  { name: 'manifest start URL escapes the wallet', index: 1,
    response: json({ ...manifest, start_url: '/' }), message: 'manifest start_url must stay under /wallet/' },
  { name: 'manifest start URL uses another origin', index: 1,
    response: json({ ...manifest, start_url: 'https://example.com/wallet/' }),
    message: 'manifest start_url must stay under /wallet/' },
  { name: 'manifest response is HTML', index: 1,
    response: html, message: 'expected a JSON Content-Type' },
  { name: 'assetlinks response is HTML', index: 2,
    response: html, message: 'expected a JSON Content-Type' },
  { name: 'assetlinks body is HTML despite a JSON Content-Type', index: 2,
    response: { ...html, type: 'application/json' }, message: 'expected a valid JSON body' },
  { name: 'assetlinks names another package', index: 2,
    response: json([{ ...association, target: { ...association.target, package_name: 'com.example.wallet' } }]),
    message: 'assetlinks must associate com.paxeer.wallet with handle_all_urls' },
  { name: 'assetlinks lacks handle_all_urls', index: 2,
    response: json([{ ...association, relation: [] }]),
    message: 'assetlinks must associate com.paxeer.wallet with handle_all_urls' },
  { name: 'service worker response is HTML', index: 3,
    response: html, message: 'expected a JavaScript Content-Type' },
  { name: 'service worker body is HTML despite a JavaScript Content-Type', index: 3,
    response: { ...html, type: 'application/javascript' }, message: 'service worker must not be HTML' },
  { name: 'service worker HTML starts with comments', index: 3,
    response: { type: 'application/javascript', body: '<!-- fallback -->\n<!-- cached -->\n' + html.body },
    message: 'service worker must not be HTML' },
  { name: 'health endpoint is missing', index: 4,
    response: { ...json({ error: 'not_found' }), status: 404 }, message: 'expected HTTP 200' },
  { name: 'health endpoint returns HTML', index: 4,
    response: html, message: 'expected a JSON Content-Type' },
];

for (const { name, index, response, message } of failures) {
  test(`stops at the first failure when ${name}`, async (t) => {
    const { base, requests } = await serve(t, { [paths[index]]: response });
    const result = await run(base);
    assert.equal(result.signal, null);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, labels.slice(0, index).map((label) => `PASS ${label}\n`).join(''));
    assert.ok(result.stderr.startsWith(`FAIL ${labels[index]}: `), result.stderr);
    assert.ok(result.stderr.includes(message), result.stderr);
    assert.equal(result.stderr.trim().split('\n').length, 1);
    assert.deepEqual(requests, paths.slice(0, index + 1).map((path) => ({ method: 'GET', path })));
  });
}

test('the manifest must be linked by the page', async (t) => {
  const { base, requests } = await serve(t, { '/wallet/': html });
  const result = await run(base);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, 'PASS Wallet page\n');
  assert.equal(result.stderr, 'FAIL Web manifest: page must link to a web manifest\n');
  assert.deepEqual(requests, [{ method: 'GET', path: '/wallet/' }]);
});
