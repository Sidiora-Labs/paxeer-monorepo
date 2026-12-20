import { execFile } from 'node:child_process';
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { expect, it } from 'vitest';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const repository = resolve(root, '../..');
const entries = [
  '.',
  './provider',
  './receipt',
  './types',
  './owner',
  './react',
  './agent-client',
];

async function* files(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

it('installs the tarball outside the repository with every runtime and declaration entry self-contained', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'paxeer-wallet-consumer-'));
  try {
    expect(relative(repository, directory).startsWith('..')).toBe(true);
    const packed = await exec(
      'npm',
      [
        'pack',
        '--json',
        '--ignore-scripts',
        '--workspaces=false',
        '--pack-destination',
        directory,
      ],
      { cwd: root },
    );
    const [pack] = JSON.parse(packed.stdout);
    expect(pack.name).toBe('@sidioralabs/paxeer-wallet');
    expect(pack.version).toBe('0.2.0');
    expect(
      pack.files.some((file: { path: string }) => file.path.startsWith('src/')),
    ).toBe(false);
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ private: true, type: 'module' }),
    );
    await exec(
      'npm',
      [
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--workspaces=false',
        join(directory, pack.filename),
        'react@19.3.1',
        '@types/react@19.3.0',
      ],
      { cwd: directory, timeout: 120_000 },
    );
    const installed = join(directory, 'node_modules/@sidioralabs/paxeer-wallet');
    expect((await realpath(installed)).startsWith(repository)).toBe(false);
    const manifest = JSON.parse(
      await readFile(join(installed, 'package.json'), 'utf8'),
    );
    expect(manifest.private).not.toBe(true);
    expect(Object.keys(manifest.exports).sort()).toEqual([...entries].sort());
    expect(JSON.stringify(manifest)).not.toMatch(
      /link:|file:|workspace:|\.\.\//,
    );
    expect(manifest.dependencies).not.toHaveProperty('@sidioralabs/layerx-sdk');
    for (const entry of entries) {
      expect(manifest.exports[entry].import).toMatch(/^\.\/dist\/.+\.js$/);
      expect(manifest.exports[entry].types).toMatch(/^\.\/dist\/.+\.d\.ts$/);
      expect(
        (await readFile(join(installed, manifest.exports[entry].types), 'utf8'))
          .length,
      ).toBeGreaterThan(0);
    }
    for await (const path of files(join(installed, 'dist'))) {
      const source = await readFile(path, 'utf8');
      expect(source).not.toContain(repository);
      expect(source).not.toContain('services/agent/sdk');
      expect(source).not.toContain('@sidioralabs/layerx-sdk');
      for (const match of source.matchAll(
        /(?:from\s*|import\s*\()(['"])(\.[^'"]+)\1/g,
      )) {
        const target = resolve(dirname(path), match[2]!);
        const local = relative(installed, target);
        expect(isAbsolute(local) || local.startsWith('..')).toBe(false);
      }
    }
    const imported = await exec(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      const entries = ${JSON.stringify(entries)};
      for (const entry of entries) {
        const name = '@sidioralabs/paxeer-wallet' + (entry === '.' ? '' : entry.slice(1));
        const resolved = import.meta.resolve(name);
        if (!resolved.includes('/node_modules/@sidioralabs/paxeer-wallet/dist/')) throw new Error(resolved);
        const module = await import(name);
        if (Object.keys(module).length === 0) throw new Error('Empty entry: ' + name);
      }
      const { createGatewayProvider, createOwnerClient } = await import('@sidioralabs/paxeer-wallet/provider');
      const provider = createGatewayProvider({ gatewayUrl: 'http://127.0.0.1:1', chainId: 125,
        getAccessToken: async () => null, confirm: () => false });
      if (await provider.request({ method: 'eth_chainId' }) !== '0x7d') throw new Error('Invalid chain');
      if (typeof createOwnerClient !== 'function') throw new Error('Missing owner client');
      process.stdout.write('All entry points imported');
    `,
      ],
      { cwd: directory },
    );
    expect(imported.stdout).toBe('All entry points imported');

    await writeFile(
      join(directory, 'consumer.ts'),
      entries
        .map((entry, index) => {
          const specifier =
            '@sidioralabs/paxeer-wallet' + (entry === '.' ? '' : entry.slice(1));
          return `import * as entry${index} from '${specifier}';\nvoid entry${index};`;
        })
        .join('\n') +
        `
      import { createGatewayProvider, GatewayProviderError, type GatewayPendingOutcome } from '@sidioralabs/paxeer-wallet/provider';
      const provider = createGatewayProvider({ gatewayUrl: 'http://127.0.0.1:1', chainId: 125,
        getAccessToken: async () => null, confirm: () => false });
      const error: { code: string; status: number; retryable: boolean } = new GatewayProviderError('nonce_gap', 409);
      const custodyError = new GatewayProviderError('custody_authority_unavailable', 503, { replication_pending: true });
      const replicationPending: boolean | undefined = custodyError.replication_pending;
      const pending: GatewayPendingOutcome = { status: 'pending', code: 'held', retryable: false, must_not_resubmit: true };
      void [provider, error, pending, replicationPending];
    `,
    );
    await exec(
      process.execPath,
      [
        join(root, 'node_modules/typescript/bin/tsc'),
        '--noEmit',
        '--strict',
        '--skipLibCheck',
        '--target',
        'ES2022',
        '--module',
        'NodeNext',
        '--moduleResolution',
        'NodeNext',
        'consumer.ts',
      ],
      { cwd: directory },
    );
    const browserEntry = join(directory, 'provider-consumer.js');
    await writeFile(
      browserEntry,
      "export { createGatewayProvider } from '@sidioralabs/paxeer-wallet/provider';",
    );
    const bundled = await build({
      entryPoints: [browserEntry],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      metafile: true,
    });
    expect(Object.keys(bundled.metafile!.inputs).join('\n')).not.toMatch(
      /supabase|node_modules\/react\/|node_modules\/next\//,
    );
    expect(
      Object.keys(bundled.metafile!.inputs).every(
        (path) => !resolve(path).startsWith(repository + '/'),
      ),
    ).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 180_000);
