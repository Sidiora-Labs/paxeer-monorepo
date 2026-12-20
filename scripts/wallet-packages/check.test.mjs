import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { checkExports, checkPackage, checkSources, packageNames, repositoryRoot } from './check.mjs';
import { integrity, main as pack, packPackage, sourceRevision, verifyRelease } from './pack.mjs';

async function fixture(t, files) {
  const parent = path.join(repositoryRoot, '.cache/wallet-package-tests');
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(path.join(parent, '.wallet-package-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [file, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
    await writeFile(path.join(directory, file), contents);
  }
  return directory;
}

for (const [name, source, expected] of [
  ['React import', "import { useState } from 'react';", /forbidden import: react/],
  ['React subpath', "export * from 'react/jsx-runtime';", /forbidden import: react/],
  ['Next import', "import Link from 'next/link';", /forbidden import: next/],
  ['application import', "import { value } from '../../apps/wallet/src/value';", /forbidden import: .*apps\//],
  ['application alias', "import type { Port } from '@/ports';", /forbidden import: @\//],
  ['dynamic import', "export const read = () => import('next/navigation');", /forbidden import: next/],
  ['require', "const react = require('react');", /forbidden import: react/],
  ['import assignment', "import react = require('react');", /forbidden import: react/],
  ['import type', "type Page = import('next').Page;", /forbidden import: next/],
  ['computed import', 'export const load = (name: string) => import(name);', /non-literal module imports/],
  ['window read', 'export const width = window.innerWidth;', /browser global read.*window/],
  ['document read', 'export const title = document.title;', /browser global read.*document/],
  ['navigator read', 'export const ua = navigator.userAgent;', /browser global read.*navigator/],
  ['storage read', "export const value = localStorage.getItem('wallet');", /browser global read.*localStorage/],
  ['global property', 'export const db = globalThis.indexedDB;', /browser global read.*indexedDB/],
  ['computed global property', "export const value = globalThis['sessionStorage'];", /browser global read.*sessionStorage/],
  ['global alias', 'const root = globalThis; export const db = root.indexedDB;', /browser global read.*indexedDB/],
  ['destructured global', 'const { localStorage: store } = globalThis; export { store };', /browser global read.*localStorage/],
  ['guarded read', "export const browser = typeof window !== 'undefined';", /browser global read.*window/],
  ['shorthand global', 'export const ports = { window };', /browser global read.*window/],
  ['immediate function', 'export const title = (() => document.title)();', /browser global read.*document/],
  ['immediate call', 'export const title = (() => document.title).call(null);', /browser global read.*document/],
  ['synchronous callback', 'export const titles = [1].map(() => document.title);', /browser global read.*document/],
  ['called helper', 'function read() { return navigator.language; } export const locale = read();', /browser global read.*navigator/],
  ['called arrow', 'const read = () => window.innerWidth; export const width = read();', /browser global read.*window/],
  ['class static field', 'export class Vault { static db = indexedDB; }', /browser global read.*indexedDB/],
  ['class static block', 'export class Vault { static { document.title; } }', /browser global read.*document/],
  ['class construction', 'class Vault { db = indexedDB; } export const vault = new Vault();', /browser global read.*indexedDB/],
  ['object getter', 'const port = { get title() { return document.title; } }; export const title = port.title;', /browser global read.*document/],
  ['object setter', "const port = { get title() { return document.title; }, set title(value) { document.title; } }; port.title = 'Wallet';", /browser global read.*document/],
  ['setter callback', 'const port = { set read(value) { value(); } }; port.read = () => document.title;', /browser global read.*document/],
  ['compound setter', 'const port = { get count() { return 0; }, set count(value) { document.title; } }; port.count += 1;', /browser global read.*document/],
  ['postfix setter', 'const port = { get count() { return 0; }, set count(value) { document.title; } }; port.count++;', /browser global read.*document/],
  ['prefix setter', 'const port = { get count() { return 0; }, set count(value) { document.title; } }; --port.count;', /browser global read.*document/],
  ['wrapped update setter', 'const port = { get count() { return 0; }, set count(value) { document.title; } }; (port.count as number)++;', /browser global read.*document/],
  ['computed getter', "const port = { get title() { return document.title; } }; export const title = port['title'];", /browser global read.*document/],
  ['destructured getter', 'const port = { get title() { return document.title; } }; export const { title } = port;', /browser global read.*document/],
  ['class getter', 'class Port { get title() { return document.title; } } export const title = new Port().title;', /browser global read.*document/],
  ['static getter', 'class Port { static get title() { return document.title; } } export const title = Port.title;', /browser global read.*document/],
  ['Promise executor', 'export const ready = new Promise((resolve) => resolve(document.title));', /browser global read.*document/],
  ['named Promise executor', 'function start(resolve) { resolve(navigator.language); } export const ready = new Promise(start);', /browser global read.*navigator/],
  ['aliased Promise constructor', 'const Task = Promise; export const ready = new Task(() => localStorage.length);', /browser global read.*localStorage/],
  ['computed method', "const port = { read() { return document.title; } }; export const title = port['read']();", /browser global read.*document/],
  ['computed method name', "const key = 'read'; const port = { [key]() { return document.title; } }; export const title = port[key]();", /browser global read.*document/],
  ['computed callback method', "export const titles = [1]['map'](() => document.title);", /browser global read.*document/],
  ['computed call', "export const title = (() => document.title)['call'](null);", /browser global read.*document/],
  ['computed apply', "export const title = (() => document.title)['apply'](null, []);", /browser global read.*document/],
  ['callback parameter', 'function run(read) { return read(); } export const title = run(() => document.title);', /browser global read.*document/],
  ['forwarded callback parameter', 'function run(read) { return read(); } function forward(callback) { return run(callback); } export const title = forward(() => document.title);', /browser global read.*document/],
  ['callback alias', 'function run(read) { const callback = read; return callback(); } export const title = run(() => document.title);', /browser global read.*document/],
  ['callback passed with call', 'function run(read) { return read(); } export const title = run.call(null, () => document.title);', /browser global read.*document/],
  ['callback passed with apply', 'function run(read) { return read(); } export const title = run.apply(null, [() => document.title]);', /browser global read.*document/],
  ['callback default', 'function run(read = () => document.title) { return read(); } export const title = run();', /browser global read.*document/],
  ['undefined callback default', 'function run(read = () => document.title) { return read(); } export const title = run(undefined);', /browser global read.*document/],
  ['void callback default', 'function run(read = () => document.title) { return read(); } export const title = run(void 0);', /browser global read.*document/],
  ['callback object method', "function run(port) { return port['read'](); } export const title = run({ read() { return document.title; } });", /browser global read.*document/],
  ['immediate bound function', 'export const title = (() => document.title).bind(null)();', /browser global read.*document/],
  ['named bound function', 'function read() { return document.title; } const bound = read.bind(null); export const title = bound();', /browser global read.*document/],
  ['bound callback argument', 'function run(read) { return read(); } const bound = run.bind(null, () => document.title); export const title = bound();', /browser global read.*document/],
  ['callback passed to bound function', 'function run(read) { return read(); } const bound = run.bind(null); export const title = bound(() => document.title);', /browser global read.*document/],
  ['successive bound arguments', 'function run(prefix, read) { return prefix + read(); } const bound = run.bind(null, "Wallet").bind(null, () => document.title); export const title = bound();', /browser global read.*document/],
  ['computed bind', "function run(read) { return read(); } const key = 'bind'; export const title = run[key](null, () => document.title)();", /browser global read.*document/],
  ['bound undefined default', 'function run(read = () => document.title) { return read(); } export const title = run.bind(null, undefined)();', /browser global read.*document/],
  ['bound void default', 'function run(read = () => document.title) { return read(); } export const title = run.bind(null, void 0)();', /browser global read.*document/],
  ['destructured callback parameter', 'function run({ read }) { return read(); } export const title = run({ read: () => document.title });', /browser global read.*document/],
  ['renamed callback parameter', 'function run({ read: callback }) { return callback(); } export const title = run({ read: () => document.title });', /browser global read.*document/],
  ['nested callback parameter', 'function run({ ports: { read } }) { return read(); } export const title = run({ ports: { read: () => document.title } });', /browser global read.*document/],
  ['array callback parameter', 'function run([, read]) { return read(); } export const title = run([null, () => document.title]);', /browser global read.*document/],
  ['shorthand callback parameter', 'const read = () => document.title; function run({ read: callback }) { return callback(); } export const title = run({ read });', /browser global read.*document/],
  ['forwarded shorthand callback', 'function run({ read }) { return read(); } function forward(read) { return run({ read }); } export const title = forward(() => document.title);', /browser global read.*document/],
  ['destructured method parameter', 'function run({ read }) { return read(); } export const title = run({ read() { return document.title; } });', /browser global read.*document/],
  ['computed callback parameter', "const key = 'read'; function run({ [key]: callback }) { return callback(); } export const title = run({ read: () => document.title });", /browser global read.*document/],
  ['destructured default callback', 'function run({ read = () => document.title }) { return read(); } export const title = run({});', /browser global read.*document/],
  ['destructured undefined default', 'function run({ read = () => document.title }) { return read(); } export const title = run({ read: undefined });', /browser global read.*document/],
  ['destructured void default', 'function run([read = () => document.title]) { return read(); } export const title = run([void 0]);', /browser global read.*document/],
  ['destructured omitted default', 'function run([read = () => document.title]) { return read(); } export const title = run([,]);', /browser global read.*document/],
  ['destructured parameter default', 'function run({ read } = { read: () => document.title }) { return read(); } export const title = run();', /browser global read.*document/],
  ['destructured global parameter', 'function run({ document: page }) { return page.title; } export const title = run(globalThis);', /browser global read.*document/],
  ['destructured parameter getter', 'function run({ title }) { return title; } export const title = run({ get title() { return document.title; } });', /browser global read.*document/],
  ['destructured local callback', 'const { read } = { read: () => document.title }; export const title = read();', /browser global read.*document/],
  ['destructured local array callback', 'const [read] = [() => document.title]; export const title = read();', /browser global read.*document/],
  ['bound destructured callback', 'function run({ read }) { return read(); } export const title = run.bind(null, { read: () => document.title })();', /browser global read.*document/],
  ['ambient browser declaration', 'declare const window: { innerWidth: number }; export const width = window.innerWidth;', /browser global read.*window/],
  ['ambient global declaration', 'declare const globalThis: { document: { title: string } }; export const title = globalThis.document.title;', /browser global read.*document/],
  ['ambient browser function', 'declare function fetch(url: string): unknown; export const pending = fetch("/wallet");', /browser global read.*fetch/],
  ['ambient shorthand', 'declare const document: unknown; export const ports = { document };', /browser global read.*document/],
]) {
  test(`rejects ${name}`, async (t) => {
    const directory = await fixture(t, { 'index.ts': source });
    await assert.rejects(checkSources(directory), expected);
  });
}

for (const [name, source, rejected] of [
  ['empty spread selects safe callback', 'const reads = [...[], () => document.title, () => "safe"]; reads[1]();', false],
  ['empty spread selects browser callback', 'const reads = [...[], () => document.title]; reads[0]();', true],
  ['nonempty spread selects safe callback', 'const reads = [...[() => document.title, () => "safe"], () => document.title]; reads[1]();', false],
  ['nonempty spread selects browser callback', 'const reads = [...[() => "safe", () => document.title]]; reads[1]();', true],
  ['aliased nested spreads', 'const first = [() => "safe"]; const next = [...first, ...[...[() => document.title]]]; next[1]();', true],
  ['multiple empty spreads', 'const reads = [...[], ...[], () => document.title, ...[], () => "safe"]; reads[1]();', false],
  ['sparse spread preserves position', 'const reads = [...[,], () => document.title, () => "safe"]; reads[1]();', true],
  ['sparse spread selects safe position', 'const reads = [...[,], () => document.title, () => "safe"]; reads[2]();', false],
  ['spread local destructure', 'const [read] = [...[], () => document.title]; read();', true],
  ['spread local safe destructure', 'const [, read] = [...[], () => document.title, () => "safe"]; read();', false],
  ['spread parameter destructure', 'function run([, read]) { read(); } run([...[() => "safe"], () => document.title]);', true],
  ['spread parameter safe destructure', 'function run([, read]) { read(); } run([...[], () => document.title, () => "safe"]);', false],
  ['spread local rest', 'const [, ...rest] = [...[() => "safe", () => document.title]]; rest[0]();', true],
  ['spread local safe rest', 'const [, ...rest] = [...[], () => document.title, () => "safe"]; rest[0]();', false],
  ['spread parameter rest', 'function run([, ...rest]) { rest[0](); } run([...[() => "safe", () => document.title]]);', true],
  ['spread nested rest', 'const [, ...rest] = [...[null, null], () => document.title]; const [, ...nested] = [...rest]; nested[0]();', true],
  ['spread rest destructure', 'const [, ...[read]] = [...[null, () => document.title]]; read();', true],
  ['spread rest parameter destructure', 'function run([, ...[read]]) { read(); } run([...[null, () => document.title]]);', true],
  ['spread hole default', 'function run([read = () => document.title]) { read(); } run([...[,]]);', true],
  ['spread missing default', 'function run([read = () => document.title]) { read(); } run([...[]]);', true],
  ['spread supplied default', 'function run([read = () => document.title]) { read(); } run([...[], () => "safe"]);', false],
  ['spread undefined default', 'function run([read = () => document.title]) { read(); } run([...[undefined]]);', true],
  ['spread array member default', 'function run(read = () => document.title) { read(); } run([...[]][0]);', true],
  ['spread array hole default', 'function run(read = () => document.title) { read(); } run([...[,]][0]);', true],
  ['spread callback lexical scope', 'function use(items) { items[0](); } function forward(read) { use([...[], () => read()]); } forward(() => document.title);', true],
  ['nested spread caller scope', 'function use(items) { const [...rest] = [...items]; rest[0](); } function forward(read) { use([...[() => read()]]); } forward(() => document.title);', true],
  ['safe nested spread caller scope', 'function use(items) { const [...rest] = [...items]; rest[0](); } function forward(read) { use([...[() => read()]]); } forward(() => "safe");', false],
  ['shadowed caller scope', 'function use(items, read) { const [...rest] = [...items]; rest[0](); } function forward(read) { use([...[() => read()]], () => "safe"); } forward(() => document.title);', true],
  ['safe shadowed caller scope', 'function use(items, read) { const [...rest] = [...items]; rest[0](); } function forward(read) { use([...[() => read()]], () => document.title); } forward(() => "safe");', false],
  ['bound spread destructure', 'function run([read]) { read(); } run.bind(null, [...[], () => document.title])();', true],
  ['bound spread argument', 'function run(read) { read(); } run.bind(null, ...[() => document.title])();', true],
  ['spread apply argument', 'function run(read) { read(); } run.apply(null, [...[], () => document.title]);', true],
  ['safe spread apply argument', 'function run(skip, read) { read(); } run.apply(null, [...[], () => document.title, () => "safe"]);', false],
  ['spread call argument', 'function run(read) { read(); } run(...[...[], () => document.title]);', true],
  ['spread function rest', 'function run(...reads) { reads[1](); } run(...[() => "safe", () => document.title]);', true],
  ['safe spread function rest', 'function run(...reads) { reads[1](); } run(...[() => document.title, () => "safe"]);', false],
  ['deferred spread callback', 'const reads = [...[], () => document.title]; export const read = () => reads[0]();', false],
  ['unknown spread does not shift callbacks', 'declare const values: unknown[]; const reads = [...values, () => document.title]; reads[1]();', false],
  ['known prefix before unknown spread', 'declare const values: unknown[]; const reads = [() => document.title, ...values]; reads[0]();', true],
  ['unknown spread does not trigger default', 'declare const values: unknown[]; function run([read = () => document.title]) { read(); } run([...values]);', false],
  ['cyclic spread terminates', 'const reads = [...reads]; reads[0]();', false],
  ['cyclic indexed spread terminates', 'const reads = [...reads[0]]; reads[0]();', false],
]) {
  test(name, async (t) => {
    const directory = await fixture(t, { 'index.ts': source });
    if (rejected) await assert.rejects(checkSources(directory), /browser global read.*document/);
    else assert.equal((await checkSources(directory)).length, 1);
  });
}

test('spread callback keeps its caller bindings across module imports', async (t) => {
  const directory = await fixture(t, {
    'helper.ts': 'export function run([, ...rest]) { rest[0](); }',
    'index.ts': 'import { run } from "./helper.js"; function forward(read) { run([...[null], ...[() => read()]]); } forward(() => document.title);',
  });
  await assert.rejects(checkSources(directory), /browser global read.*document/);
});

test('checks every production module, including a nested re-export', async (t) => {
  const directory = await fixture(t, {
    'index.ts': "export * from './nested/module.js';",
    'nested/module.ts': "export * from '@/app/wallet';",
  });
  await assert.rejects(checkSources(directory), /nested\/module.ts:1:1: forbidden import/);
});

test('rejects a browser read through an imported helper called at module load', async (t) => {
  const directory = await fixture(t, {
    'index.ts': "import { read } from './helper.js'; export const title = read();",
    'helper.ts': 'export function read() { return document.title; }',
  });
  await assert.rejects(checkSources(directory), /browser global read.*document/);
});

test('follows callback arguments through imported helpers', async (t) => {
  const directory = await fixture(t, {
    'index.ts': "import { run } from './helper.js'; export const title = run(() => document.title);",
    'helper.ts': 'export function run(read: () => string) { return read(); }',
  });
  await assert.rejects(checkSources(directory), /browser global read.*document/);
});

test('ambient declarations in declaration files do not hide browser reads', async (t) => {
  const directory = await fixture(t, {
    'browser.d.ts': 'declare const document: { title: string };',
    'index.ts': 'export const title = document.title;',
  });
  await assert.rejects(checkSources(directory), /browser global read.*document/);
});

test('follows bound and destructured callbacks across modules with their caller bindings', async (t) => {
  const directory = await fixture(t, {
    'index.ts': `
      import { run } from './helper.js';
      function forward(read) { return run.bind(null, { read })(); }
      export const title = forward(() => document.title);
    `,
    'helper.ts': 'export function run({ read }: { read: () => string }) { return read(); }',
  });
  await assert.rejects(checkSources(directory), /browser global read.*document/);
});

test('accepts deferred bound and destructured callbacks and supplied defaults', async (t) => {
  const directory = await fixture(t, {
    'index.ts': `
      function run({ read = () => document.title } = {}) { return read(); }
      export const bound = run.bind(null, { read: () => document.title });
      export const { read } = { read: () => document.title };
      export const [later] = [() => navigator.language];
      export const title = run({ read: () => 'Wallet' });
      export const boundTitle = run.bind(null, { read: () => 'Wallet' })();
      function array([read = () => document.title]) { return read(); }
      export const arrayTitle = array([() => 'Wallet']);
      function direct(read = () => document.title) { return read(); }
      export const directTitle = direct.bind(null, () => 'Wallet')();
      function defer({ read }) { return () => read(); }
      export const deferred = defer({ read: () => document.title });
      function injected({ document }) { return document.title; }
      export const injectedTitle = injected({ document: { title: 'Wallet' } });
    `,
  });
  assert.equal((await checkSources(directory)).length, 1);
});

test('accepts deferred getters and callbacks and distinguishes runtime bindings from ambient types', async (t) => {
  const directory = await fixture(t, {
    'index.ts': `
      declare const document: { title: string };
      export const port = { get title() { return document.title; } };
      export function open() { return new Promise((resolve) => resolve(document.title)); }
      function defer(read: () => string) { return () => read(); }
      export const read = defer(() => document.title);
      function run(read: () => number) { return read(); }
      export const count = run(() => 42);
      function overridden(read = () => document.title) { return read(); }
      export const title = overridden(() => 'Wallet');
      const window = { innerWidth: 42 };
      const globalThis = { document: { title: 'Wallet' } };
      export const width = window.innerWidth;
      export const localTitle = globalThis.document.title;
      const writable = { get title() { return document.title; }, set title(value: string) {} };
      writable.title = 'Wallet';
      (writable.title) = 'Wallet';
      (writable.title as string) = 'Wallet';
    `,
  });
  assert.equal((await checkSources(directory)).length, 1);
});

test('a production import cannot hide forbidden code in a fixture directory', async (t) => {
  const directory = await fixture(t, {
    'index.ts': "export * from './fixtures/module.js';",
    'fixtures/module.ts': "export * from 'next/navigation';",
  });
  await assert.rejects(checkSources(directory), /forbidden import: next/);
});

test('accepts deferred browser reads, injected ports, types and ordinary property names', async (t) => {
  const directory = await fixture(t, {
    'index.ts': `
      // import React from 'react'; window.document is documentation.
      export const text = "import('next'); window.localStorage";
      export interface Ports { window: Window; document: Document; }
      export function open({ window, document }: Ports) { return [window, document]; }
      export const read = () => globalThis.localStorage;
      export class Vault { db = indexedDB; read() { return navigator; } }
      const window = { innerWidth: 42 };
      export const width = window.innerWidth;
      export const port = { window: 42, document: 24 };
      export const value = port.document;
      const { document: injectedDocument } = port;
      export { injectedDocument };
    `,
  });
  assert.equal((await checkSources(directory)).length, 1);
});

test('the SDK React exception is limited to its explicit adapter', async (t) => {
  const directory = await fixture(t, {
    'index.ts': 'export {};',
    'react.ts': "import { useState } from 'react'; export { useState };",
  });
  const reactAdapter = path.join(directory, 'react.ts');
  await checkSources(directory, { reactAdapter });
  await assert.rejects(checkSources(directory), /forbidden import: react/);
  await writeFile(path.join(directory, 'index.ts'), "export * from './react.js';");
  await assert.rejects(checkSources(directory, { reactAdapter }), /opt-in entry point/);
  await writeFile(reactAdapter, "import Link from 'next/link'; export { Link };");
  await assert.rejects(checkSources(directory, { reactAdapter }), /forbidden import: next/);
});

test('all C6 entry points have dedicated source modules and dist exports', async () => {
  for (const [name, version, entries] of [
    ['wallet-vault', '0.1.1', ['.', './legacy']],
    ['wallet-core', '0.1.0', ['.', './approval', './payment', './contacts', './swap', './names', './connect', './browser', './agents']],
  ]) {
    const root = path.join(repositoryRoot, 'sdk', name);
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    assert.equal(manifest.name, `@sidioralabs/paxeer-${name}`);
    assert.equal(manifest.version, version);
    assert.deepEqual(Object.keys(manifest.exports), entries);
    for (const conditions of Object.values(manifest.exports)) {
      assert.match(conditions.types, /^\.\/dist\/.*\.d\.ts$/);
      assert.match(conditions.import, /^\.\/dist\/.*\.js$/);
      const source = conditions.import.replace('./dist/', './src/').replace(/\.js$/, '.ts');
      assert.equal((await stat(path.join(root, source))).isFile(), true);
    }
    for (const version of Object.values(manifest.dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
  }
});

test('packing is reproducible and rejects a changed release or damaged archive', async (t) => {
  const directory = await fixture(t, {
    'package.json': JSON.stringify({
      name: '@paxeer/package-fixture', version: '0.1.0', files: ['dist'], type: 'module',
      exports: { '.': './dist/index.js' },
    }),
    'dist/index.js': 'export const version = "0.1.0";\n',
  });
  const first = path.join(directory, 'first');
  const second = path.join(directory, 'second');
  const initial = await packPackage(directory, first);
  await utimes(path.join(directory, 'dist/index.js'), new Date(0), new Date(0));
  const rebuilt = await packPackage(directory, second);
  assert.deepEqual(rebuilt, initial);
  assert.equal(initial.name, '@paxeer/package-fixture');
  assert.equal(initial.version, '0.1.0');
  assert.match(initial.integrity, /^sha512-/);
  const release = { packages: [initial], source_revision: '0123456789' };
  await verifyRelease(release, { ...release, packages: [rebuilt] }, first);
  await writeFile(path.join(directory, 'dist/index.js'), 'export const version = "0.2.0";\n');
  const changed = await packPackage(directory, second);
  await assert.rejects(verifyRelease(release, { ...release, packages: [changed] }, first), /not reproducible/);
  await writeFile(path.join(first, initial.file), 'damaged');
  await assert.rejects(verifyRelease(release, release, first), /integrity mismatch/);
});

test('source package checks build the SDK while packing requires dist exports', async (t) => {
  const { packageManager } = JSON.parse(await readFile(path.join(repositoryRoot, 'sdk/wallet-core/package.json'), 'utf8'));
  const manifest = {
    name: '@sidioralabs/paxeer-wallet', version: '0.1.0', type: 'module', packageManager, files: ['dist'],
    exports: { './provider': { types: './src/provider.ts', default: './src/provider.ts' } },
    scripts: { build: 'node build.mjs' },
  };
  const source = 'export const chainId = 125;\n';
  const directory = await fixture(t, {
    'package.json': JSON.stringify(manifest),
    'src/provider.ts': source,
    'build.mjs': `
      import { copyFile, mkdir, writeFile } from 'node:fs/promises';
      await mkdir('dist', { recursive: true });
      await copyFile('src/provider.ts', 'dist/provider.js');
      await writeFile('dist/provider.d.ts', 'export declare const chainId = 125;\\n');
    `,
  });
  await checkPackage(directory);
  assert.equal(await readFile(path.join(directory, 'dist/provider.js'), 'utf8'), source);
  const archives = path.join(directory, 'archives');
  await assert.rejects(packPackage(directory, archives), /must export only dist files/);
  manifest.exports['./provider'] = { types: './dist/provider.d.ts', default: './dist/provider.js' };
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest));
  const packed = await packPackage(directory, archives);
  assert.equal(packed.name, '@sidioralabs/paxeer-wallet');
  await rm(path.join(directory, 'dist/provider.js'));
  await assert.rejects(checkExports(directory), { code: 'ENOENT' });
  await assert.rejects(packPackage(directory, archives), { code: 'ENOENT' });
  manifest.exports['./provider'].default = '../provider.js';
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest));
  await assert.rejects(checkExports(directory), /must export files inside the package/);
  await assert.rejects(packPackage(directory, archives), /must export files inside the package/);
});

test('source revisions identify source and lockfile bytes independently of file order and build output', async (t) => {
  const files = Object.fromEntries([
    'services/agent/sdk/typescript', ...packageNames.map((name) => `sdk/${name}`),
  ].flatMap((directory) => [
    [`${directory}/src/index.ts`, 'export const chainId = 125;\n'],
    [`${directory}/package.json`, '{"version":"0.1.0"}\n'],
    [`${directory}/pnpm-lock.yaml`, "lockfileVersion: '9.0'\n"],
  ]));
  const first = await fixture(t, files);
  const second = await fixture(t, Object.fromEntries(Object.entries(files).reverse()));
  const revision = await sourceRevision(first);
  assert.match(revision, /^sha256:[a-f0-9]{64}$/);
  assert.equal(await sourceRevision(second), revision);
  await mkdir(path.join(first, 'sdk/wallet-core/dist'), { recursive: true });
  await writeFile(path.join(first, 'sdk/wallet-core/dist/index.js'), 'generated output');
  await mkdir(path.join(first, 'sdk/wallet-core/node_modules'), { recursive: true });
  await writeFile(path.join(first, 'sdk/wallet-core/node_modules/package.json'), '{}');
  await writeFile(path.join(first, 'sdk/wallet-core/tsconfig.tsbuildinfo'), '{}');
  await utimes(path.join(first, 'sdk/wallet-core/src/index.ts'), new Date(0), new Date(0));
  assert.equal(await sourceRevision(first), revision);
  await writeFile(path.join(first, 'sdk/wallet-core/src/index.ts'), 'export const chainId = 126;\n');
  assert.notEqual(await sourceRevision(first), revision);
  await writeFile(path.join(second, 'sdk/wallet-core/pnpm-lock.yaml'), "lockfileVersion: '8.0'\n");
  assert.notEqual(await sourceRevision(second), revision);
});

test('release packing without Git metadata rebuilds all packages and --check preserves the release', async (t) => {
  const { packageManager } = JSON.parse(await readFile(path.join(repositoryRoot, 'sdk/wallet-core/package.json'), 'utf8'));
  const build = `
    import { copyFile, mkdir, writeFile } from 'node:fs/promises';
    await mkdir('dist', { recursive: true });
    await copyFile('src/index.js', 'dist/index.js');
    await writeFile('dist/index.d.ts', 'export declare const value: number;\\n');
  `;
  const files = {};
  for (const [directory, name, version] of [
    ['services/agent/sdk/typescript', '@paxeer/release-dependency', '0.1.0'],
    ...packageNames.map((name) => [`sdk/${name}`, `@sidioralabs/paxeer-${name}`, name === 'wallet' ? '0.2.0' : '0.1.0']),
  ]) {
    const manifest = {
      name, version, type: 'module', packageManager, files: ['dist'],
      exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
      scripts: { build: 'node build.mjs' },
    };
    files[`${directory}/package.json`] = JSON.stringify(manifest);
    files[`${directory}/build.mjs`] = build;
    files[`${directory}/src/index.js`] = 'export const value = 1;\n';
    files[`${directory}/dist/index.js`] = 'stale output';
    files[`${directory}/dist/stale.js`] = 'stale output';
    if (directory.startsWith('sdk/')) {
      files[`${directory}/pnpm-lock.yaml`] = "lockfileVersion: '9.0'\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\nimporters:\n  .: {}\n";
    } else {
      files[`${directory}/package-lock.json`] = JSON.stringify({
        name, version, lockfileVersion: 3, requires: true, packages: { '': { name, version } },
      });
    }
  }
  const root = await fixture(t, files);
  await assert.rejects(stat(path.join(root, '.git')), { code: 'ENOENT' });
  const revision = await sourceRevision(root);
  await pack([], root);
  const releaseFile = path.join(root, 'sdk/wallet-packages.release.json');
  const original = await readFile(releaseFile, 'utf8');
  const release = JSON.parse(original);
  assert.deepEqual(release.packages.map(({ name }) => name), packageNames.map((name) => `@sidioralabs/paxeer-${name}`));
  assert.equal(release.source_revision, revision);
  assert.match(release.source_revision, /^sha256:[a-f0-9]{64}$/);
  for (const entry of release.packages) {
    const archive = path.join(root, 'dist/wallet-packages', entry.file);
    assert.equal(await integrity(archive), entry.integrity);
    const contents = gunzipSync(await readFile(archive));
    assert.equal(contents.includes('stale output'), false);
    assert.equal(contents.includes('export const value = 1;'), true);
  }
  await pack(['--check'], root);
  assert.equal(await readFile(releaseFile, 'utf8'), original);
  await writeFile(path.join(root, 'sdk/wallet-core/src/index.js'), 'export const value = 2;\n');
  await assert.rejects(pack(['--check'], root), /not reproducible/);
  assert.equal(await readFile(releaseFile, 'utf8'), original);
  assert.deepEqual(await readdir(path.join(root, 'dist')), ['wallet-packages']);
});
