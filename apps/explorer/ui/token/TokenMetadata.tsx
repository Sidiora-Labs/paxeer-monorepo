import type { UseQueryResult } from '@tanstack/react-query';
import React from 'react';

import type { TokenInfo, TokenVerifiedInfo } from 'types/api/token';

import type { ResourceError } from 'lib/api/resources';
import { Link } from 'toolkit/chakra/link';
import * as DetailedInfo from 'ui/shared/DetailedInfo/DetailedInfo';
import { ScanKeyValue } from 'ui/shared/scan';

interface Props {
  tokenQuery: UseQueryResult<TokenInfo, ResourceError<unknown>>;
  verifiedInfoQuery: UseQueryResult<TokenVerifiedInfo, ResourceError<unknown>>;
}

const TokenMetadata = ({ tokenQuery, verifiedInfoQuery }: Props) => (
  <>
    <DetailedInfo.Group label="Token info">
      <ScanKeyValue label="Name">{ tokenQuery.data?.name || 'Unnamed token' }</ScanKeyValue>
      <ScanKeyValue label="Symbol">{ tokenQuery.data?.symbol || '—' }</ScanKeyValue>
      <ScanKeyValue label="Contract">{ tokenQuery.data?.address_hash }</ScanKeyValue>
    </DetailedInfo.Group>
    { verifiedInfoQuery.data && (
      <DetailedInfo.Group label="VERIFIED INFO">
        <ScanKeyValue label="Project">{ verifiedInfoQuery.data.projectName }</ScanKeyValue>
        <ScanKeyValue label="Description" multiRow>{ verifiedInfoQuery.data.projectDescription }</ScanKeyValue>
        <ScanKeyValue label="Sector">{ verifiedInfoQuery.data.projectSector }</ScanKeyValue>
        <ScanKeyValue label="Website">
          <Link external href={ verifiedInfoQuery.data.projectWebsite }>{ verifiedInfoQuery.data.projectWebsite }</Link>
        </ScanKeyValue>
      </DetailedInfo.Group>
    ) }
  </>
);

export default TokenMetadata;
