import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { checkSources, repositoryRoot } from './check.mjs';
import { sourceRevision, verifyRelease } from './pack.mjs';

const exec = promisify(execFile);
const releaseFile = path.join(repositoryRoot, 'sdk/wallet-packages.release.json');
const archives = path.join(repositoryRoot, 'dist/wallet-packages');
const packages = [
  {
    name: '@sidioralabs/paxeer-wallet', version: '0.2.0',
    entries: {
      '.': ['PaxeerWallet', 'createGatewayProvider', 'createOwnerClient', 'OwnerClient', 'AgentClient'],
      './provider': ['createGatewayProvider', 'createOwnerClient', 'GatewayProviderError'],
      './receipt': ['decodeSequencerReceipt', 'authenticateSequencerReceipt', 'readSequencerReceipt'],
      './types': ['PaxeerWalletError', 'assertSendTxResponse'],
      './owner': ['OwnerClient'],
      './react': ['useSession', 'useWallet', 'usePaxeerWallet'],
      './agent-client': ['AgentClient'],
    },
  },
  {
    name: '@sidioralabs/paxeer-wallet-vault', version: '0.1.1',
    entries: {
      '.': ['openVault', 'sealExternalSlot', 'openExternalSlot'],
      './legacy': ['findLegacyWallet', 'openLegacyWallet'],
    },
  },
  {
    name: '@sidioralabs/paxeer-wallet-core', version: '0.1.0',
    entries: {
      // C6 assigns the core APIs to subpaths; it specifies no named root exports.
      '.': [],
      './approval': ['approvalFacts', 'callFacts', 'registerReviewed', 'takeReviewed'],
      './payment': ['parsePaymentUri', 'buildPaymentUri', 'validateSend', 'feePolicy'],
      './contacts': ['createContacts'],
      './swap': ['quoteRoutes', 'buildSwap', 'executeSwap'],
      './names': ['namesConfig', 'lookup', 'register', 'renew', 'transfer', 'setPrimary'],
      './connect': ['createConnectClient', 'toApprovalRequest'],
      './browser': ['createBrowserClient', 'readBrowserFrame', 'encodeBrowserInput'],
      './agents': ['createPolicyPlan', 'createRevokePlan', 'createAgentPlan', 'formatAgentActivity'],
    },
  },
];

