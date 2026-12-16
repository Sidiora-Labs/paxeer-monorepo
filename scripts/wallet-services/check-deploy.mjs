import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const SERVICES = [
  { name: 'wallet-connect', source: 'services/wallet/connect', record: 'deploy/projects/wallet/wallet-connect.kvx' },
  { name: 'wallet-browser-controller', source: 'services/wallet/browser/controller', record: 'services/wallet/browser/controller/fly.toml' },
  { name: 'wallet-browser-session', source: 'services/wallet/browser/agent', record: 'services/wallet/browser/agent/fly.toml' },
];

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function read(root, path) {
  requireThat(existsSync(join(root, path)), `Missing file: ${path}`);
  return readFileSync(join(root, path), 'utf8');
}

export function parseToml(text) {
  // Use the same TOML grammar as the deployment loader, without installing a parser.
  const parsed = spawnSync('python3', ['-c', 'import json,sys,tomllib; json.dump(tomllib.loads(sys.stdin.read()),sys.stdout)'], {
    input: text, encoding: 'utf8', maxBuffer: 1024 * 1024,
  });
  requireThat(parsed.status === 0, 'Invalid deployment TOML or Python TOML parser unavailable.');
  return JSON.parse(parsed.stdout);
}

export function environmentReads(text) {
  const names = new Set();
  for (const expression of [
    /\b(?:process\.)?env\.([A-Z][A-Z0-9_]*)\b/g,
    /\b(?:process\.)?env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g,
    /\binteger\(['"]([A-Z][A-Z0-9_]*)['"]/g,
  ]) {
    for (const match of text.matchAll(expression)) names.add(match[1]);
  }
  for (const match of text.matchAll(/\b(?:const|let)\s*\{([^}]+)\}\s*=\s*process\.env\b/g)) {
    for (const field of match[1].split(',')) {
      const name = /^\s*([A-Z][A-Z0-9_]*)\b/.exec(field)?.[1];
      requireThat(name, 'Unresolved environment destructuring.');
      names.add(name);
    }
  }
  return names;
}

function sourceReads(root, directory) {
  const names = new Set();
  function walk(path) {
    requireThat(existsSync(join(root, path)), `Missing source directory: ${path}`);
    for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (/\.(?:[cm]?js|ts)$/.test(entry.name)) {
        for (const name of environmentReads(read(root, child))) names.add(name);
      }
    }
  }
  walk(directory);
  return names;
}

export function dockerInstructions(text) {
  const instructions = [];
  let marker;
  for (const line of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    if (marker) { if (line === marker) marker = undefined; continue; }
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = /^([A-Z]+)\s+(.+)$/i.exec(line.trim());
    requireThat(match, 'Unrecognised Dockerfile instruction.');
    instructions.push({ op: match[1].toUpperCase(), args: match[2] });
    marker = /<<['"]?(\w+)['"]?/.exec(match[2])?.[1];
  }
  requireThat(!marker, 'Unterminated Dockerfile heredoc.');
  return instructions;
}

function checkImage(root, service) {
  const file = `docker/${service.name}/Dockerfile`;
  const text = read(root, file);
  const instructions = dockerInstructions(text);
  const bases = instructions.filter(({ op }) => op === 'FROM');
  requireThat(bases.length >= 2, `${file}: build and runtime stages are required`);
  for (const { args } of bases) {
    requireThat(/^node:24\.[\w.-]+@sha256:[a-f0-9]{64}(?:\s+AS\s+\w+)?$/i.test(args), `${file}: base image must pin Node 24 by digest`);
  }
  const user = instructions.filter(({ op }) => op === 'USER').at(-1)?.args;
  requireThat(user === 'node' || /^\d+$/.test(user ?? '') && Number(user) > 0, `${file}: runtime must be non-root`);
  requireThat(!instructions.some(({ op }) => ['ENV', 'VOLUME', 'ADD'].includes(op)), `${file}: inline environment, volumes and ADD are forbidden`);
  requireThat(!instructions.some(({ op, args }) => op === 'ARG' && args.includes('=')), `${file}: inline build setting is forbidden`);
  const manifest = JSON.parse(read(root, `${service.source}/package.json`));
  const manager = manifest.packageManager?.split('+')[0];
  requireThat(manager && text.includes(`npm install --global ${manager}`), `${file}: package manager must match the service pin`);
  requireThat(text.includes('pnpm install --ignore-workspace --frozen-lockfile'), `${file}: frozen standalone install is required`);
  requireThat(text.includes('pnpm run build') && text.includes('pnpm prune --prod'), `${file}: production build is required`);

  const copied = new Set();
  for (const { op, args } of instructions) {
    if (op !== 'COPY' || /(?:^|\s)--from=/.test(args) || args.startsWith('<<')) continue;
    const plain = args.replace(/--[\w-]+=\S+\s*/g, '');
    const words = plain.startsWith('[') ? JSON.parse(plain) : plain.split(/\s+/);
    for (const path of words.slice(0, -1)) {
      const full = resolve(root, path);
      requireThat(!isAbsolute(path) && !path.split('/').includes('..') && path.startsWith(`${service.source}/`), `${file}: COPY outside service inputs`);
      requireThat(existsSync(full), `${file}: missing COPY input: ${path}`);
      requireThat(!relative(realpathSync(root), realpathSync(full)).startsWith('..'), `${file}: COPY escapes repository`);
      copied.add(path);
    }
  }
  for (const input of ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'src']) {
    requireThat(copied.has(`${service.source}/${input}`), `${file}: missing build input: ${input}`);
  }
  const ignore = read(root, `${file}.dockerignore`).split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  requireThat(ignore[0] === '*', `${file}: dockerignore must deny by default`);
  const parts = service.source.split('/');
  const allowed = new Set(parts.map((_, index) => `!${parts.slice(0, index + 1).join('/')}/`));
  for (const input of ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'src/', 'src/**']) allowed.add(`!${service.source}/${input}`);
  requireThat(ignore.filter(line => line.startsWith('!')).every(line => allowed.has(line)), `${file}: dockerignore admits unrelated inputs`);
  requireThat([...allowed].every(line => ignore.includes(line)), `${file}: dockerignore omits build inputs`);
  for (const excluded of ['**/.git', '**/node_modules', '**/dist', '**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/secrets/**']) {
    requireThat(ignore.includes(excluded) && ignore.lastIndexOf(excluded) > ignore.lastIndexOf(`!${service.source}/src/**`), `${file}: dockerignore must exclude ${excluded}`);
  }
  const registry = read(root, 'tools/containers/check.sh');
  requireThat(registry.split('\n').includes(`${service.name}|${file}|${service.source}/Dockerfile|.`), `${file}: missing repository-root container registration`);
  if (service.name === 'wallet-connect') {
    requireThat(text.includes('/app/src/db/migrations ./src/db/migrations'), `${file}: broker SQL migrations must be shipped`);
  }
  if (service.name === 'wallet-browser-session') {
    for (const input of ['chromium', 'fonts-liberation', 'fonts-noto-color-emoji', 'fonts-noto-cjk']) {
      requireThat(instructions.some(({ op, args }) => op === 'RUN' && args.includes('apt-get install') && args.includes(input)), `${file}: missing browser dependency: ${input}`);
    }
  }
  return { file, reads: environmentReads(text) };
}

