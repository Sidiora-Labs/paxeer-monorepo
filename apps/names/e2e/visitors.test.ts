import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server.js';
import { proxy } from '../src/proxy.ts';
import { nameForHost, serve, type ServeDependencies } from '../src/lib/serve.ts';

const domain = 'localhost:8080';
const host = `shxsite.pax.${domain}`;
const url = `http://${host}/`;
const deps: ServeDependencies = {
  bucketBaseUrl: 'http://127.0.0.1',
  fetch: async () => assert.fail('unexpected bucket request'),
  resolve: async () => null,
};

test('nested and malformed hosts explain the restriction without loading the form', async (t) => {
  t.mock.property(process, 'env', { ...process.env, NAMES_SHELL_DOMAIN: domain });
  for (const [label, reason] of [
    ['sub.shxsite', /second-level/],
    ['a', /3.*63/],
    ['-shx', /hyphen/],
    ['x'.repeat(64), /3.*63/],
    ['xn--jxalpdlp', /browsers display them as different letters/],
  ] as const) {
    const host = `${label}.pax.${domain}`;
    assert.equal(nameForHost(host, domain), null);
    const response = await proxy(new NextRequest(url, { headers: { host, accept: 'text/html' } }));
    assert.equal(response.status, 400);
    assert.match(await response.text(), reason);
  }
  assert.equal(nameForHost('SHXSITE.PAX.LOCALHOST:8080', domain), 'shxsite.pax');
});

test('IDN addresses get a final explanation and a distinct error code', async (t) => {
  t.mock.property(process, 'env', { ...process.env, NAMES_SHELL_DOMAIN: domain });
  const host = `xn--jxalpdlp.pax.${domain}`;
  const request = (accept: string) => proxy(new NextRequest(url, { headers: { host, accept } }));
  const json = await request('application/json');
  assert.equal(json.status, 400);
  assert.deepEqual(await json.json(), { code: 'idn_name' });
  const page = await request('text/html');
  assert.equal(page.status, 400);
  const html = await page.text();
  assert.ok(html.includes('This server does not show names that begin with xn--, because browsers display them as different letters.'));
  assert.match(html, /Check another name/);
  assert.doesNotMatch(html, /Try again/);
});

test('the shell itself cannot be framed', async () => {
  const response = await proxy(new NextRequest(`http://${domain}/`, { headers: { host: domain } }));
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
});

test('published scripts cannot install a persistent service worker', async () => {
  const request = new Request(url + 'worker.js', { headers: { 'Service-Worker': 'script' } });
  assert.equal((await serve(request, deps)).status, 403);
});

test('ambiguous and oversized paths stop before proof lookup', async () => {
  for (const [path, status] of [['a%2fb', 400], ['x'.repeat(8000), 414]] as const) {
    const response = await serve(new Request(url + path), {
      ...deps,
      resolve: async () => assert.fail('unexpected proof request'),
    });
    assert.equal(response.status, status);
  }
});

test('visitors get different sentences for missing, unpublished and ended names', async () => {
  for (const [reason, status, message] of [
    ['never_made', 404, /registered/],
    ['no_digest', 404, /published/],
    ['ended', 410, /grace/],
    ['resolver_elsewhere', 404, /resolver/],
  ] as const) {
    const response = await serve(new Request(url, { headers: { accept: 'text/html' } }), {
      ...deps,
      now: () => 100n,
      resolve: async () => ({
        status: 'unresolved', reason, height: 1n, provenTime: 100n,
        expiry: 90n, endTime: 99n, owner: '0x0', resolver: '0x0',
      }),
    });
    assert.equal(response.status, status);
    assert.match(response.headers.get('content-type')!, /^text\/html/);
    assert.match(await response.text(), message);
  }
});

test('a slow proof gives visitors a bounded HTML retry page and keeps JSON for programs', async (t) => {
  const timeout = t.mock.method(AbortSignal, 'timeout', () =>
    AbortSignal.abort(new DOMException('Timeout', 'TimeoutError'))
  );
  const stalled = {
    ...deps,
    resolve: async (_: string, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      return null;
    },
  };
  const html = await serve(new Request(url, { headers: { accept: 'text/html,*/*' } }), stalled);
  assert.equal(html.status, 503);
  assert.ok(timeout.mock.calls[0]!.arguments[0] <= 15000);
  assert.match(await html.text(), /Try again/);
  const json = await serve(new Request(url, { headers: { accept: 'application/json' } }), stalled);
  assert.equal(json.status, 404);
  assert.deepEqual(await json.json(), { code: 'name_has_no_site' });
});

test('an expired proof cannot release bytes after a slow bucket read', async () => {
  let now = 80n;
  const { canonicalManifest, manifestDigest } = await import('@sidioralabs/paxeer-names');
  const { createHash } = await import('node:crypto');
  const sha256 = createHash('sha256').update('ok').digest('hex');
  const manifest = {
    version: 1 as const, name: 'shxsite.pax',
    entries: { '/index.html': { sha256, type: 'text/plain', size: 2 } },
  };
  const response = await serve(new Request(url), {
    ...deps,
    now: () => now,
    resolve: async () => ({
      digest: manifestDigest(manifest), height: 1n, provenTime: 80n, endTime: 90n, verified: true,
    }),
    fetch: async (input) => {
      if (String(input).includes('manifests')) return new Response(canonicalManifest(manifest));
      now = 91n;
      return new Response('ok');
    },
  });
  assert.equal(response.status, 410);
});

test('final refusals identify the escaped name and lead back to the configured checker', async (t) => {
  t.mock.property(process, 'env', { ...process.env, NAMES_SHELL_DOMAIN: domain });
  const response = await proxy(new NextRequest(url, {
    headers: { host: `<wrong>.pax.${domain}`, accept: 'text/html' },
  }));
  const html = await response.text();
  assert.match(html, /&lt;wrong&gt;\.pax/);
  assert.doesNotMatch(html, /<wrong>|Try again/);
  assert.ok(html.includes(`href="//${domain}/">Check another name</a>`));
  const missing = await serve(new Request(url, { headers: { accept: 'text/html' } }), deps);
  const message = await missing.text();
  assert.match(message, /shxsite\.pax/);
  assert.match(message, /Check another name/);
});

test('one final DNS dot preserves the name and the configured port', () => {
  assert.equal(nameForHost('KXTSITE.PAX.LOCALHOST.:8080', domain), 'kxtsite.pax');
  assert.equal(nameForHost('kxtsite.pax.localhost.', 'localhost'), 'kxtsite.pax');
  assert.equal(nameForHost('kxtsite.pax.localhost:8080', 'localhost.:8080'), 'kxtsite.pax');
  assert.equal(nameForHost('kxtsite.pax.localhost.:8081', domain), null);
  assert.equal(nameForHost('kxtsite.pax.localhost..:8080', domain), null);
  assert.equal(nameForHost('kxtsite.pax.localhost:8080.', domain), null);
});

test('a full proof map gives visitors a retryable 503', async () => {
  const { ProofCapacityError } = await import('../src/lib/proofs.ts');
  const response = await serve(new Request(url, { headers: { accept: 'text/html' } }), {
    ...deps,
    resolve: async () => { throw new ProofCapacityError(); },
  });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /busy.*Try again/s);
});