// Executed in the consumer process: every API here comes from the installed tarballs.
async function exerciseInstalledApis(modules) {
  const { default: assert } = await import('node:assert/strict');
  const { IDBFactory } = await import('fake-indexeddb');
  const account = '0x1111111111111111111111111111111111111111';
  const recipient = '0x2222222222222222222222222222222222222222';
  const unavailable = () => { throw new Error('Unexpected network request'); };

  const { createGatewayProvider, createOwnerClient } = modules.get('@sidioralabs/paxeer-wallet/provider');
  const provider = createGatewayProvider({
    gatewayUrl: 'https://gateway.example', chainId: 125,
    getAccessToken: async () => null, confirm: async () => false, fetch: unavailable,
  });
  assert.equal(await provider.request({ method: 'eth_chainId' }), '0x7d');
  const owner = createOwnerClient({
    gatewayUrl: 'https://gateway.example', getAccessToken: async () => null, fetch: unavailable,
  });
  assert.ok(owner instanceof modules.get('@sidioralabs/paxeer-wallet/owner').OwnerClient);

  const { openVault } = modules.get('@sidioralabs/paxeer-wallet-vault');
  const vault = await openVault({
    indexedDB: new IDBFactory(), crypto: globalThis.crypto,
    clock: Date.now, hostname: 'wallet.example',
  });
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const proof = { kind: 'pin', pin: '739182' };
  const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  try {
    for (const method of [
      'create', 'restore', 'importKey', 'unlock', 'lock', 'prove', 'reveal', 'changePin',
      'addPasskey', 'removePasskey', 'accounts', 'derive', 'rename', 'remove', 'provider',
      'addExternalSecret', 'removeExternalSecret',
    ]) assert.equal(typeof vault[method], 'function', `vault.${method}`);
    await vault.restore(phrase, proof.pin);
    const [original] = await vault.accounts();
    assert.equal(original.address.toLowerCase(), '0x9858effd232b4033e47d90003d41ec34ecaeda94');
    await vault.addExternalSecret(proof, secret);
    await vault.lock();
    assert.equal((await vault.state()).locked, true);
    await assert.rejects(vault.unlock({ externalSecret: new Uint8Array(32) }));
    assert.equal((await vault.state()).locked, true);
    await vault.unlock({ externalSecret: secret });
    assert.equal((await vault.state()).locked, false);
    assert.equal((await vault.accounts())[0].address, original.address);
    assert.equal((await vault.reveal(original.secretId, proof)).value, phrase);
    await vault.removeExternalSecret(proof);
    await vault.lock();
    await assert.rejects(vault.unlock({ externalSecret: secret }));
    await vault.unlock({ pin: proof.pin });
    assert.equal((await vault.state()).locked, false);
  } finally {
    secret.fill(0);
    await vault.lock();
    await vault.close();
  }

  const approval = modules.get('@sidioralabs/paxeer-wallet-core/approval');
  const reviewed = {
    kind: 'transaction', account,
    transaction: { to: recipient, value: 1n, data: '0x', chainId: 125 },
  };
  const release = approval.registerReviewed(reviewed);
  try {
    assert.equal(approval.takeReviewed({ ...reviewed, transaction: { ...reviewed.transaction, value: 2n } }), false);
    assert.equal(approval.takeReviewed(reviewed), true);
    assert.equal(approval.takeReviewed(reviewed), false);
  } finally {
    release();
  }

  const connect = modules.get('@sidioralabs/paxeer-wallet-core/connect');
  const request = {
    id: 'request-1', topic: 'session-1', method: 'eth_sendTransaction',
    params: [{ from: account, to: recipient, value: '0x1', data: '0x' }],
    origin: 'https://dapp.example', origin_status: 'unverified', risk: [],
    simulation: { ok: true, gas: '21000' }, chain_id: 125,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
  };
  const converted = connect.toApprovalRequest(request);
  assert.equal(converted.origin, request.origin);
  assert.equal(converted.origin_status, request.origin_status);
  assert.deepEqual(converted.risk, request.risk);
  assert.deepEqual(converted.simulation, request.simulation);
  assert.equal(approval.approvalFacts(converted).account, account);
  assert.equal(approval.approvalFacts(converted).value, 1n);
  assert.throws(() => connect.toApprovalRequest({ ...request, method: 'eth_sign' }), { code: 4200 });
  assert.throws(() => connect.toApprovalRequest({ ...request, risk: ['blocklisted'] }), { code: 4001 });

  const payment = modules.get('@sidioralabs/paxeer-wallet-core/payment');
  for (const input of [
    { address: recipient, chainId: 125, value: '1' },
    { address: recipient, chainId: 125, tokenAddress: account, functionName: 'transfer', uint256: '7' },
  ]) assert.deepEqual(payment.parsePaymentUri(payment.buildPaymentUri(input)), input);
  assert.deepEqual(payment.validateSend({ address: recipient, amount: '1.5', decimals: 6, balanceRaw: '2000000' }),
    { address: recipient, amountRaw: 1500000n });

  const records = new Map();
  const contacts = modules.get('@sidioralabs/paxeer-wallet-core/contacts').createContacts({
    get: (key) => records.get(key), set: (key, value) => records.set(key, value),
  });
  const contact = contacts.addContact('Savings', recipient);
  assert.deepEqual(contacts.getContactByAddress(recipient), contact);
  contacts.deleteContact(contact.id);
  assert.deepEqual(contacts.loadContacts(), []);

  const names = modules.get('@sidioralabs/paxeer-wallet-core/names');
  assert.equal(names.namesConfig({}).enabled, false);
  const config = names.namesConfig({ controller: account, publicResolver: recipient, reverseRegistrar: account });
  assert.equal(config.enabled, true);
  assert.equal(config.contracts.publicResolver, recipient);

  const browser = modules.get('@sidioralabs/paxeer-wallet-core/browser');
  const input = { type: 'nav', action: 'go', url: 'https://dapp.example' };
  assert.deepEqual(JSON.parse(browser.encodeBrowserInput(input)), input);
  assert.throws(() => browser.encodeBrowserInput({ ...input, url: 'file:///wallet' }), /HTTPS/);

  const { agentPlans } = modules.get('@sidioralabs/paxeer-wallet-core/agents');
  for (const method of ['policy', 'presets', 'validatePolicyEdit', 'revoke', 'resumeRevoke', 'create', 'activity', 'formatActivity']) {
    assert.equal(typeof agentPlans?.[method], 'function', `agentPlans.${method}`);
  }
  const edits = agentPlans.presets({ vault: account, tokens: [recipient], dailyPax: 1, approvalUnits: 100 });
  assert.ok(edits.length > 0);
  for (const edit of edits) agentPlans.validatePolicyEdit(edit);
  assert.throws(() => agentPlans.validatePolicyEdit({ kind: 'policy', patch: { max_daily_value_wei: '-1' } }));
}

