import type { Block } from 'types/api/block';

export default function consecutiveBlocks(rows: Array<Block>) {
  const gap = rows.findIndex((block, index) => block.height !== rows[0].height - index);
  return gap < 0 ? rows : rows.slice(0, gap);
}
