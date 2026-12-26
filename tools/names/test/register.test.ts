import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from '../src/register.ts';
import { privateKey, resolver, startRpc } from './doubles.ts';

test('reserved registration checks governance, grace, price and gas before commitment', async (t) => {
  const rpc = await startRpc(t);
  const { state, rpcUrl, transactions } = rpc;
  const owner = `0x${'44'.repeat(20)}` as const;
  const options = { name: 'example.pax', privateKey, duration: 100n, rpcUrl, owner };
  const signer = state.governance;
  state.governance = resolver;
  await assert.rejects(register(options), /reserved for governance/);
  state.governance = signer;
  state.expiry = 50n;
  await assert.rejects(register(options), /already registered or still in grace/);
  state.expiry = 49n;
  state.balance = 5n;
  state.price = 6n;
  await assert.rejects(register(options), /price 6 wei plus estimated gas 700000000000000 wei/);
  assert.equal(transactions.length, 0);
  state.balance = 10n ** 20n;
  state.price = 0n;
  state.sequencerOnly = true;
  const result = await register(options);
  assert.equal(rpc.calls.filter((call) => call === 'eth_getTransactionCount').length, 4);
  assert.equal(result.owner, owner);
  assert.equal(state.recipient, owner);
  assert.equal(state.reverse, 0);
  assert.deepEqual(
    transactions.map((tx) => tx.data.slice(0, 10)),
    ['0xf14fcbc8', '0xef9c8805']
  );
});
