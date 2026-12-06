import assert from 'node:assert/strict';
import { access, copyFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { checkServices, forbiddenImports, servicePaths } from './check.mjs';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function tree(t) {
  const cache = resolve(repository, 'services/wallet/connect/node_modules/.cache');
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(resolve(cache, 'service-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const service of servicePaths) {
    await mkdir(resolve(root, service, 'src'), { recursive: true });
    await writeFile(resolve(root, service, 'package.json'), JSON.stringify({
      dependencies: { fastify: '5.12.8' },
      devDependencies: { typescript: '5.9.3' },
    }));
    await writeFile(resolve(root, service, 'src/index.ts'), 'export const ready = false;\n');
  }
  return root;
}

test('accepts standalone service sources with exact dependencies', async (t) => {
  assert.deepEqual(await checkServices(await tree(t)), []);
});

test('refuses application imports in every service and in every module form', async (t) => {
  const root = await tree(t);
  const imports = [
    'import value from "../../../../apps/wallet/value";',
    'import "apps/wallet/setup";',
    'export { value } from "@/apps/wallet/value";',
    'export * from "/apps/wallet/value";',
    'const value = import(/* application */ "../../../apps/wallet/value");',
    'const value = require("apps/wallet/value");',
    'const value = require.resolve("apps/wallet/value");',
    'import value = require("apps/wallet/value");',
    'type Value = import("apps/wallet/value").Value;',
    'const value = import(`apps/wallet/value`);',
    'const value = import(`apps/wallet/${name}`);',
    'const value = import("apps/wallet/" + name);',
    'const value = import(prefix + "apps/wallet/value");',
    'const value = import(`${prefix}apps/wallet/value`);',
    'const value = import(("apps/wallet/value"));',
    'const value = import("ap" + "ps/wallet/value");',
    'const value = require(`ap${"ps"}/wallet/value`);',
    'const value = import(("ap" as const) + ("ps/wallet/value"));',
    'const value = require.resolve(`a${"p" + "ps"}/wallet/value`);',
    'const value = (require)(("apps/wallet/value"));',
    'const value = import(flag ? "./local.js" : ("apps/wallet/value"));',
    'import value from "@apps/wallet/value";',
    'import value from "a\\\\apps\\\\wallet";',
  ];
  for (const service of servicePaths) {
    for (const source of imports) {
      await writeFile(resolve(root, service, 'src/index.ts'), source);
      const errors = await checkServices(root);
      assert.equal(errors.length, 1, source);
      assert.match(errors[0], /application imports are forbidden/);
    }
    await writeFile(resolve(root, service, 'src/index.ts'), 'export {};');
  }
  assert.deepEqual(forbiddenImports('// import "apps/wallet";\nconst text = "apps/wallet";'), []);
  assert.deepEqual(forbiddenImports('import("ap" + name + "ps/wallet/value");'), []);
  assert.deepEqual(forbiddenImports('import(("./lib/" + "value.js"));'), []);
});

test('refuses application paths in nested conditionals, bracketed resolution and URL escapes', async (t) => {
  const root = await tree(t);
  const imports = [
    'import("../" + (flag ? "apps/wallet/value" : "lib/value"));',
    'import((flag ? "apps" : "lib") + "/wallet/value");',
    'import(`../${flag ? "apps" : "lib"}/wallet/value`);',
    'import(`a${flag ? (other ? "pps" : "lt") : "bc"}/wallet/value`);',
    'import((flag ? "ap" : "lib") + (other ? "ps/wallet/value" : "/value"));',
    'require["resolve"]("apps/wallet/value");',
    "require['resolve']('apps/wallet/value');",
    '(require)[`resolve`](flag ? "./local.js" : "apps/wallet/value");',
    'require["re" + "solve"](`../${flag ? "apps" : "lib"}/wallet/value`);',
    'import("file:///project/%61pps/wallet/value.js");',
    'import("file:///project/apps%2Fwallet/value.js");',
    'import("file:///project/%61%70%70%73%2fwallet/value.js");',
    'export * from "../%61pps/wallet/value.js";',
    'require["resolve"]("../apps%5Cwallet/value.js");',
    'import(`../%61${flag ? "pps" : "lt"}%2fwallet/value.js`);',
    'import("../apps%2fwallet/value%invalid.js");',
  ];
  for (const service of servicePaths) {
    for (const source of imports) {
      await writeFile(resolve(root, service, 'src/index.ts'), source);
      const errors = await checkServices(root);
      assert.equal(errors.length, 1, source);
      assert.match(errors[0], /application imports are forbidden/);
    }
    await writeFile(resolve(root, service, 'src/index.ts'), 'export {};');
  }
  for (const source of [
    'import(`../${flag ? "lib" : "shared"}/value`);',
    'import((flag ? "ap" : "lib") + name + "ps/value");',
    'require["resolve"]("../lib/value");',
    'resolver["resolve"]("apps/wallet/value");',
    'import("../my%61pps/value");',
    'import("../apps%2dshared/value");',
    '// import("../%61pps/wallet/value");\nconst path = "../%61pps/wallet/value";',
  ]) assert.deepEqual(forbiddenImports(source), [], source);
});

test('refuses application imports through constant paths in every service', async (t) => {
  const root = await tree(t);
  const imports = [
    'const path = "apps/wallet/value"; import(path);',
    'const path = "apps/wallet/value"; require(path);',
    'const path = "apps/wallet/value"; require.resolve(path);',
    'const path = "apps/wallet/value"; const method = "resolve"; require[method](path);',
    'const path = "apps/wallet/value", alias = path; import(alias);',
    'const prefix = "ap", suffix = "ps/wallet/value"; import(prefix + suffix);',
    'const prefix = "apps"; import(`../${prefix}/wallet/value`);',
    'const path = flag ? "./local.js" : "apps/wallet/value"; import(path);',
    'const prefix = flag ? "apps" : "lib"; const path = `../${prefix}/value`; import(path);',
    'const path = ("apps/wallet/value" as const) satisfies string; import((path!));',
    'const path = "file:///project/%61pps%2fwallet/value.js"; import(path);',
    'const part = "p"; import("a" + part + part + "s/wallet/value");',
  ];
  for (const service of servicePaths) {
    for (const source of imports) {
      await writeFile(resolve(root, service, 'src/index.ts'), source);
      assert.deepEqual(await checkServices(root), [
        `${service}/src/index.ts: application imports are forbidden`,
      ], source);
    }
    await writeFile(resolve(root, service, 'src/index.ts'), 'export {};');
  }
  for (const extension of ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']) {
    assert.deepEqual(forbiddenImports(imports[0], `source.${extension}`), ['apps/wallet/value']);
  }
});

test('resolves constant paths in the declaration scope and nested lexical scopes', () => {
  for (const source of [
    'const path = "./local.js"; { const path = "apps/wallet/value"; import(path); }',
    '{ const path = "./local.js"; } const path = "apps/wallet/value"; import(path);',
    'const path = "apps/wallet/value"; function load() { return import(path); }',
    'function load() { return import(path); } const path = "apps/wallet/value";',
    'const path = "./local.js"; function load() { const path = "apps/wallet/value"; return import(path); }',
    'const path = "apps/wallet/value"; const alias = path; { const path = "./local.js"; import(alias); }',
    'function load(path) { { const path = "apps/wallet/value"; return import(path); } }',
    'const path = "apps/wallet/value"; { const path = "./local.js"; } import(path);',
    'for (const path = "apps/wallet/value"; flag;) { import(path); }',
    'const path = "apps/wallet/value"; class Loader { load() { return import(path); } }',
  ]) assert.deepEqual(forbiddenImports(source), ['apps/wallet/value'], source);
});

test('does not resolve shadowed, unrelated or mutable bindings as outer constants', () => {
  for (const source of [
    'const path = "apps/wallet/value"; { const path = "./local.js"; import(path); }',
    'const path = "./local.js"; { const path = "apps/wallet/value"; } import(path);',
    '{ const path = "apps/wallet/value"; } import(path);',
    '{ const path = "apps/wallet/value"; } { const path = "./local.js"; import(path); }',
    'const path = "apps/wallet/value"; function load(path) { return import(path); }',
    'const path = "apps/wallet/value"; const load = (path) => import(path);',
    'const path = "apps/wallet/value"; function load({ path }) { return import(path); }',
    'const path = "apps/wallet/value"; try {} catch (path) { import(path); }',
    'const path = "apps/wallet/value"; { let path = "./local.js"; import(path); }',
    'const path = "apps/wallet/value"; function load() { import(path); var path; }',
    'const path = "apps/wallet/value"; function load() { function path() {} return import(path); }',
    'const path = "apps/wallet/value"; { class path {} import(path); }',
    'const path = "apps/wallet/value"; { const { path } = config; import(path); }',
    'const path = "apps/wallet/value"; for (const path of paths) { import(path); }',
    'const path = "./local.js"; const alias = path; { const path = "apps/wallet/value"; import(alias); }',
    'let path = "apps/wallet/value"; path = "./local.js"; import(path);',
    'var path = "apps/wallet/value"; path = "./local.js"; import(path);',
    'const path = "apps/wallet/value"; const text = path;',
    'const prefix = "ap"; import(prefix + unknown + "ps/wallet/value");',
    'const path = "./local.js"; import(path);',
  ]) assert.deepEqual(forbiddenImports(source), [], source);
});

test('stops constant cycles while retaining known forbidden paths and repeated aliases', () => {
  for (const source of [
    'const path = path; import(path);',
    'const path = alias, alias = path; import(path);',
    'const path = `./${alias}`, alias = path; import(path);',
    'const path = flag ? alias : "./local.js", alias = path; import(path);',
    'const path = "apps/wallet/value"; { const path = path; import(path); }',
  ]) assert.deepEqual(forbiddenImports(source), [], source);
  for (const source of [
    'const path = flag ? path : "apps/wallet/value"; import(path);',
    'const path = alias, alias = flag ? path : "apps/wallet/value"; import(path);',
    'const path = path + "apps/wallet/value"; import(path);',
    'const path = `apps/wallet/${path}`; import(path);',
    'const path = "apps/wallet/value"; import(flag ? path : path);',
  ]) assert.equal(forbiddenImports(source).length, 1, source);
  assert.deepEqual(forbiddenImports('const path = "apps/wallet/value"; import(path); require(path);'),
    ['apps/wallet/value', 'apps/wallet/value']);
});

test('resolves shared constant chains within a bounded time', () => {
  const checker = new URL('./check.mjs', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    import { forbiddenImports } from ${JSON.stringify(checker)};
    for (const path of ['./local.js', 'apps/wallet/value']) {
      const source = [
        'const p0 = ' + JSON.stringify(path) + ';',
        ...Array.from({ length: 28 }, (_, i) =>
          'const p' + (i + 1) + ' = flag ? p' + i + ' : p' + i + ';'),
        'import(p28);',
      ].join(' ');
      assert.deepEqual(forbiddenImports(source), path.startsWith('apps/') ? [path] : []);
    }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(forbiddenImports(
    'const a = flag ? b : "apps/a", b = flag ? a : "apps/b"; import(a); import(b);'),
  ['apps/b', 'apps/a', 'apps/a', 'apps/b']);
});

test('refuses ranges, tags, aliases and local dependencies in every dependency section', async (t) => {
  const root = await tree(t);
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const version of ['^1.2.3', '~1.2.3', '>=1.2.3', '*', 'latest', '1.2', 'file:../other',
      'workspace:1.2.3', 'npm:other@1.2.3', 'https://example.test/a.tgz', '1.2.3 || 2.0.0']) {
      await writeFile(resolve(root, servicePaths[0], 'package.json'), JSON.stringify({ [section]: { value: version } }));
      const errors = await checkServices(root);
      assert.equal(errors.length, 1, `${section}: ${version}`);
      assert.match(errors[0], /must use an exact version/);
    }
  }
});

test('refuses fixture key material without disclosing its value', async (t) => {
  const root = await tree(t);
  const fixtures = resolve(root, servicePaths[0], 'test/fixtures');
  await mkdir(fixtures, { recursive: true });
  const values = [
    '0x' + 'ab'.repeat(32),
    'cd'.repeat(32),
    ['-----BEGIN', 'EC PRIVATE KEY-----'].join(' '),
    JSON.stringify({ privateKey: 'example-private-value' }),
    JSON.stringify({ mnemonic: Array(12).fill('example').join(' ') }),
    JSON.stringify({ kty: 'EC', d: 'example-private-value' }),
    'mnemonic: ' + Array(12).fill('example').join(' '),
    'private_key: ' + Buffer.alloc(32, 1).toString('base64'),
    'secret-key: ' + Buffer.alloc(32, 2).toString('base64url'),
    'seed_phrase: |\n  ' + Array(12).fill('example').join(' '),
    'recovery-phrase: >-\n  ' + Array(12).fill('example').join(' '),
    'mnemonic:\n  - example\n  - example',
    'wallet.privateKey = "example-private-value";',
  ];
  for (const value of values) {
    await writeFile(resolve(fixtures, 'wallet.json'), value);
    const errors = await checkServices(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /fixture contains key material/);
    assert.ok(!errors[0].includes(value));
  }
  await writeFile(resolve(fixtures, 'wallet.json'), JSON.stringify({ address: '0x' + '12'.repeat(20) }));
  assert.deepEqual(await checkServices(root), []);
  await writeFile(resolve(fixtures, 'wallet.json'), JSON.stringify({ mnemonic: null, privateKey: '' }));
  assert.deepEqual(await checkServices(root), []);
});

test('exempts only complete null and undefined fixture values', async (t) => {
  const root = await tree(t);
  const fixture = resolve(root, servicePaths[0], 'src/wallet.fixture.txt');
  for (const empty of ['null', 'undefined']) {
    for (const suffix of ['-example', '.example', '/example', '+example', ':example',
      '(example)', ' example phrase', '\t example phrase']) {
      await writeFile(fixture, `mnemonic: ${empty}${suffix}`);
      const errors = await checkServices(root);
      assert.deepEqual(errors, [`${servicePaths[0]}/src/wallet.fixture.txt: fixture contains key material`]);
    }
    for (const source of [
      `mnemonic: ${empty}`,
      `mnemonic: ${empty}  `,
      `mnemonic: ${empty}\naddress: public`,
      `mnemonic: ${empty}\r\naddress: public`,
      `{"mnemonic": ${empty}, "address": "public"}`,
      `{"privateKey": ${empty}}`,
      `const mnemonic = ${empty};`,
    ]) {
      await writeFile(fixture, source);
      assert.deepEqual(await checkServices(root), [], source);
    }
  }
});

test('command returns a failure for each refusal and succeeds for valid sources', async (t) => {
  const root = await tree(t);
  const checker = resolve(repository, 'scripts/wallet-services/check.mjs');
  function run() {
    return spawnSync(process.execPath, [checker, root], { encoding: 'utf8' });
  }
  assert.equal(run().status, 0);
  const source = resolve(root, servicePaths[0], 'src/index.ts');
  await writeFile(source, 'import "apps/wallet/value";');
  assert.equal(run().status, 1);
  await writeFile(source, 'export {};');
  const fixture = resolve(root, servicePaths[0], 'src/keys.fixture.json');
  await writeFile(fixture, JSON.stringify({ secretKey: 'example-private-value' }));
  const result = run();
  assert.equal(result.status, 1);
  assert.ok(!result.stderr.includes('example-private-value'));
  await rm(fixture);
  await writeFile(resolve(root, servicePaths[0], 'package.json'), '{"dependencies":{"value":"^1.0.0"}}');
  assert.equal(run().status, 1);
});

test('database commands use PostgreSQL 16 over TCP and remove long-path clusters on success and failure', async (t) => {
  const root = await tree(t);
  const service = resolve(root, 'long-checkout-'.repeat(12), 'connect');
  await mkdir(resolve(service, 'scripts'), { recursive: true });
  const wrapper = resolve(service, 'scripts/with-postgres.sh');
  await copyFile(resolve(repository, 'services/wallet/connect/scripts/with-postgres.sh'), wrapper);
  const verify = `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { createRequire } from 'node:module';
    const require = createRequire(${JSON.stringify(resolve(repository, 'services/wallet/connect/package.json'))});
    const { Client } = require('pg');
    const client = new Client({ connectionString: process.env.CONNECT_DATABASE_URL });
    try {
      assert.equal(readFileSync(0, 'utf8'), 'database input');
      await client.connect();
      const { rows: [settings] } = await client.query(
        "SELECT current_setting('server_version_num') AS version, " +
        "current_setting('unix_socket_directories') AS sockets, " +
        "current_setting('data_directory') AS directory, host(inet_server_addr()) AS address");
      assert.equal(Math.floor(Number(settings.version) / 10000), 16);
      assert.equal(settings.sockets, '');
      assert.equal(settings.address, '127.0.0.1');
      await client.query('CREATE TABLE service_probe (value integer NOT NULL)');
      await client.query('INSERT INTO service_probe VALUES ($1)', [42]);
      const result = await client.query('SELECT value FROM service_probe');
      assert.deepEqual(result.rows, [{ value: 42 }]);
      process.stdout.write(JSON.stringify({ directory: settings.directory }));
    } catch {
      process.stderr.write('Database verification failed.');
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  `;
  // Where supported, reproduce a parent namespace containing only UID/GID 0.
  const singleIdentity = process.getuid?.() === 0 && spawnSync('unshare',
    ['--user', '--map-root-user', 'true'], { stdio: 'ignore' }).status === 0;
  for (const status of [0, 23]) {
    const args = ['sh', wrapper, process.execPath, '--input-type=module', '-e',
      verify + `\nif (!process.exitCode) process.exitCode = ${status};`];
    const options = { encoding: 'utf8', timeout: 60_000, input: 'database input' };
    const result = singleIdentity
      ? spawnSync('unshare', ['--user', '--map-root-user', ...args], options)
      : spawnSync(args[0], args.slice(1), options);
    assert.equal(result.error, undefined);
    assert.equal(result.status, status, result.stderr);
    const { directory } = JSON.parse(result.stdout);
    assert.ok(directory.startsWith(service + '/node_modules/.cache/'));
    assert.ok(Buffer.byteLength(directory) > 107);
    await assert.rejects(access(dirname(directory)), { code: 'ENOENT' });
  }
});
