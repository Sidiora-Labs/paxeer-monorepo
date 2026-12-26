import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startRpc } from './doubles.ts';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
  promisify(execFile)(process.execPath, [cli, ...args], { env });
const options = ['--name', 'example.pax', '--rpc', 'http://127.0.0.1:1'];

test('help describes both header paths', async () => {
  const { stdout } = await run(['--help']);
  for (const option of ['--header-rpc', '--consensus-rpc', 'NAMES_HEADER_RPC_URL'])
    assert.ok(stdout.includes(option));
});

for (const command of ['inspect', 'verify', 'publish']) {
  test(`${command} requires exactly one independent source before doing work`, async () => {
    const args = [command, ...options];
    await assert.rejects(run(args), { stderr: /--consensus-rpc.*--header-rpc/ });
    await assert.rejects(
      run([...args, '--header-rpc', 'http://127.0.0.1:2'], {
        NAMES_CONSENSUS_RPC_URL: 'http://127.0.0.1:3',
      }),
      { stderr: /exactly one/i }
    );
    await assert.rejects(run(args, { NAMES_HEADER_RPC_URL: 'http://127.0.0.1:1/header' }),
      { stderr: /same origin/i });
  });
}

test('inspect accepts an EVM header flag or environment variable', async (t) => {
  const { rpcUrl, headerUrl } = await startRpc(t);
  const args = ['inspect', '--name', 'example.pax', '--rpc', rpcUrl];
  const flag = await run([...args, '--header-rpc', headerUrl]);
  const env = await run(args, { NAMES_HEADER_RPC_URL: headerUrl });
  assert.equal(flag.stdout, env.stdout);
  const site = JSON.parse(flag.stdout);
  assert.equal(site.height, '8');
  assert.equal(site.reason, 'no_digest');
  assert.equal(site.provenTime, '80');
  const verify = ['verify', ...args.slice(1), '--bucket-url', rpcUrl, '--header-rpc', headerUrl];
  await assert.rejects(run(verify), { stderr: /no supported contenthash/i });
});
