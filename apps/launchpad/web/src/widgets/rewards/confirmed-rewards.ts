import { parseAbi, parseEventLogs, type TransactionReceipt } from 'viem';
import type { Reward } from '../../../../../../sdk/launchpad/packages/production-contracts/src/types.gen';

const fees = parseAbi(['event FeesClaimed(address indexed pool, address indexed recipient, uint256 amount)']);

// Only bridge a stale checkpoint with the canonical accumulator payment.
// Never add the displayed estimate or reapply a payment to a caught-up page.
export function confirmedRewards(
  rows: Reward[], rewardId: string, receipt: TransactionReceipt, height?: string,
  pool?: string, accumulator?: string,
) {
  if (!height || BigInt(height) >= receipt.blockNumber || receipt.status !== 'success' || !pool || !accumulator) return rows;
  const payments = parseEventLogs({abi: fees, logs: receipt.logs}).filter(log =>
    !log.removed && log.address.toLowerCase() === accumulator.toLowerCase() &&
    log.args.pool.toLowerCase() === pool.toLowerCase() &&
    log.args.recipient.toLowerCase() === receipt.from.toLowerCase());
  if (payments.length !== 1) return rows;
  const amount = payments[0].args.amount;
  return rows.map(row => {
    if (row.rewardId !== rewardId || row.wallet.toLowerCase() !== receipt.from.toLowerCase() ||
        row.programId !== 'creator_fees' || BigInt(row.claimableRaw) === 0n || amount < BigInt(row.claimableRaw)) return row;
    const claimedRaw = String(BigInt(row.claimedRaw) + amount);
    return {...row, claimableRaw: '0', claimedRaw, earnedRaw: claimedRaw};
  });
}
