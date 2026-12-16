import { Box, Flex } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import React from 'react';

import type { PriceUpdateItem } from 'types/api/paxeerXFeed';

import { Tag } from 'toolkit/chakra/tag';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, DetailGroup, DetailRow, ExpandCard, StatusPill, TableCard } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

import PaxeerXFeedObservationsTable from './PaxeerXFeedObservationsTable';

interface Props {
  data: PriceUpdateItem;
  isLoading?: boolean;
}

const PaxeerXFeedUpdateDetails = ({ data, isLoading }: Props) => {
  const summary = data.price_update;
  const observations = [ ...summary.observations ].sort((a, b) => a.market_id - b.market_id);

  return (
    <Flex flexDir="column" rowGap={{ base: 3, lg: 4 }} data-price-update={ data.hash } css={{
      '& a': { display: 'inline-flex', alignItems: 'center' },
      '& button': { },
      '& a, & button': { _motionReduce: { transitionProperty: 'none' } },
    }}>
      <DetailCard>
        <DetailGroup>
          <DetailRow label="Update hash" help="The hash of the price submission transaction">
            <Flex align="center" gap={ 2 }>
              <Box minW={ 0 } overflowWrap="anywhere" data-field="hash">{ data.hash }</Box>
              <CopyToClipboard text={ data.hash } isLoading={ isLoading }/>
            </Flex>
          </DetailRow>

          <DetailRow label="Status" help="Whether the chain accepted the submission">
            <StatusPill status={ data.status === 'ok' ? 'success' : 'failure' }>{ data.status === 'ok' ? 'Success' : 'Failed' }</StatusPill>
          </DetailRow>

          <DetailRow label="Block" help="The block that carries the submission">
            <Flex gap={ 2 } align="center" wrap="wrap">
              <BlockEntity number={ data.block_number } isLoading={ isLoading } truncation="none" noIcon/>
              <Tag variant="outlined">{ data.confirmations.toLocaleString() } Block Confirmations</Tag>
            </Flex>
          </DetailRow>

          <DetailRow label="Timestamp" help="The time the block was produced">
            <Flex gap={ 2 } align="center" wrap="wrap">
              <IconSvg name="clock" boxSize={ 4 }/>
              <TimeWithTooltip timestamp={ data.timestamp } isLoading={ isLoading } timeFormat="relative" enableIncrement/>
              <TimeWithTooltip timestamp={ data.timestamp } isLoading={ isLoading } timeFormat="absolute"/>
            </Flex>
          </DetailRow>
        </DetailGroup>
        <DetailGroup>
          <DetailRow label="Feeder" help="The account that submitted the prices">
            <Flex flexDir="column" rowGap={ 1 } minW={ 0 }>
              <AddressEntity address={{ hash: data.from.hash }} isLoading={ isLoading } truncation="constant" noIcon/>
              <Box color="text.secondary" minW={ 0 } overflowWrap="anywhere" data-field="feeder_bech32">
                { summary.feeder_bech32 }
              </Box>
            </Flex>
          </DetailRow>
        </DetailGroup>
        <DetailGroup>
          <DetailRow label="Markets" help="How many market prices the submission carries">
            <Box data-field="observation_count">{ summary.observation_count }</Box>
          </DetailRow>
        </DetailGroup>
      </DetailCard>
      <ExpandCard>
        <DetailGroup>
          <DetailRow label="Gas used" help="Gas used by the submission out of its gas limit">
            <Box data-field="gas">
              { new BigNumber(data.gas_used).toFormat() } of { new BigNumber(data.gas_limit).toFormat() }
            </Box>
          </DetailRow>

          <DetailRow label="Block hash"><Box overflowWrap="anywhere">{ data.block_hash }</Box></DetailRow>
          <DetailRow label="Position in block">{ data.index }</DetailRow>
          <DetailRow label="Method">{ data.method }</DetailRow>
          <DetailRow label="Fee (base units)">{ data.fee.value }</DetailRow>
          <DetailRow label="Value (base units)">{ data.value }</DetailRow>
          <DetailRow label="Transaction type">{ data.type }</DetailRow>
        </DetailGroup>
      </ExpandCard>
      <TableCard summary="Observations" note="Prices are shown at 18 decimals, ordered by market id">
        <PaxeerXFeedObservationsTable items={ observations }/>
      </TableCard>
    </Flex>
  );
};

export default PaxeerXFeedUpdateDetails;
