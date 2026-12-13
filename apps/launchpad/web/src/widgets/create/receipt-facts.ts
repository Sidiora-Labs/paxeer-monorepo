import { decodeEventLog, padHex, parseAbi, type Address, type TransactionReceipt } from 'viem';
import { address } from './creation-domain';
import type { LaunchAttempt } from './creation-storage';

const family = parseAbi([
  'event TokenDeployed(address indexed token,address indexed pool,address indexed creator,bytes32 salt,string name,string symbol,uint8 decimals,uint256 totalSupply,uint256 timestamp,uint256 blockNumber)',
  'event PoolStateUpdated(bytes32 indexed poolId,uint256 virtualReserve,uint256 realReserve,uint256 tokenReserve,uint256 price,uint256 timestamp,uint256 blockNumber)',
]);

export interface ReceiptFacts {
  name: string;
  symbol: string;
  pool: string;
  token: string;
  supply?: bigint;
  price?: bigint;
  priceRead?: Promise<bigint | undefined>;
  bought?: bigint;
}

// The factory and registry already proved this identity. Extra family logs
// may enrich the display but must never determine a destination or a trade.
export function receiptFacts(
  receipt: TransactionReceipt, attempt: LaunchAttempt, emitter: string, bought?: bigint,
): ReceiptFacts {
  const pool = address(attempt.poolAddress!);
  const token = address(attempt.tokenAddress!);
  const facts: ReceiptFacts = { pool, token, name: attempt.draft.name, symbol: attempt.draft.symbol, bought };
  for (const log of receipt.logs) {
    if (log.removed || log.blockHash !== receipt.blockHash || log.transactionHash !== receipt.transactionHash ||
        log.address.toLowerCase() !== emitter.toLowerCase()) continue;
    try {
      const event = decodeEventLog({ abi: family, data: log.data, topics: log.topics, strict: true });
      if (event.args.blockNumber !== receipt.blockNumber) continue;
      if (event.eventName === 'TokenDeployed') {
        const args = event.args;
        if (address(args.creator) === address(attempt.creator) && address(args.token) === token &&
            address(args.pool) === pool && args.decimals === 6 && args.name === facts.name &&
            args.symbol === facts.symbol) facts.supply = args.totalSupply;
      } else if (event.args.poolId === padHex(pool as Address) && event.args.price > 0n) {
        facts.price = event.args.price;
      }
    } catch { /* Unrelated event. */ }
  }
  return facts;
}
