import { reviewedRequest, type SpendReview } from '@/core/wallet-sdk/embedded_sdk/embedded/spend';
import {
  hashDomain, maxUint256, serializeTypedData, parseAbi, parseSignature, recoverTypedDataAddress,
  type Address, type Hex, type PublicClient, type WalletClient,
} from 'viem';

import { assertActiveApprovalSpender } from '@/core/network/deployment';

const tokenAbi = parseAbi([
  'function name() view returns (string)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function nonces(address owner) view returns (uint256)',
]);

export const permitRouterAbi = parseAbi([
  'struct PermitParams { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }',
  'function sellWithPermit(address,uint256,uint256,uint256,PermitParams) returns (uint256)',
  'function swapTokenForTokenWithPermit(address,address,uint256,uint256,uint256,PermitParams) returns (uint256,uint256)',
]);

const domainFields = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;

const types = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

// Match ERC20Base's EIP-712 domain, including the actual token and chain.
// USD Ledger on 125 has no permit. Only probe launched input coins.
export async function readPermit(client: PublicClient, token: Address, owner: Address) {
  const contract = { address: token, abi: tokenAbi };
  try {
    const [name, separator, nonce] = await Promise.all([
      client.readContract({ ...contract, functionName: 'name' }),
      client.readContract({ ...contract, functionName: 'DOMAIN_SEPARATOR' }),
      client.readContract({ ...contract, functionName: 'nonces', args: [owner] }),
    ]);
    const domain = { name, version: '1', chainId: 125, verifyingContract: token };
    if (typeof nonce !== 'bigint' || !name || separator !== hashDomain({
      domain: { ...domain, chainId: BigInt(domain.chainId) }, types: { EIP712Domain: domainFields },
    })) return;
    return { domain, nonce, owner };
  } catch {
    return;
  }
}

type Permit = NonNullable<Awaited<ReturnType<typeof readPermit>>>;
type Signed = { value: bigint; deadline: bigint; v: number; r: Hex; s: Hex };

// Keep an unused authorization in this document only. Never persist a
// transferable signature or retry a transaction on behalf of the wallet.
const unused = new Map<string, Signed>();

function permitKey({ domain, owner, nonce }: Permit, value: bigint) {
  return JSON.stringify([domain, owner.toLowerCase(), String(nonce), String(value)]);
}

export function cachedPermit(permit: Permit, value: bigint) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (const [key, signed] of unused) {
    if (signed.deadline <= now) unused.delete(key);
  }
  return unused.get(permitKey(permit, value));
}

export function forgetPermit(permit: Permit, value: bigint) {
  unused.delete(permitKey(permit, value));
}

export function permitValue(amount: bigint, exact: boolean) {
  return exact ? amount : maxUint256;
}

export async function signPermit(
  wallet: WalletClient, permit: Permit, spender: Address, value: bigint, review?: SpendReview,
) {
  assertActiveApprovalSpender(spender);
  const { domain, owner, nonce } = permit;
  if (wallet.chain?.id !== domain.chainId || wallet.account?.address.toLowerCase() !== owner.toLowerCase())
    throw new Error('Wallet changed. Refresh the order.');
  const existing = cachedPermit(permit, value);
  if (existing) return existing;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
  const typed = { domain, types, primaryType: 'Permit', message: { owner, spender, value, nonce, deadline } } as const;
  const signature = review
    ? await reviewedRequest<Hex>(wallet, review, 'eth_signTypedData_v4', [owner,
      serializeTypedData({ ...typed, domain: { ...domain, chainId: BigInt(domain.chainId) }, types: { EIP712Domain: domainFields, ...types } })])
    : await wallet.signTypedData({ account: owner, ...typed });
  const recovered = await recoverTypedDataAddress({ ...typed, signature });
  if (recovered.toLowerCase() !== owner.toLowerCase() || BigInt(Math.floor(Date.now() / 1000)) >= deadline)
    throw new Error('Invalid or expired permit.');
  const { r, s, yParity } = parseSignature(signature);
  const signed = { value, deadline, v: 27 + yParity, r, s };
  unused.set(permitKey(permit, value), signed);
  return signed;
}
