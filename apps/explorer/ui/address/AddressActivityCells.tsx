import React from 'react';

import type { AddressParam } from 'types/api/addressParams';

import { TableCell, TableColumnHeader } from 'toolkit/chakra/table';
import { getTxCourseType } from 'ui/shared/address/utils';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import { AddressCell, DirectionChip, HashCell, ScanPreviewButton } from 'ui/shared/scan';
import TimeFormatToggle from 'ui/shared/time/TimeFormatToggle';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';
import TxAdditionalInfoContainer from 'ui/txs/TxAdditionalInfoContainer';

export function ActivityHeaders({ block }: { block?: React.ReactNode }) {
  return (
    <>
      { block ?? <TableColumnHeader>Block</TableColumnHeader> }
      <TableColumnHeader>Age<TimeFormatToggle/></TableColumnHeader>
      <TableColumnHeader>From</TableColumnHeader>
      <TableColumnHeader aria-label="Direction" width="38px"/>
      <TableColumnHeader>To</TableColumnHeader>
    </>
  );
}

interface Props {
  from: AddressParam;
  to: AddressParam | null;
  block?: number | null;
  timestamp: string | null;
  address: string;
  loading: boolean;
  blockHint?: React.ReactNode;
}

export function ActivityCells({ from, to, block, timestamp, address, loading, blockHint }: Props) {
  const directions = { 'in': 'incoming', out: 'outgoing', self: 'neutral', unspecified: 'neutral' } as const;
  const course = getTxCourseType(from.hash, to?.hash, address);
  return (
    <>
      <TableCell>
        { block != null && <BlockEntity number={ block } isLoading={ loading } noIcon/> }
        { blockHint }
      </TableCell>
      <TableCell><TimeWithTooltip timestamp={ timestamp } enableIncrement isLoading={ loading } color="text.secondary"/></TableCell>
      <TableCell><AddressCell address={ from } isLoading={ loading }/></TableCell>
      <TableCell>
        { !loading && <DirectionChip direction={ directions[course] }/> }
      </TableCell>
      <TableCell>{ to && <AddressCell address={ to } isLoading={ loading }/> }</TableCell>
    </>
  );
}

export function RelatedTransaction({ hash, loading }: { hash: string | null; loading: boolean }) {
  return (
    <>
      <TableCell>
        { hash && (
          <ScanPreviewButton label="Transaction preview" isLoading={ loading }>
            <TxAdditionalInfoContainer hash={ hash }/>
          </ScanPreviewButton>
        ) }
      </TableCell>
      <TableCell>{ hash && <HashCell hash={ hash } isLoading={ loading }/> }</TableCell>
    </>
  );
}
