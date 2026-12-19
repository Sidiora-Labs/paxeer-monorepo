import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('npm excludes stale legacy fixture output from the vault package', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'vault-pack-'));
  try {
    await copyFile(new URL('../package.json', import.meta.url), join(cwd, 'package.json'));
    await mkdir(join(cwd, 'dist/legacy'), { recursive: true });
    for (const name of ['index.js', 'index.d.ts', 'fixtures.js', 'fixtures.d.ts', 'index.js.map']) {
      await writeFile(join(cwd, 'dist/legacy', name), '');
    }
    const [pack] = JSON.parse(execFileSync('npm', [
      'pack', '--dry-run', '--json', '--ignore-scripts', '--workspaces=false',
    ], { cwd, encoding: 'utf8' }));
    expect(pack.files.map((file: { path: string }) => file.path).sort()).toEqual([
      'dist/legacy/index.d.ts', 'dist/legacy/index.js', 'package.json',
    ]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 30000);
