import { Flex } from '@chakra-ui/react';
import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import { HashCell, SummaryItem } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

interface Props {
  hash: string;
}

function SentTransaction({ hash, first }: Props & { first?: boolean }) {
  const query = useApiQuery('general:address_txs', {
    pathParams: { hash },
    queryParams: { filter: 'from', ...first && { sort: 'block_number', order: 'asc' } },
    queryOptions: { retry: false },
  });
  const tx = query.data?.items[0];

  const sent = tx?.from.hash.toLowerCase() === hash.toLowerCase() ? tx : undefined;

  return (
    <Flex gap={ 2 } wrap="wrap" align="center">
      <span>{ first ? 'First' : 'Latest' }</span>
      { sent ? (
        <>
          <HashCell hash={ sent.hash }/>
          <TimeWithTooltip timestamp={ sent.timestamp } color="text.muted"/>
        </>
      ) : <span>—</span> }
    </Flex>
  );
}

export default function AddressSent({ hash }: Props) {
  return (
    <SummaryItem label="Transactions sent">
      <SentTransaction hash={ hash }/>
      <SentTransaction hash={ hash } first/>
    </SummaryItem>
  );
}
