import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { checkDeploy, dockerInstructions, environmentReads, parseToml, ROOT, SERVICES } from './check-deploy.mjs';

const broker = SERVICES[0];
const controller = SERVICES[1];
const session = SERVICES[2];
const image = service => `docker/${service.name}/Dockerfile`;

function fixture(t) {
  const cache = join(ROOT, 'node_modules/.cache');
  mkdirSync(cache, { recursive: true });
  const root = mkdtempSync(join(cache, 'wallet-deploy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = ['tools/containers/check.sh'];
  for (const service of SERVICES) {
    paths.push(service.record, image(service), `${image(service)}.dockerignore`);
    paths.push(...['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'src'].map(path => `${service.source}/${path}`));
  }
  for (const path of paths) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    cpSync(join(ROOT, path), join(root, path), { recursive: true });
  }
  return root;
}

function replace(root, path, before, after) {
  const original = readFileSync(join(root, path), 'utf8');
  assert.ok(original.includes(before), `Mutation target exists: ${path}`);
  writeFileSync(join(root, path), original.replace(before, after));
}

test('repository deployment definitions agree with the service readers and images', () => checkDeploy());

for (const service of SERVICES) {
  test(`${service.name}: refuses missing Dockerfile.dockerignore`, t => {
    const root = fixture(t);
    rmSync(join(root, `${image(service)}.dockerignore`));
    assert.throws(() => checkDeploy(root), /Missing file: .*Dockerfile\.dockerignore/);
  });
  test(`${service.name}: refuses a newly read undeclared setting`, t => {
    const root = fixture(t);
    writeFileSync(join(root, service.source, 'src/deployment-read.ts'), 'export const value = process.env.NEW_SETTING;\n');
    assert.throws(() => checkDeploy(root), /undeclared service setting: NEW_SETTING/);
  });
  test(`${service.name}: refuses missing source inputs`, t => {
    const root = fixture(t);
    rmSync(join(root, service.source, 'pnpm-lock.yaml'));
    assert.throws(() => checkDeploy(root), /missing COPY input: .*pnpm-lock.yaml/);
  });
  test(`${service.name}: refuses missing container registration`, t => {
    const root = fixture(t);
    replace(root, 'tools/containers/check.sh', `${service.name}|${image(service)}|${service.source}/Dockerfile|.`, '');
    assert.throws(() => checkDeploy(root), /missing repository-root container registration/);
  });
}

const mutations = [
  ['inline broker value', broker.record, 'env:WALLET_WALLET_CONNECT_CONNECT_INTERNAL_TOKEN', 'fixture-value', /inline or mismatched setting/],
  ['untyped input', broker.record, 'WALLET_WALLET_CONNECT_PORT = "operator"', 'WALLET_WALLET_CONNECT_PORT = "unknown"', /missing typed input/],
  ['unused input', broker.record, '[inputs.wallet-connect]', '[inputs.wallet-connect]\nUNUSED = "operator"', /unused input/],
  ['undeclared broker port', broker.record, 'PORT = "env:WALLET_WALLET_CONNECT_PORT"', 'WRONG = "env:WALLET_WALLET_CONNECT_WRONG"', /missing typed input/],
  ['wrong database reference', broker.record, '${{wallet-postgres.DATABASE_URL}}', '${{other.DATABASE_URL}}', /database dependency/],
  ['missing database dependency', broker.record, 'needs = ["wallet-postgres"]', 'needs = []', /database dependency/],
  ['wrong broker context', broker.record, 'root = "."', 'root = "services/wallet/connect"', /image or context mismatch/],
  ['broker replicas', broker.record, 'replicas = 1', 'replicas = 2', /invalid broker service/],
  ['unread setting', controller.record, '# runtime-env: PORT', '# runtime-env: PORT\n# runtime-env: UNUSED', /setting has no reader/],
  ['duplicate setting', controller.record, '# runtime-env: PORT', '# runtime-env: PORT\n# runtime-env: PORT', /duplicate environment/],
  ['integer helper setting', controller.record, '# runtime-env: BROWSER_MAX_SESSIONS\n', '', /undeclared service setting: BROWSER_MAX_SESSIONS/],
  ['undeclared platform app name', controller.record, '# platform-env: FLY_APP_NAME\n', '', /undeclared service setting: FLY_APP_NAME/],
  ['inline platform app name', controller.record, '[build]', '[env]\nFLY_APP_NAME = "chosen-app"\n\n[build]', /inline environment/],
  ['inline Fly value', controller.record, '[build]', '[env]\nCONNECT_INTERNAL_TOKEN = "fixture-value"\n\n[build]', /inline environment/],
  ['owner app selection', controller.record, 'kill_signal =', 'app = "chosen-app"\nkill_signal =', /app and region are owner settings/],
  ['owner region selection', controller.record, 'kill_signal =', 'primary_region = "iad"\nkill_signal =', /app and region are owner settings/],
  ['wrong Fly image', controller.record, image(controller), 'docker/absent/Dockerfile', /image path mismatch/],
  ['root-relative Fly image', controller.record, `../../../../${image(controller)}`, image(controller), /image path mismatch/],
  ['controller HTTP', controller.record, 'force_https = true', 'force_https = false', /HTTPS listener mismatch/],
  ['controller capacity', controller.record, 'min_machines_running = 0', 'min_machines_running = 1', /automatic capacity changes/],
  ['overlapping controllers', controller.record, 'strategy = "immediate"', 'strategy = "rolling"', /single active instance/],
  ['session public service', session.record, 'services = []', 'services = [{ internal_port = 3103, protocol = "tcp" }]', /session machines must be private/],
  ['session HTTP service', session.record, '[build]', '[http_service]\ninternal_port = 3103\n\n[build]', /session machines must be private/],
  ['session persistent profile', session.record, '[build]', '[[mounts]]\nsource = "profile"\ndestination = "/profile"\n\n[build]', /persistent mounts/],
  ['session restart', session.record, 'policy = "no"', 'policy = "always"', /session machines must not restart/],
  ['session credential', session.record, '# runtime-env: PORT', '# runtime-env: PORT\n# runtime-env: FLY_API_TOKEN', /session credentials/],
  ['undeclared session authentication', session.record, '# runtime-env: AGENT_TOKEN\n', '', /undeclared service setting: AGENT_TOKEN/],
  ['inline session authentication', session.record, '[build]', '[env]\nAGENT_TOKEN = "fixture-value"\n\n[build]', /inline environment/],
  ['unpinned image', image(broker), '@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152', '', /pin Node 24 by digest/],
  ['root runtime', image(broker), 'USER node', 'USER root', /runtime must be non-root/],
  ['inline image setting', image(broker), 'USER node', 'ENV CONNECT_INTERNAL_TOKEN=fixture-value\nUSER node', /inline environment/],
  ['inline build setting', image(broker), 'USER node', 'ARG CONNECT_INTERNAL_TOKEN=fixture-value\nUSER node', /inline build setting/],
  ['unfrozen install', image(broker), '--frozen-lockfile', '--no-frozen-lockfile', /frozen standalone install/],
  ['wrong package manager', image(broker), 'pnpm@10.34.9', 'pnpm@9.0.0', /package manager must match/],
  ['missing production build', image(broker), 'pnpm run build', 'true', /production build is required/],
  ['missing runtime migrations', image(broker), '/app/src/db/migrations ./src/db/migrations', '/app/dist ./other', /SQL migrations/],
  ['missing fonts', image(session), 'fonts-noto-cjk', '', /missing browser dependency: fonts-noto-cjk/],
  ['missing Chromium', image(session), '    chromium ca-certificates', '    ca-certificates', /missing browser dependency: chromium/],
  ['copy outside service', image(broker), 'COPY services/wallet/connect/src ./src', 'COPY . ./src', /COPY outside service inputs/],
  ['missing COPY declaration', image(broker), 'COPY services/wallet/connect/tsconfig.json ./', '', /missing build input: tsconfig.json/],
  ['context leak', `${image(broker)}.dockerignore`, '!services/wallet/connect/src/**', '!services/wallet/connect/src/**\n!**', /admits unrelated inputs/],
  ['context default allow', `${image(broker)}.dockerignore`, '*\n', '', /deny by default/],
  ['excluded source', `${image(broker)}.dockerignore`, '!services/wallet/connect/src/**\n', '', /omits build inputs/],
  ['secret file admission', `${image(broker)}.dockerignore`, '**/.env.*\n', '', /must exclude/],
];

for (const [name, path, before, after, error] of mutations) {
  test(`refuses ${name}`, t => {
    const root = fixture(t);
    replace(root, path, before, after);
    assert.throws(() => checkDeploy(root), error);
  });
}

test('checks bracket reads, helper reads and destructured reads', () => {
  assert.deepEqual([...environmentReads(`
    const { FIRST, SECOND: alias } = process.env;
    process.env.THIRD; env.FOURTH; process.env['FIFTH']; env["SIXTH"];
    integer('SEVENTH', 0); process.env.THIRD;
  `)].sort(), ['FIFTH', 'FIRST', 'FOURTH', 'SECOND', 'SEVENTH', 'SIXTH', 'THIRD']);
});

test('TOML parse errors do not disclose input values', () => {
  assert.throws(() => parseToml('secret = "fixture-value'), { message: 'Invalid deployment TOML or Python TOML parser unavailable.' });
});

test('Docker heredocs are data and must terminate', () => {
  assert.deepEqual(dockerInstructions("COPY <<'END' /app/main.js\nconsole.log('hello');\nEND\nUSER node\n"), [
    { op: 'COPY', args: "<<'END' /app/main.js" }, { op: 'USER', args: 'node' },
  ]);
  assert.throws(() => dockerInstructions('COPY <<END /file\n'), /Unterminated/);
});

async function forwarderModule() {
  const dockerfile = readFileSync(join(ROOT, image(session)), 'utf8');
  const source = /COPY <<'START' \/app\/start\.mjs\n([\s\S]*?)\nSTART/.exec(dockerfile)?.[1];
  assert.ok(source, 'Session image contains its startup module');
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

test('session startup requires machine authentication and preserves browser options', async () => {
  const { sessionOptions } = await forwarderModule();
  for (const token of [undefined, '', 'not-hex', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64)]) {
    assert.throws(() => sessionOptions({ AGENT_TOKEN: token }), { message: 'Session authentication is required.' });
  }
  const token = randomBytes(32).toString('hex');
  const options = sessionOptions({ AGENT_TOKEN: token });
  assert.ok(options.agentToken === token);
  assert.equal(options.executablePath, '/usr/bin/chromium');
  assert.equal(options.profileRoot, '/tmp/browser-profiles');
  assert.equal(sessionOptions({ AGENT_TOKEN: token, CHROMIUM_EXECUTABLE_PATH: '/test/chromium' }).executablePath, '/test/chromium');
});

test('session image restricts peers to private Fly IPv6 and loopback IPv6', async () => {
  const { isPrivatePeer } = await forwarderModule();
  for (const address of ['fdaa:0:1::1', 'FDAA:1234::2', '::1']) assert.equal(isPrivatePeer(address), true);
  for (const address of [undefined, '', '127.0.0.1', '::ffff:127.0.0.1', '192.168.1.1', 'fe80::1', '2001:4860::1', 'fdaa.example']) {
    assert.equal(isPrivatePeer(address), false);
  }
});

test('session image forwards binary streams to loopback and closes active connections', async t => {
  const { createPrivateForwarder } = await forwarderModule();
  const received = [];
  const backend = createServer(socket => {
    assert.equal(socket.remoteAddress, '127.0.0.1');
    socket.on('data', data => { received.push(data); socket.write(data); });
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  t.after(() => new Promise(resolve => backend.close(resolve)));
  const forwarder = createPrivateForwarder(backend.address().port);
  forwarder.server.listen({ port: 0, host: '::1', ipv6Only: true });
  await once(forwarder.server, 'listening');
  t.after(() => forwarder.close());
  const peer = connect({ port: forwarder.server.address().port, host: '::1' });
  t.after(() => peer.destroy());
  await once(peer, 'connect');
  const payload = Buffer.from([0, 1, 2, 255, 13, 10]);
  const echoed = once(peer, 'data');
  peer.write(payload);
  assert.deepEqual((await echoed)[0], payload);
  assert.deepEqual(Buffer.concat(received), payload);
  const closed = once(peer, 'close');
  await forwarder.close();
  await closed;
});
