import { Box } from '@chakra-ui/react';
import React from 'react';

import type { Blob } from 'types/api/blobs';

import { Alert } from 'toolkit/chakra/alert';
import { Skeleton } from 'toolkit/chakra/skeleton';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import DetailedInfoSponsoredItem from 'ui/shared/DetailedInfo/DetailedInfoSponsoredItem';
import TxEntity from 'ui/shared/entities/tx/TxEntity';
import { DetailCard, DetailGroup, DetailRow } from 'ui/shared/scan';

import BlobData from './BlobData';

interface Props {
  data: Blob;
  isLoading?: boolean;
}

const BlobInfo = ({ data, isLoading }: Props) => {
  return (
    <DetailCard>
      { !data.blob_data && (
        <Box mb={ 3 }>
          <Skeleton loading={ isLoading }>
            <Alert status="warning">This blob is not yet indexed</Alert>
          </Skeleton>
        </Box>
      ) }

      <DetailGroup>
        { data.kzg_proof && (
          <DetailRow label="Proof" help="Zero knowledge proof. Allows for quick verification of commitment">
            <Skeleton loading={ isLoading } overflow="hidden" whiteSpace="pre-wrap" wordBreak="break-all">
              { data.kzg_proof }
              <CopyToClipboard text={ data.kzg_proof } isLoading={ isLoading }/>
            </Skeleton>
          </DetailRow>
        ) }

        { data.kzg_commitment && (
          <DetailRow label="Commitment" help="Commitment to the data in the blob">
            <Skeleton loading={ isLoading } overflow="hidden" whiteSpace="pre-wrap" wordBreak="break-all">
              { data.kzg_commitment }
              <CopyToClipboard text={ data.kzg_commitment } isLoading={ isLoading }/>
            </Skeleton>
          </DetailRow>
        ) }

      </DetailGroup>
      <DetailGroup>
        { data.blob_data && (
          <DetailRow label="Size, bytes" help="Blob size in bytes">
            <Skeleton loading={ isLoading } overflow="hidden" whiteSpace="pre-wrap" wordBreak="break-all">
              { (data.blob_data.replace('0x', '').length / 2).toLocaleString() }
            </Skeleton>
          </DetailRow>
        ) }

        { data.transaction_hashes[0] && (
          <DetailRow label="Transaction hash" help="Hash of the transaction with this blob">
            <TxEntity hash={ data.transaction_hashes[0].transaction_hash } isLoading={ isLoading } noIcon/>
          </DetailRow>
        ) }

      </DetailGroup>
      <Box display="grid" gridTemplateColumns={{ base: '1fr', lg: '336px minmax(0, 1fr)' }}>
        <DetailedInfoSponsoredItem isLoading={ isLoading }/>
      </Box>

      { data.blob_data && (
        <Box as="details" borderTopWidth="1px" borderColor="hairline" mt={ 3 } pt={ 4 }>
          <Box as="summary" color="link.primary" cursor="pointer">More Details</Box>
          <BlobData data={ data.blob_data } hash={ data.hash } isLoading={ isLoading }/>
        </Box>
      ) }
    </DetailCard>
  );
};

export default React.memo(BlobInfo);
