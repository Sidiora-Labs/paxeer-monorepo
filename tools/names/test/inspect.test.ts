import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { namehash } from '@sidioralabs/paxeer-names';
import { startRpc } from './doubles.ts';

async function expectInspectError(rpcUrl: string, headerUrl: string, message: string) {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  await assert.rejects(
    promisify(execFile)(process.execPath, [
      cli, 'inspect', '--name', 'example.pax', '--rpc', rpcUrl, '--consensus-rpc', headerUrl,
    ]),
    {
      code: 1,
      stdout: '',
      stderr: `Checking the name proof. This may take up to a minute.\npaxnames: ${message}\n`,
    }
  );
}

test('inspect suggests another node only after five failed proofs', async (t) => {
  const { rpcUrl, headerUrl, calls, setProofValue } = await startRpc(t);
  setProofValue(`0x${'af'.repeat(32)}`);
  await expectInspectError(
    rpcUrl,
    headerUrl,
    "Could not verify the node's proof after several tries. Try again or use another node."
  );
  assert.equal(calls.filter((method) => method === 'eth_getProof').length, 5);
});

test('inspect keeps the header diagnostic without retrying the proof', async (t) => {
  const { rpcUrl, headerUrl, calls, state } = await startRpc(t);
  state.mismatchedHeader = true;
  await expectInspectError(
    rpcUrl,
    headerUrl,
    'Cannot verify name proof or header. Check --rpc and --consensus-rpc'
  );
  assert.equal(calls.filter((method) => method === 'eth_getProof').length, 1);
});

test('inspect keeps the chain mismatch diagnostic before asking for a proof', async (t) => {
  const { rpcUrl, headerUrl, calls, state } = await startRpc(t);
  state.chainId = 'wrong-chain';
  await expectInspectError(rpcUrl, headerUrl, 'Header chain ID does not match the configured chainId');
  assert.equal(calls.includes('eth_getProof'), false);
});

test('inspect uses the default resolver and both endpoints', async (t) => {
  const { rpcUrl, headerUrl, state } = await startRpc(t);
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [
    cli,
    'inspect',
    '--name',
    'Example.PAX',
    '--rpc',
    rpcUrl,
    '--consensus-rpc',
    headerUrl,
  ]);
  assert.match(stderr, /Checking the name proof.*up to a minute/);
  assert.deepEqual(JSON.parse(stdout), {
    chainId: 125,
    name: 'example.pax',
    node: namehash('example.pax'),
    owner: state.owner.toLowerCase(),
    height: '8',
    provenTime: '80',
    expiry: '100',
    endTime: '130',
    alive: true,
    resolver: '0x0000000000000000000000000000000000001028',
    site: null,
    reason: 'no_digest',
    message: 'Name has no supported contenthash',
  });
});

test('inactive network and private file errors have separate safe messages', async (t) => {
  const { rpcUrl, headerUrl, state } = await startRpc(t);
  state.inactive = true;
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const options = ['--name', 'example.pax', '--rpc', rpcUrl, '--consensus-rpc', headerUrl];
  const run = promisify(execFile);
  const { stdout } = await run(process.execPath, [cli, 'inspect', ...options]);
  assert.equal(JSON.parse(stdout).message, 'names are not active on this network');
  await assert.rejects(
    run(process.execPath, [
      cli,
      'publish',
      ...options,
      '--bucket-url',
      rpcUrl,
      '--key-file',
      '/missing/private-path',
    ]),
    { stderr: 'paxnames: Cannot read --key-file\n' }
  );
});

test('proof commands require a header RPC', async () => {
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  for (const command of ['inspect', 'verify', 'publish']) {
    await assert.rejects(
      promisify(execFile)(
        process.execPath,
        [cli, command, '--name', 'example.pax', '--rpc', 'http://127.0.0.1:1'],
        { env: { ...process.env, NAMES_CONSENSUS_RPC_URL: '', NAMES_HEADER_RPC_URL: '' } }
      ),
      { stderr: /Supply --consensus-rpc or NAMES_CONSENSUS_RPC_URL/ }
    );
  }
});
