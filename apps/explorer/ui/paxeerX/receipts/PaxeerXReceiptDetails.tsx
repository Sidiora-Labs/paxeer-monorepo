import { Box, Flex, Text } from '@chakra-ui/react';
import React from 'react';

import type { PaxeerXArchiveReceipt, PaxeerXArchiveVerificationStatus } from 'types/api/paxeerXArchive';

import { Tag } from 'toolkit/chakra/tag';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import TxEntity from 'ui/shared/entities/tx/TxEntity';
import { DetailCard, DetailGroup, DetailRow } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

export const VERIFICATION_STATUS_LABELS: Record<PaxeerXArchiveVerificationStatus, string> = {
  unverified: 'Unverified',
  sequencer_signed: 'Sequencer signed',
  batch_included: 'Batch included',
  state_proven: 'State proven',
  checkpoint_finalised: 'Checkpoint finalised',
};

interface Props {
  data: PaxeerXArchiveReceipt;
  isLoading?: boolean;
  freshness?: {
    state: 'current' | 'refreshing' | 'stale' | 'paused' | 'complete';
    checkedAt?: number;
    message?: string;
  };
}

const PaxeerXReceiptDetails = ({ data, isLoading, freshness }: Props) => {
  return (
    <Flex flexDir="column" rowGap={{ base: 3, lg: 4 }} data-receipt-details
      data-verification-status={ data.verification_status }>
      { freshness ? (
        <Box role="status" aria-live="polite" data-receipt-freshness={ freshness.state } color="text.secondary" textStyle="body">
          <Text>{ freshness.message ?? {
            current: 'Latest indexed response received. Checking for updates.',
            refreshing: 'Checking for newer indexed evidence.',
            stale: 'Evidence may be stale. Retaining the last accepted response.',
            paused: 'Refresh paused while this page is hidden.',
            complete: 'Recorded archive verification status. This historical evidence is frozen; automatic refresh stopped.',
          }[freshness.state] }</Text>
          { freshness.checkedAt !== undefined ? (
            <Text>Last checked: <time dateTime={ new Date(freshness.checkedAt).toISOString() } data-receipt-checked-at>
              { new Date(freshness.checkedAt).toISOString() }
            </time></Text>
          ) : null }
          <Text>Verification status is frozen archive evidence. Time since the last check does not advance it.</Text>
        </Box>
      ) : null }
      <Box data-receipt-details-card>
        <DetailCard>
          <DetailGroup>
            <DetailRow label="Receipt ID" help="The identifier the kernel receipt log records this receipt under">
              <Flex align="center" gap={ 2 }>
                <Box overflowWrap="anywhere" data-field="id">{ data.id }</Box>
                <CopyToClipboard text={ data.id } isLoading={ isLoading }/>
              </Flex>
            </DetailRow>
          </DetailGroup>
          <DetailGroup>
            <DetailRow label="Kernel account" help="The kernel account the receipt was issued to">
              { data.account === null ? (
                <Text color="text.secondary" data-field="account">—</Text>
              ) : (
                <Flex align="center" gap={ 2 }>
                  <Box overflowWrap="anywhere" data-field="account">{ data.account }</Box>
                  <CopyToClipboard text={ data.account } isLoading={ isLoading }/>
                </Flex>
              ) }
            </DetailRow>

            <DetailRow label="Verification status" help="The rung the receipt has reached on the kernel's own verification lattice">
              <Tag variant="outlined" data-field="verification_status">{ VERIFICATION_STATUS_LABELS[data.verification_status] }</Tag>
            </DetailRow>

            <DetailRow label="Payload hash" help="The hash of the payload the receipt commits to, when the receipt log records one">
              { data.payload_hash === null ? (
                <Text color="text.secondary" data-field="payload_hash">—</Text>
              ) : (
                <Flex align="center" gap={ 2 }>
                  <Box overflowWrap="anywhere" data-field="payload_hash">{ data.payload_hash }</Box>
                  <CopyToClipboard text={ data.payload_hash } isLoading={ isLoading }/>
                </Flex>
              ) }
            </DetailRow>
          </DetailGroup>
          <DetailGroup>
            <DetailRow label="Transaction" help="The transaction that emitted the receipt">
              { data.transaction_hash === null ? <Text color="text.secondary">—</Text> : (
                <TxEntity
                  hash={ data.transaction_hash }
                  isLoading={ isLoading }
                  truncation="none"
                  noIcon
                />
              ) }
            </DetailRow>

            <DetailRow label="Block" help="The block that holds the emitting transaction">
              { data.block_number === null ? <Text color="text.secondary">—</Text> : (
                <BlockEntity
                  number={ data.block_number }
                  isLoading={ isLoading }
                  truncation="none"
                  noIcon
                />
              ) }
            </DetailRow>

            <DetailRow label="Timestamp" help="The time the block holding the emitting transaction was produced">
              { data.timestamp === null ? <Text color="text.secondary">—</Text> : (
                <TimeWithTooltip
                  timestamp={ data.timestamp }
                  isLoading={ isLoading }
                  timeFormat="absolute"
                />
              ) }
            </DetailRow>
          </DetailGroup>
        </DetailCard>
      </Box>
    </Flex>
  );
};

export default PaxeerXReceiptDetails;
