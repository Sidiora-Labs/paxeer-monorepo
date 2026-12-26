import { Flex } from '@chakra-ui/react';
import React from 'react';

import type { Log } from 'types/api/log';

import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import LogDecodedInputData from 'ui/shared/logs/LogDecodedInputData';
import LogIndex from 'ui/shared/logs/LogIndex';
import LogTopic from 'ui/shared/logs/LogTopic';
import LogVerification, { needsVerification, useGroupedVerification } from 'ui/shared/logs/LogVerification';
import RawInputData from 'ui/shared/RawInputData';
import { DetailCard, DetailGroup, DetailRow } from 'ui/shared/scan';

interface Props {
  log: Log;
  isLoading: boolean;
  isScilla?: boolean;
}

export default function TxLogCard({ log, isLoading, isScilla }: Props) {
  const { address, index, decoded, topics, data } = log;

  const grouped = useGroupedVerification();
  const verification = needsVerification(log) && <LogVerification hash={ address.hash }/>;

  return (
    <DetailCard>
      { !grouped && verification }
      <DetailGroup>
        <DetailRow label="Address" help="Contract that emitted the event">
          <Flex align="center" gap={ 3 }>
            <AddressEntity address={ address } isLoading={ isLoading }/>
            { grouped && verification }
            <LogIndex ml="auto" minW={ 8 } height={ 8 } isLoading={ isLoading }>{ index }</LogIndex>
          </Flex>
        </DetailRow>
        { !decoded && !isLoading && <DetailRow label="Event">Decoded event unavailable.</DetailRow> }
        { decoded && (
          <DetailRow label="Decoded input data" help="Event parameters decoded using the contract interface">
            <LogDecodedInputData data={ decoded } isLoading={ isLoading }/>
          </DetailRow>
        ) }
        <DetailRow label="Topics" help="Indexed values of this event">
          { topics.filter(Boolean).map((topic, i) => <LogTopic key={ i } hex={ topic } index={ i } isLoading={ isLoading }/>) }
        </DetailRow>
        <DetailRow label="Data" help="Unindexed event data">
          <RawInputData hex={ data } isLoading={ isLoading } defaultDataType={ isScilla ? 'UTF-8' : 'Hex' } minHeight="var(--chakra-sizes-14)"/>
        </DetailRow>
      </DetailGroup>
    </DetailCard>
  );
}
