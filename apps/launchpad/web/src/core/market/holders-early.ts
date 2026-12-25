import type { Preview } from '@/page-modules/token/trade-preview';
import type { HoldersPage } from './use-holders';

type HolderEntry = HoldersPage['rows'][number];
type MutablePage = { page: HoldersPage; rows: HolderEntry[] };

const decimal = /^(0|[1-9][0-9]*)$/;

function compareNumber(a: string, b: string): number {
  if (!decimal.test(a) || !decimal.test(b)) return 0;
  const x = BigInt(a), y = BigInt(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

function pageHeight(page: HoldersPage): string | null {
  const height = page.response?.watermark?.height;
  return typeof height === 'string' && decimal.test(height) ? height : null;
}

function tradeKey(trade: Preview): string {
  return `${trade.position.transactionHash.toLowerCase()}:${trade.ordinal}`;
}

function validTrade(trade: Preview): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(trade.position.transactionHash)
    && /^0x[0-9a-fA-F]{40}$/.test(trade.sender)
    && (trade.side === 'buy' || trade.side === 'sell')
    && decimal.test(trade.position.height)
    && decimal.test(trade.sequence)
    && decimal.test(trade.ordinal)
    && decimal.test(trade.tokenAmountRaw)
    && BigInt(trade.tokenAmountRaw) > 0n;
}

function validBalance(value: string): boolean {
  return decimal.test(value);
}

function changedShare(row: HolderEntry, balanceRaw: string, denominator: string | null): HolderEntry['share'] {
  const rowDenominator = row.share && decimal.test(row.share.denominator) && BigInt(row.share.denominator) > 0n
    ? row.share.denominator
    : denominator;
  // An invalid share deliberately blocks a stale legacy percentage in the table.
  return rowDenominator ? { numerator: balanceRaw, denominator: rowDenominator } : { numerator: balanceRaw, denominator: '0' };
}

function replaceBalance(row: HolderEntry, balanceRaw: string, denominator: string | null): HolderEntry {
  return { ...row, balanceRaw, share: changedShare(row, balanceRaw, denominator) };
}

function listIsWhole(pages: readonly HoldersPage[]): boolean {
  const last = pages[pages.length - 1];
  return Boolean(last && last.response?.data.coverage === 'complete' && last.nextCursor === null);
}

/** Apply stream trades above each answer's own watermark without mutating the answers. */
export function projectHolderPages(pages: readonly HoldersPage[], trades: readonly Preview[], pool: string): { pages: readonly HoldersPage[]; added: number; removed: number } {
  if (pages.length === 0 || trades.length === 0) return { pages, added: 0, removed: 0 };
  const poolWallet = pool.toLowerCase();
  const unique = new Map<string, Preview>();
  for (const trade of trades) {
    if (trade.poolAddress.toLowerCase() !== poolWallet || !validTrade(trade)) continue;
    const key = tradeKey(trade);
    if (!unique.has(key)) unique.set(key, trade);
  }
  const ordered = [...unique.values()].sort((a, b) => compareNumber(a.position.height, b.position.height)
    || compareNumber(a.sequence, b.sequence) || compareNumber(a.ordinal, b.ordinal));
  if (ordered.length === 0) return { pages, added: 0, removed: 0 };

  const before = new Set(pages.flatMap(page => page.rows.filter(row => validBalance(row.balanceRaw) && BigInt(row.balanceRaw) > 0n).map(row => row.wallet.toLowerCase())));
  const mutable: MutablePage[] = pages.map(page => ({ page, rows: [...page.rows] }));
  const whole = listIsWhole(pages);
  const denominator = pages.flatMap(page => page.rows).map(row => row.share?.denominator ?? null)
    .find(value => value !== null && decimal.test(value) && BigInt(value) > 0n) ?? null;
  let changed = false;

  for (const trade of ordered) {
    const sender = trade.sender.toLowerCase();
    let senderLocation: { page: MutablePage; index: number } | null = null;
    let poolLocation: { page: MutablePage; index: number } | null = null;
    for (const entry of mutable) {
      const senderIndex = entry.rows.findIndex(row => row.wallet.toLowerCase() === sender);
      if (!senderLocation && senderIndex >= 0) senderLocation = { page: entry, index: senderIndex };
      const poolIndex = entry.rows.findIndex(row => row.wallet.toLowerCase() === poolWallet);
      if (!poolLocation && poolIndex >= 0) poolLocation = { page: entry, index: poolIndex };
    }

    const senderRow = senderLocation?.page.rows[senderLocation.index] ?? null;
    const poolRow = poolLocation?.page.rows[poolLocation.index] ?? null;
    const amount = BigInt(trade.tokenAmountRaw);
    if (trade.side === 'sell') {
      // A sale from an unknown wallet is only undecidable while more pages remain.
      if (!senderRow && whole) continue;
      if (senderRow && (!validBalance(senderRow.balanceRaw) || BigInt(senderRow.balanceRaw) < amount)) continue;
    } else if (poolRow && (!validBalance(poolRow.balanceRaw) || BigInt(poolRow.balanceRaw) < amount)) {
      continue;
    }

    const eligible = (location: { page: MutablePage; index: number } | null) => location !== null
      && pageHeight(location.page.page) !== null
      && compareNumber(trade.position.height, pageHeight(location.page.page)!) > 0;
    const senderEligible = eligible(senderLocation);
    const poolEligible = eligible(poolLocation);
    const last = mutable[mutable.length - 1];
    const addBuyer = trade.side === 'buy' && !senderRow && whole && last !== undefined && pageHeight(last.page) !== null
      && compareNumber(trade.position.height, pageHeight(last.page)!) > 0;
    if (!senderEligible && !poolEligible && !addBuyer) continue;

    if (senderEligible && senderLocation && senderRow) {
      const nextBalance = BigInt(senderRow.balanceRaw) + (trade.side === 'buy' ? amount : -amount);
      if (nextBalance < 0n) continue;
      senderLocation.page.rows[senderLocation.index] = replaceBalance(senderRow, nextBalance.toString(), denominator);
      changed = true;
    } else if (addBuyer && last) {
      last.rows = [...last.rows, { wallet: sender, balanceRaw: amount.toString(), share: denominator ? { numerator: amount.toString(), denominator } : null, tokenAddress: poolRow?.tokenAddress ?? '' }];
      changed = true;
    }

    if (poolEligible && poolLocation && poolRow) {
      const nextBalance = BigInt(poolRow.balanceRaw) + (trade.side === 'buy' ? -amount : amount);
      if (nextBalance < 0n) continue;
      poolLocation.page.rows[poolLocation.index] = replaceBalance(poolRow, nextBalance.toString(), denominator);
      changed = true;
    }
  }
  if (!changed) return { pages, added: 0, removed: 0 };

  const projected = mutable.map(({ page, rows }) => rows === page.rows ? page : { ...page, rows: rows.filter(row => validBalance(row.balanceRaw) && BigInt(row.balanceRaw) > 0n) });
  const after = new Set(projected.flatMap(page => page.rows.filter(row => validBalance(row.balanceRaw) && BigInt(row.balanceRaw) > 0n).map(row => row.wallet.toLowerCase())));
  let added = 0, removed = 0;
  for (const wallet of after) if (!before.has(wallet)) added += 1;
  for (const wallet of before) if (!after.has(wallet)) removed += 1;
  return { pages: projected, added, removed };
}
