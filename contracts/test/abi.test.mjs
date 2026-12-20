import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { chainId, precompiles } from '@sidioralabs/pax-chain';

test('chain 125 maps unique addresses to ABI arrays', () => {
  assert.equal(chainId, 125);
  const addresses = new Set();
  for (const { address, abi } of Object.values(precompiles)) {
    assert.match(address, /^0x[0-9a-f]{40}$/);
    addresses.add(address);
    assert.ok(abi.every(item => typeof item.type === 'string'));
  }
  assert.equal(addresses.size, 24);
});

test('bank and vault match the node definitions', () => {
  for (const [name, slot, file] of [
    ['bank', '1001', 'bank/abi.json'],
    ['vault', '1025', 'spot/abi/vault.json'],
  ]) {
    assert.equal(precompiles[name].address, '0x' + slot.padStart(40, '0'));
    assert.deepEqual(precompiles[name].abi, JSON.parse(readFileSync('../precompiles/' + file)));
  }
});
