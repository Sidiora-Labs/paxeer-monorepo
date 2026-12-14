import { isAddress, isHash, isHex, type Hex } from 'viem';
import type { SendTxResponse, TxRequest } from './sdk/types';

// EIP-1193 returns only a hash. Hand the corresponding sequencer evidence
// to the submitting journey once, without persisting wallet responses.
const answers = new Map<string, { receipt: NonNullable<SendTxResponse['receipt']>; at: number }>();

export function rememberAnswer(response: SendTxResponse, tx: TxRequest) {
  const r = response.receipt;
  // The sequencer omits both addresses. The provider has already checked
  // the signing session and response account against this exact request.
  const from = response.address;
  const to = tx.to;
  if (!r || (r.rung !== 'receipted' && r.rung !== 'committed') ||
      !isHash(r.txHash) || r.txHash.toLowerCase() !== response.tx_hash.toLowerCase() ||
      response.chain_id !== 125 || !to || !isAddress(from, { strict: false }) ||
      !isAddress(to, { strict: false }) ||
      (r.from !== undefined && (typeof r.from !== 'string' || r.from.toLowerCase() !== from.toLowerCase())) ||
      (r.to !== undefined && (typeof r.to !== 'string' || r.to.toLowerCase() !== to.toLowerCase()))) return;
  if (answers.size >= 32) answers.delete(answers.keys().next().value!);
  answers.set(r.txHash.toLowerCase(), { receipt: { ...r, from, to }, at: Date.now() });
}

const quantity = (value: unknown): value is Hex => typeof value === 'string' && /^0x[\da-f]+$/i.test(value);

export function takeAnswer(hash: Hex) {
  const key = hash.toLowerCase();
  const answer = answers.get(key);
  answers.delete(key);
  if (!answer || Date.now() - answer.at > 30000) return;
  const r = answer.receipt;
  const height = r.blockNumber ?? r.height;
  const index = r.transactionIndex ?? r.index;
  if (!r.from || !r.to || !quantity(height) || !quantity(index) || !Number.isSafeInteger(Number(index)) ||
      (r.status !== '0x0' && r.status !== '0x1') ||
      (r.rung === 'committed' && !r.blockHash) || (r.blockHash && !isHash(r.blockHash)) ||
      !Array.isArray(r.logs) || !r.logs.every(log => log && isAddress(log.address, { strict: false }) &&
        Array.isArray(log.topics) && log.topics.every(topic => isHash(topic)) && isHex(log.data) &&
        quantity(log.logIndex) && Number.isSafeInteger(Number(log.logIndex)) && !log.removed &&
        (!log.transactionHash || log.transactionHash.toLowerCase() === key) &&
        (!log.blockHash || log.blockHash === r.blockHash) &&
        (!log.blockNumber || quantity(log.blockNumber) && BigInt(log.blockNumber) === BigInt(height)))) return;
  const position = { transactionHash: hash, blockNumber: BigInt(height), blockHash: r.blockHash };
  return {
    ...position, from: r.from, to: r.to, transactionIndex: Number(index),
    status: r.status === '0x1' ? 'success' as const : 'reverted' as const,
    logs: r.logs.map(log => ({ ...log, ...position, logIndex: Number(log.logIndex) })),
  };
}
