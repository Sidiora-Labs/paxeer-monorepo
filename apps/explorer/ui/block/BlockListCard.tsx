import { Box } from '@chakra-ui/react';
import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import DataFetchAlert from 'ui/shared/DataFetchAlert';
import { EmptyState, formatScanTableCount, TableCard } from 'ui/shared/scan';

import useBlockRows from './useBlockRows';

interface Props<T> {
  items: Array<T>;
  total?: number;
  name: string;
  pagination: PaginationParams;
  isError: boolean;
  emptyText: string;
  children: (rows: Array<T>) => React.ReactNode;
}

export default function BlockListCard<T>({ items, total, name, pagination: cursor, isError, emptyText, children }: Props<T>) {
  const { rows, pagination, pageSize } = useBlockRows(items, cursor, total);
  const summary = formatScanTableCount({ kind: 'total', value: total ?? items.length, itemsName: name });

  return (
    <TableCard summary={ summary } pagination={ pagination } pageSize={ pageSize }>
      { isError && <DataFetchAlert/> }
      { !isError && !rows.length && <EmptyState description={ emptyText }/> }
      { !isError && rows.length > 0 && (
        <Box css={{
          '& table': { minW: '900px' },
          '& tr > :first-child': { bg: 'bg.surface' },
          '& th': { h: '46px', fontSize: '12.5px' },
          '& td': { h: '48px', fontSize: '14.5px', py: 0 },
          '& a, & button': { _motionReduce: { transitionProperty: 'none' } },
        }}>
          { children(rows) }
        </Box>
      ) }
    </TableCard>
  );
}
