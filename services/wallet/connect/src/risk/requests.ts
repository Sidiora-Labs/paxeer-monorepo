import { decodeFunctionData, parseAbi } from 'viem';
import type { RiskFlag, RiskInput } from './index.js';

const abi = parseAbi([
  'struct PermitDetails { address token; uint160 amount; uint48 expiration; uint48 nonce; }',
  'struct PermitSingle { PermitDetails details; address spender; uint256 sigDeadline; }',
  'struct PermitBatch { PermitDetails[] details; address spender; uint256 sigDeadline; }',
  'function approve(address spender, uint256 amount)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function setApprovalForAll(address operator, bool approved)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function permit(address holder, address spender, uint256 nonce, uint256 expiry, bool allowed, uint8 v, bytes32 r, bytes32 s)',
  'function permit(address owner, PermitSingle permitSingle, bytes signature)',
  'function permit(address owner, PermitBatch permitBatch, bytes signature)',
  'function permit(address spender, uint256 tokenId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function permit(address spender, uint256 tokenId, uint256 deadline, bytes signature)',
  'function transfer(address to, uint256 amount)',
  'function transferFrom(address from, address to, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
]);

export type Transaction = Record<string, unknown>;
const address = /^0x[0-9a-f]{40}$/i;
const max256 = (1n << 256n) - 1n;
const max160 = (1n << 160n) - 1n;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unlimited(value: unknown): boolean {
  if (!['string', 'number', 'bigint'].includes(typeof value)) return false;
  try { const amount = BigInt(value as string); return amount === max256 || amount === max160; }
  catch { return false; }
}

function unlimitedPermit(message: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(message)) return message.some(value => unlimitedPermit(value, depth + 1));
  if (!record(message)) return false;
  return Object.entries(message).some(([key, value]) =>
    (['value', 'amount'].includes(key) && unlimited(value)) || (key === 'allowed' && value === true) ||
    (typeof value === 'object' && unlimitedPermit(value, depth + 1)));
}

export function inspectRequest(input: RiskInput): { risk: RiskFlag[]; transaction?: Transaction; recipients: string[] } {
  const risk = new Set<RiskFlag>();
  const recipients = new Set<string>();
  const params = Array.isArray(input.params) ? input.params : [];
  if (input.method === 'eth_signTypedData_v4') {
    let data: unknown = params[1];
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = undefined; } }
    if (record(data) && typeof data.primaryType === 'string' && /^permit/i.test(data.primaryType)) {
      risk.add('permit');
      if (unlimitedPermit(data.message)) risk.add('unlimited_approval');
    }
  }
  if (input.method !== 'eth_sendTransaction') return { risk: [...risk], recipients: [] };
  const transaction = record(params[0]) ? params[0] : {};
  try {
    if (typeof transaction.to === 'string' && address.test(transaction.to) && BigInt(transaction.value as string ?? '0') > 0n) {
      recipients.add(transaction.to.toLowerCase());
    }
  } catch { /* Invalid quantities are rejected by simulation. */ }
  const data = transaction.data ?? transaction.input;
  if (typeof data === 'string' && /^0x(?:[0-9a-f]{2})+$/i.test(data)) {
    try {
      const call = decodeFunctionData({ abi, data: data as `0x${string}` });
      if (call.functionName === 'approve' && unlimited(call.args.length === 4 ? call.args[2] : call.args[1])) {
        risk.add('unlimited_approval');
      }
      if (call.functionName === 'setApprovalForAll' && call.args[1]) risk.add('set_approval_for_all');
      if (call.functionName === 'permit') {
        risk.add('permit');
        if ((call.args.length === 8 && call.args[4] === true) ||
          (call.args.length === 7 && unlimited(call.args[2])) ||
          (call.args.length === 3 && unlimitedPermit(call.args[1]))) risk.add('unlimited_approval');
      }
      if (call.functionName === 'transfer') recipients.add(call.args[0].toLowerCase());
      if (['transferFrom', 'safeTransferFrom', 'safeBatchTransferFrom'].includes(call.functionName)) {
        const recipient = call.args[1];
        if (typeof recipient === 'string' && address.test(recipient)) recipients.add(recipient.toLowerCase());
      }
    } catch { /* Unknown or malformed calldata is still simulated. */ }
  }
  return { risk: [...risk], transaction, recipients: [...recipients] };
}
