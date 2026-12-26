import type { SearchResultFutureBlock } from 'types/client/search';

import { BLOCK_HEIGHT } from 'toolkit/utils/regexp';

export function parseBlockHeight(value: string | number | bigint | null | undefined) {
  if (value == null || (typeof value === 'number' && !Number.isSafeInteger(value)) || !BLOCK_HEIGHT.test(String(value))) {
    return;
  }
  return BigInt(value);
}

export function isFutureBlockHeight(height: string, latest: bigint | undefined) {
  const parsed = parseBlockHeight(height);
  return parsed !== undefined && latest !== undefined && parsed > latest;
}

export function missingBlockText(height: string, latest: bigint | undefined) {
  const formatted = BigInt(height).toLocaleString('en-US');
  return latest === undefined ?
    `Block ${ formatted } was not found.` :
    `Block ${ formatted } is not in this explorer. It holds the more recent blocks only.`;
}

export function missingBlockResult(term: string, latest: bigint | undefined): SearchResultFutureBlock | string | undefined {
  if (!BLOCK_HEIGHT.test(term)) return;
  if (!isFutureBlockHeight(term, latest)) return missingBlockText(term, latest);
  return {
    type: 'block',
    block_type: 'block',
    block_number: term,
    block_hash: '',
    timestamp: undefined,
    isFutureBlock: true,
  };
}
