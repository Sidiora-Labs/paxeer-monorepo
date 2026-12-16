import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import DataFetchAlert from 'ui/shared/DataFetchAlert';
import { EmptyState, TableCard } from 'ui/shared/scan';

interface Props {
  name: string;
  count?: number;
  pagination: PaginationParams;
  actions?: React.ReactNode;
  isError: boolean;
  children: React.ReactNode;
}

export default function AddressListCard({ name, count, pagination, actions, isError, children }: Props) {
  const summary = pagination.isLoading || count === undefined ? name : `${ count.toLocaleString() } visible ${ name }`;
  return (
    <TableCard summary={ summary } actions={ actions } pagination={ pagination }>
      { isError && <DataFetchAlert/> }
      { !isError && (count ? children : <EmptyState description={ `No ${ name } were found for this selection.` }/>) }
    </TableCard>
  );
}
