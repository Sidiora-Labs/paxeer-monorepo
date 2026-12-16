import { Box, Grid } from '@chakra-ui/react';
import React from 'react';

import type { TokenInfo, TokenInstance } from 'types/api/token';

import config from 'configs/app';
import { Skeleton } from 'toolkit/chakra/skeleton';
import AppActionButton from 'ui/shared/AppActionButton/AppActionButton';
import useAppActionData from 'ui/shared/AppActionButton/useAppActionData';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import HashStringShortenDynamic from 'ui/shared/HashStringShortenDynamic';
import NftMedia from 'ui/shared/nft/NftMedia';
import { SummaryCard, SummaryItem } from 'ui/shared/scan';
import TokenNftMarketplaces from 'ui/token/TokenNftMarketplaces';

import TokenInstanceCreatorAddress from './details/TokenInstanceCreatorAddress';
import TokenInstanceMetadataInfo from './details/TokenInstanceMetadataInfo';
import TokenInstanceTransfersCount from './details/TokenInstanceTransfersCount';

interface Props {
  data?: TokenInstance;
  token?: TokenInfo;
  isLoading?: boolean;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}

const TokenInstanceDetails = ({ data, token, scrollRef, isLoading }: Props) => {
  const appActionData = useAppActionData(token?.address_hash, !isLoading);

  const handleCounterItemClick = React.useCallback(() => {
    window.setTimeout(() => {
      // cannot do scroll instantly, have to wait a little
      scrollRef?.current?.scrollIntoView({ behavior: 'smooth' });
    }, 500);
  }, [ scrollRef ]);

  if (!data || !token) {
    return null;
  }

  return (
    <Box data-token-instance-details>
      <Grid
        templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' }}
        gap={ 3 }
      >
        <SummaryCard title="Media">
          <NftMedia
            data={ data }
            isLoading={ isLoading }
            size="md"
            withFullscreen
            w="100%"
            maxW={ 'var(--chakra-spacing-62\\.5)' }
            alignSelf="center"
          />
        </SummaryCard>

        <SummaryCard title="Overview">
          { data.is_unique && data.owner && (
            <SummaryItem label={ <span title="Current owner of this token instance">Owner</span> }>
              <AddressEntity
                address={ data.owner }
                isLoading={ isLoading }
              />
            </SummaryItem>
          ) }

          <TokenInstanceCreatorAddress hash={ isLoading ? '' : token.address_hash }/>

          <SummaryItem label={ <span title="This token instance unique token ID">Token ID</span> }>
            <Box display="flex" alignItems="center" minW={ 0 } data-token-instance-id>
              <Skeleton loading={ isLoading } overflow="hidden" display="inline-block" w="100%">
                <HashStringShortenDynamic hash={ data.id }/>
              </Skeleton>
              <CopyToClipboard text={ data.id } isLoading={ isLoading }/>
            </Box>
          </SummaryItem>

          <TokenInstanceTransfersCount
            hash={ isLoading ? '' : token.address_hash }
            id={ isLoading ? '' : data.id }
            onClick={ handleCounterItemClick }
          />
        </SummaryCard>

        <SummaryCard title="Other Info">
          <SummaryItem label="Contract">
            <AddressEntity address={{ hash: token.address_hash }} isLoading={ isLoading }/>
          </SummaryItem>
          <TokenNftMarketplaces
            isLoading={ isLoading }
            hash={ token.address_hash }
            id={ data.id }
            appActionData={ appActionData }
            source="NFT item"
          />

          { (config.UI.views.nft.marketplaces.length === 0 && appActionData) && (
            <SummaryItem label="Dapp">
              <AppActionButton data={ appActionData } height={ 'var(--chakra-spacing-7\\.5)' } source="NFT item"/>
            </SummaryItem>
          ) }
        </SummaryCard>
      </Grid>

      <Box mt={ 3 }>
        <SummaryCard title="Metadata">
          <TokenInstanceMetadataInfo data={ data } isLoading={ isLoading }/>
        </SummaryCard>
      </Box>
    </Box>
  );
};

export default React.memo(TokenInstanceDetails);
