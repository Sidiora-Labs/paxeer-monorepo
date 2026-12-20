import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { namehash } from '@sidioralabs/paxeer-names';
import { startRpc } from './doubles.ts';

test('inspect needs only a name and RPC', async (t) => {
  const { rpcUrl } = await startRpc(t);
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [
    cli, 'inspect', '--name', 'Example.PAX', '--rpc', rpcUrl,
  ]);
  assert.deepEqual(JSON.parse(stdout), {
    chainId: 125, name: 'example.pax', node: namehash('example.pax'),
  });
});