function isWithin(parent, file) {
  const relative = path.relative(parent, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function temporary(t, parent, prefix) {
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function readRelease() {
  return JSON.parse(await readFile(releaseFile, 'utf8'));
}

async function sha512(file) {
  return `sha512-${createHash('sha512').update(await readFile(file)).digest('base64')}`;
}

test('the release records exactly the C6 packages, source revision and archive integrities', async () => {
  const release = await readRelease();
  assert.deepEqual(Object.keys(release).sort(), ['packages', 'source_revision']);
  assert.deepEqual(release.packages.map(({ name, version }) => ({ name, version })),
    packages.map(({ name, version }) => ({ name, version })));
  assert.match(release.source_revision, /^sha256:[a-f0-9]{64}$/);
  assert.equal(release.source_revision, await sourceRevision(repositoryRoot));
  for (const entry of release.packages) {
    assert.deepEqual(Object.keys(entry).sort(), ['file', 'integrity', 'name', 'version']);
    assert.equal(entry.file, `${entry.name.slice(1).replace('/', '-')}-${entry.version}.tgz`);
    assert.equal(entry.integrity, await sha512(path.join(archives, entry.file)));
  }
});

test('--check rebuilds clean sources and preserves the release and archives', { timeout: 600_000 }, async () => {
  const original = await readFile(releaseFile, 'utf8');
  const release = JSON.parse(original);
  const { stdout } = await exec(process.execPath, ['scripts/wallet-packages/pack.mjs', '--check'], {
    cwd: repositoryRoot, timeout: 570_000, maxBuffer: 8 * 1024 * 1024,
  });
  assert.match(stdout, /Wallet package release integrity verified/);
  assert.equal(await readFile(releaseFile, 'utf8'), original);
  for (const entry of release.packages) {
    assert.equal(await sha512(path.join(archives, entry.file)), entry.integrity);
  }
});

test('release verification rejects changed metadata and damaged archive bytes', async (t) => {
  const release = await readRelease();
  const changed = structuredClone(release);
  changed.packages[0].version = '0.0.0';
  await assert.rejects(verifyRelease(release, changed, archives), /not reproducible/);
  const directory = await temporary(t, path.join(repositoryRoot, 'dist'), '.wallet-release-test-');
  const [entry] = release.packages;
  const damaged = Buffer.from(await readFile(path.join(archives, entry.file)));
  damaged[damaged.length - 1] ^= 1;
  await writeFile(path.join(directory, entry.file), damaged);
  await assert.rejects(verifyRelease(release, release, directory), /archive integrity mismatch/);
});

test('the package checker refuses forbidden imports', async (t) => {
  const directory = await temporary(t, path.join(repositoryRoot, 'dist'), '.wallet-import-test-');
  for (const specifier of ['react', 'next/navigation', '../../apps/wallet/src/wallet']) {
    await writeFile(path.join(directory, 'index.ts'), `export * from '${specifier}';\n`);
    await assert.rejects(checkSources(directory), /forbidden import:/);
  }
});

test('all three tarballs install together outside the repository and expose working C6 APIs', { timeout: 240_000 }, async (t) => {
  const directory = await temporary(t, tmpdir(), 'paxeer-wallet-release-');
  const repository = await realpath(repositoryRoot);
  assert.equal(isWithin(repository, await realpath(directory)), false);
  assert.deepEqual(await readdir(directory), []);
  const release = await readRelease();
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  // React serves ./react; IndexedDB is injected only into the vault behavior test.
  await exec('npm', [
    'install', '--ignore-scripts', '--no-audit', '--no-fund', '--workspaces=false',
    ...release.packages.map(({ file }) => path.join(archives, file)), 'react@19.3.1', 'fake-indexeddb@6.2.4',
  ], { cwd: directory, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });

  for (const expected of packages) {
    const installed = path.join(directory, 'node_modules', expected.name);
    assert.equal(isWithin(repository, await realpath(installed)), false);
    const manifest = JSON.parse(await readFile(path.join(installed, 'package.json'), 'utf8'));
    assert.equal(manifest.name, expected.name);
    assert.equal(manifest.version, expected.version);
    assert.notEqual(manifest.private, true);
    assert.doesNotMatch(JSON.stringify(manifest), /(?:link|file|workspace):/);
    assert.deepEqual(Object.keys(manifest.exports).sort(), Object.keys(expected.entries).sort());
    for (const entry of Object.keys(expected.entries)) {
      const conditions = manifest.exports[entry];
      assert.match(conditions.import, /^\.\/dist\/.+\.js$/);
      assert.match(conditions.types, /^\.\/dist\/.+\.d\.ts$/);
      for (const target of new Set(Object.values(conditions))) {
        assert.match(target, /^\.\/dist\//);
        assert.equal(isWithin(installed, path.resolve(installed, target)), true);
        assert.equal((await stat(path.join(installed, target))).isFile(), true);
      }
    }
  }

  const surface = packages.flatMap(({ name, entries }) => Object.entries(entries).map(([entry, functions]) =>
    ({ specifier: name + (entry === '.' ? '' : entry.slice(1)), functions })));
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { fileURLToPath } from 'node:url';
    import path from 'node:path';
    const imported = [];
    const modules = new Map();
    for (const { specifier, functions } of ${JSON.stringify(surface)}) {
      const resolved = fileURLToPath(import.meta.resolve(specifier));
      const name = specifier.split('/').slice(0, 2).join('/');
      const distribution = path.join(process.cwd(), 'node_modules', name, 'dist') + path.sep;
      assert.ok(resolved.startsWith(distribution), specifier + ' must resolve to installed dist');
      const entry = await import(specifier);
      assert.equal(entry[Symbol.toStringTag], 'Module', specifier);
      for (const name of functions) {
        assert.equal(typeof entry[name], 'function', specifier + ' must export ' + name);
      }
      modules.set(specifier, entry);
      imported.push(specifier);
    }
    await (${exerciseInstalledApis.toString()})(modules);
    process.stdout.write(JSON.stringify(imported));
  `], { cwd: directory, timeout: 30_000 });
  assert.deepEqual(JSON.parse(stdout), surface.map(({ specifier }) => specifier));
});
