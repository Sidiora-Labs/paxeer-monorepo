import { replaceEqualDeep } from '@tanstack/react-query';

import type { Block, BlocksResponse } from 'types/api/block';

// A replacement at the same height is a different block. Only carry counts
// across snapshots of the same hash, independently for each index.
export function mergeBlockCounts(previous: Block | undefined, incoming: Block): Block {
  if (!previous || previous.hash !== incoming.hash || previous.height !== incoming.height) {
    return incoming;
  }

  const transactions = incoming.transactions_count ?? previous.transactions_count ?? null;
  const updates = incoming.price_update_count ?? previous.price_update_count;
  if (transactions === incoming.transactions_count && updates === incoming.price_update_count) {
    return incoming;
  }

  return { ...incoming, transactions_count: transactions, price_update_count: updates };
}

export function shareBlock(previous: unknown, incoming: unknown) {
  if (!incoming) return incoming;
  return replaceEqualDeep(previous, mergeBlockCounts(previous as Block | undefined, incoming as Block));
}

function mergeRows(previous: Array<Block>, incoming: Array<Block>) {
  const byHash = new Map(previous.map(block => [ block.hash, block ]));
  return incoming.map(block => mergeBlockCounts(byHash.get(block.hash), block));
}

// React Query also writes HTTP refetches to these caches. Keep the incoming
// order and cursor even when a row has moved since the last socket update.
export function shareBlockPage(previous: unknown, incoming: unknown) {
  const before = previous as BlocksResponse | undefined;
  const page = incoming as BlocksResponse;
  if (!before?.items || !page?.items) return incoming;

  return replaceEqualDeep(before, { ...page, items: mergeRows(before.items, page.items) });
}

export function shareLatestBlocks(previous: unknown, incoming: unknown) {
  const before = previous as Array<Block> | undefined;
  const blocks = incoming as Array<Block>;
  if (!before?.length) return incoming;
  if (before[0].height > (blocks?.[0]?.height ?? -1)) return previous;

  return replaceEqualDeep(before, mergeRows(before, blocks));
}
