import { replaceEqualDeep } from '@tanstack/react-query';

import type { PriceUpdateItem } from 'types/api/paxeerXFeed';
import type { Transaction } from 'types/api/transaction';

type Row = Transaction | PriceUpdateItem;

function position(row: Row) {
  return 'index' in row ? row.index : row.position;
}

function isOlder(before: Row, next: Row | undefined) {
  if (!next) return before.block_number !== null;
  if (before.block_number !== null && next.block_number !== null) {
    if (before.block_number !== next.block_number) return before.block_number > next.block_number;
    return (position(before) ?? 0) > (position(next) ?? 0);
  }
  return Boolean(before.timestamp && next.timestamp && Date.parse(before.timestamp) > Date.parse(next.timestamp));
}

export function shareLatestTxs(previous: unknown, incoming: unknown) {
  const before = previous as Array<Row> | undefined;
  const rows = incoming as Array<Row>;
  if (before?.length && isOlder(before[0], rows[0])) return before;
  return replaceEqualDeep(before, Array.from(new Map(rows.map(row => [ row.hash, row ])).values()));
}

export function shareTransactionPage(previous: unknown, incoming: unknown) {
  const before = previous as { items: Array<Row> } | undefined;
  const page = incoming as { items: Array<Row> };
  const items = shareLatestTxs(before?.items, page.items);
  if (items === before?.items) return previous;
  return replaceEqualDeep(before, { ...page, items });
}
