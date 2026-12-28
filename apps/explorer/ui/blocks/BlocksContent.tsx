import { Box } from '@chakra-ui/react';
import React from 'react';

import type { BlockType } from 'types/api/block';

import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import useBlockRows from 'ui/block/useBlockRows';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import { EmptyState, Footnote, formatScanTableCount, TableCard } from 'ui/shared/scan';
import { consensusHeight } from 'ui/shared/scan/statsSnapshot';

import BlocksTable from './BlocksTable';
import useBlocksNewBlock from './useBlocksNewBlock';

export interface Props {
  type?: BlockType;
  query: QueryWithPagesResult<'general:blocks'> | QueryWithPagesResult<'general:optimistic_l2_txn_batch_blocks'>;
  enableSocket?: boolean;
  top?: number;
  isInsideTableCard?: boolean;
}

const BlocksContent = ({ type, query, enableSocket = true, top, isInsideTableCard = false }: Props) => {
  const context = useMultichainContext();
  const main = (!type || type === 'block') && enableSocket;
  const stats = useApiQuery('general:stats', { queryOptions: { enabled: main } });
  const items = query.data?.items ?? [];
  const total = main ? consensusHeight(
    stats.isPlaceholderData ? undefined : stats.data?.total_blocks,
    query.isPlaceholderData ? undefined : items[0]?.height,
  ) : undefined;
  const { rows, pagination, pageSize } = useBlockRows(items, query.pagination, total);
  const live = enableSocket && pagination.page === 1;
  const { newItemsCount, showSocketAlert } = useBlocksNewBlock({
    type,
    isDisabled: query.isPlaceholderData || !query.data || !live,
    refetch: query.refetch,
    items,
  });

  const visible = isInsideTableCard ? items : rows;
  const table = visible.length ? (
    <BlocksTable
      data={ visible }
      top={ top ?? 0 }
      page={ pagination.page }
      isLoading={ query.isPlaceholderData }
      showSocketInfo={ live }
      socketInfoNum={ newItemsCount }
      showSocketErrorAlert={ showSocketAlert }
      chainData={ context?.chain }
    />
  ) : <EmptyState description="There are no blocks."/>;

  const content = query.isError && !query.data ? <DataFetchAlert/> : table;
  if (isInsideTableCard) return content;

  const summary = (() => {
    if (query.isPlaceholderData || !rows.length) return 'Blocks';
    if (!main) {
      return formatScanTableCount({
        kind: query.pagination.hasNextPage || query.pagination.page > 1 ? 'more_than' : 'total',
        value: (query.pagination.page - 1) * 50 + items.length,
        itemsName: 'blocks',
      });
    }
    const range = `Block #${ rows[0].height.toLocaleString() } to #${ rows[rows.length - 1].height.toLocaleString() }`;
    return total && total >= items.length ? `${ range } (Total of ${ total.toLocaleString() } blocks)` : range;
  })();
  const notes = {
    reorg: 'Blocks replaced by a competing block at the same height',
    uncle: 'Blocks that were produced but left out of the canonical chain',
    block: 'Blocks are shown newest first.',
  };

  return (
    <Box data-list-page aria-busy={ query.isPlaceholderData }>
      <TableCard historical={ !main && !query.isPlaceholderData && rows.length > 0 }
        summary={ summary } note={ notes[type ?? 'block'] } pagination={ pagination } pageSize={ pageSize }>
        { content }
      </TableCard>
      <Box mt={ 4 }><Footnote>Blocks record transactions in the order they are added to the blockchain.</Footnote></Box>
    </Box>
  );
};

export default React.memo(BlocksContent);
