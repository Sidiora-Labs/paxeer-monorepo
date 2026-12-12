import { expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  maxUint256, zeroAddress,
  type PublicClient, type WalletClient,
} from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { cachedPermit, forgetPermit, permitValue, readPermit, signPermit } from './permit';

const token = '0x1111111111111111111111111111111111111111';
const spender = CORE_DEPLOYMENT.launchpadPrecompile;
const domain = { name: 'Sun', version: '1', chainId: 125, verifyingContract: token } as const;
const account = privateKeyToAccount(generatePrivateKey());
const permit = { domain, nonce: 3n, owner: account.address };
const signTypedData = vi.fn(account.signTypedData);
const wallet = { chain: { id: 125 }, account, signTypedData } as unknown as WalletClient;

it('accepts only the matching chain-125 token domain', async () => {
  const reads = { name: 'Sun', nonces: 3n, DOMAIN_SEPARATOR: '0x8a935bbdc37111d19b9e0fbe1f7ab73d6be755de5bf057aca8f20e0da4e1486d' };
  const client = { readContract: async ({ functionName }: { functionName: keyof typeof reads }) => reads[functionName] } as unknown as PublicClient;
  expect(await readPermit(client, token, account.address)).toEqual(permit);
  expect(await readPermit(client, zeroAddress, account.address)).toBeUndefined();
});

it('reuses a cancelled grant only for the same scope until expiry or dispatch', async () => {
  const value = permitValue(10n, false);
  expect(value).toBe(maxUint256);
  expect(permitValue(10n, true)).toBe(10n);
  const first = await signPermit(wallet, permit, spender, value);
  expect(first.value).toBe(maxUint256);
  expect(await signPermit(wallet, permit, spender, value)).toBe(first);
  expect(signTypedData).toHaveBeenCalledTimes(1);
  expect(cachedPermit({ ...permit, owner: zeroAddress }, value)).toBeUndefined();
  expect(cachedPermit({ ...permit, nonce: 4n }, value)).toBeUndefined();
  expect(cachedPermit({ ...permit, domain: { ...domain, verifyingContract: zeroAddress } }, value)).toBeUndefined();
  expect(cachedPermit(permit, 10n)).toBeUndefined();
  await expect(signPermit(wallet, permit, zeroAddress, value)).rejects.toThrow(/spender/);
  await expect(signPermit({ ...wallet, chain: { id: 1 } } as unknown as WalletClient, permit, spender, value)).rejects.toThrow(/Wallet/);
  forgetPermit(permit, value);
  expect(cachedPermit(permit, value)).toBeUndefined();
  const exact = await signPermit(wallet, permit, spender, 10n);
  expect(exact.value).toBe(10n);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Number(exact.deadline) * 1000);
    expect(cachedPermit(permit, 10n)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
