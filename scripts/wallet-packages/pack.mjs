import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkExports, checkPackage, packageNames, repositoryRoot, run } from './check.mjs';

export async function integrity(file) {
  return `sha512-${createHash('sha512').update(await readFile(file)).digest('base64')}`;
}

const sourceDirectories = ['services/agent/sdk/typescript', ...packageNames.map((name) => `sdk/${name}`)];
const isSourceEntry = (source) => !['node_modules', 'dist', 'coverage', '.git', '.turbo'].includes(path.basename(source)) &&
  !source.endsWith('.tsbuildinfo');

export async function sourceRevision(root) {
  const hash = createHash('sha256').update('wallet-packages-source-v1\0');
  async function visit(relative) {
    const entries = await readdir(path.join(root, relative), { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const file = path.join(relative, entry.name);
      if (!isSourceEntry(file)) continue;
      if (entry.isDirectory()) {
        await visit(file);
      } else {
        const contents = await readFile(path.join(root, file));
        hash.update(JSON.stringify([file.split(path.sep).join('/'), contents.length])).update('\0');
        hash.update(contents).update('\0');
      }
    }
  }
  // Hash the same inputs copied for rebuilding, independently of Git metadata and generated output.
  for (const directory of sourceDirectories) await visit(directory);
  return `sha256:${hash.digest('hex')}`;
}

export async function packPackage(directory, destination) {
  await checkExports(directory, { distribution: true });
  await mkdir(destination, { recursive: true });
  const result = JSON.parse(execFileSync('npm', [
    'pack', '--json', '--ignore-scripts', '--workspaces=false', '--pack-destination', destination,
  ], { cwd: directory, encoding: 'utf8' }));
  if (result.length !== 1) throw new Error('Expected exactly one package archive');
  const { name, version, filename } = result[0];
  if (path.basename(filename) !== filename) throw new Error('Invalid archive filename');
  return { name, version, file: filename, integrity: await integrity(path.join(destination, filename)) };
}

export async function verifyRelease(expected, actual, directory) {
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Wallet package release is not reproducible');
  for (const entry of expected.packages) {
    if (path.basename(entry.file) !== entry.file || await integrity(path.join(directory, entry.file)) !== entry.integrity) {
      throw new Error(`Wallet package archive integrity mismatch: ${entry.name}`);
    }
  }
}

async function copySource(root, relative, temporary) {
  await cp(path.join(root, relative), path.join(temporary, relative), {
    recursive: true,
    filter: isSourceEntry,
  });
}

export async function main(args = process.argv.slice(2), root = repositoryRoot) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new Error('Usage: node scripts/wallet-packages/pack.mjs [--check]');
  }
  const check = args[0] === '--check';
  const destination = path.join(root, 'dist/wallet-packages');
  const releaseFile = path.join(root, 'sdk/wallet-packages.release.json');
  const expected = check ? JSON.parse(await readFile(releaseFile, 'utf8')) : null;
  const revision = await sourceRevision(root);
  await mkdir(path.join(root, 'dist'), { recursive: true });
  const temporary = await mkdtemp(path.join(root, 'dist/.wallet-packages-'));
  try {
    // Rebuild clean sources so stale output cannot enter a release or its integrity check.
    await copySource(root, 'services/agent/sdk/typescript', temporary);
    const agent = path.join(temporary, 'services/agent/sdk/typescript');
    run('npm', ['ci', '--workspaces=false', '--no-audit', '--no-fund'], agent);
    run('npm', ['run', 'build', '--workspaces=false'], agent);
    const packages = [];
    const archives = path.join(temporary, 'archives');
    for (const name of packageNames) {
      await copySource(root, `sdk/${name}`, temporary);
      const directory = path.join(temporary, 'sdk', name);
      run('pnpm', ['install', '--ignore-workspace', '--frozen-lockfile'], directory);
      await checkPackage(directory);
      packages.push(await packPackage(directory, archives));
    }
    const release = { packages, source_revision: revision };
    if (check) {
      await verifyRelease(expected, release, destination);
      console.log('Wallet package release integrity verified');
    } else {
      await mkdir(destination, { recursive: true });
      for (const entry of packages) await cp(path.join(archives, entry.file), path.join(destination, entry.file));
      await writeFile(releaseFile, `${JSON.stringify(release, null, 2)}\n`);
      console.log(`Packed ${packages.length} wallet packages into dist/wallet-packages`);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