function checkRecord(root, service, image) {
  const text = read(root, service.record);
  const record = parseToml(text);
  let declared;
  if (service.name === 'wallet-connect') {
    const definition = record.service?.[service.name];
    const variables = record.vars?.[service.name];
    const inputs = record.inputs?.[service.name];
    requireThat(definition && variables && inputs, `${service.record}: incomplete broker record`);
    requireThat(definition.kind === 'repo' && definition.root === '.' && definition.dockerfile === image.file, `${service.record}: image or context mismatch`);
    requireThat(JSON.stringify(definition.needs) === '["wallet-postgres"]' && variables.CONNECT_DATABASE_URL === '${{wallet-postgres.DATABASE_URL}}', `${service.record}: broker database dependency is required`);
    requireThat(definition.health === '/healthz' && definition.public === 1 && definition.replicas === 1 && !definition.volume, `${service.record}: invalid broker service definition`);
    const used = new Set();
    for (const [name, value] of Object.entries(variables)) {
      if (name === 'CONNECT_DATABASE_URL') continue;
      const external = `WALLET_WALLET_CONNECT_${name}`;
      requireThat(value === `env:${external}`, `${service.record}: inline or mismatched setting: ${name}`);
      requireThat(['operator', 'generated', 'provider', 'chain'].includes(inputs[external]), `${service.record}: missing typed input: ${name}`);
      used.add(external);
    }
    requireThat(Object.keys(inputs).every(name => used.has(name)), `${service.record}: unused input declaration`);
    declared = new Set(Object.keys(variables));
  } else {
    requireThat(typeof record.build?.dockerfile === 'string' &&
      resolve(root, dirname(service.record), record.build.dockerfile) === resolve(root, image.file), `${service.record}: image path mismatch`);
    requireThat(!record.app && !record.primary_region, `${service.record}: app and region are owner settings`);
    requireThat(!record.env || Object.keys(record.env).length === 0, `${service.record}: inline environment setting is forbidden`);
    requireThat(!record.mounts, `${service.record}: persistent mounts are forbidden`);
    const names = [...text.matchAll(/^# (?:runtime|platform)-env: ([A-Z][A-Z0-9_]*)$/gm)].map(match => match[1]);
    declared = new Set(names);
    requireThat(declared.size === names.length, `${service.record}: duplicate environment declaration`);
    if (service.name === 'wallet-browser-session') {
      requireThat(!record.http_service && Array.isArray(record.services) && record.services.length === 0, `${service.record}: session machines must be private`);
      requireThat(record.restart?.length === 1 && record.restart[0].policy === 'no', `${service.record}: session machines must not restart`);
      requireThat([...declared].every(name => ['PORT', 'HOST', 'CHROMIUM_EXECUTABLE_PATH', 'AGENT_TOKEN'].includes(name)), `${service.record}: session credentials are forbidden`);
    } else {
      requireThat(record.http_service?.internal_port === 3102 && record.http_service.force_https === true, `${service.record}: controller HTTPS listener mismatch`);
      requireThat(record.http_service.min_machines_running === 0 && record.http_service.auto_start_machines === false && record.http_service.auto_stop_machines === 'off', `${service.record}: automatic capacity changes are forbidden`);
      requireThat(record.deploy?.strategy === 'immediate', `${service.record}: controller sessions require a single active instance`);
    }
  }
  const reads = sourceReads(root, `${service.source}/src`);
  for (const name of image.reads) reads.add(name);
  for (const name of reads) requireThat(declared.has(name), `${service.record}: undeclared service setting: ${name}`);
  for (const name of declared) requireThat(reads.has(name), `${service.record}: setting has no reader: ${name}`);
}

export function checkDeploy(root = ROOT) {
  for (const service of SERVICES) checkRecord(root, service, checkImage(root, service));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { checkDeploy(); process.stdout.write('Wallet service deployment definitions are valid.\n'); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
