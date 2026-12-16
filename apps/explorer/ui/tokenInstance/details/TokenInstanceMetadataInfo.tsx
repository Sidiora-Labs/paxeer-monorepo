import { Box, Grid, GridItem } from '@chakra-ui/react';
import React from 'react';

import type { TokenInstance } from 'types/api/token';
import type { MetadataAttributes } from 'types/client/token';

import parseMetadata from 'lib/token/parseMetadata';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TruncatedText } from 'toolkit/components/truncation/TruncatedText';
import * as DetailedInfo from 'ui/shared/DetailedInfo/DetailedInfo';
import { SummaryCard } from 'ui/shared/scan';

import { useMetadataUpdateContext } from '../contexts/metadataUpdate';

interface Props {
  data?: TokenInstance;
  isLoading?: boolean;
}

interface ItemProps {
  data: MetadataAttributes;
  isLoading?: boolean;
}

const Item = ({ data, isLoading }: ItemProps) => {
  const value = (() => {
    if (data.value_type === 'URL') {
      return (
        <Link
          external
          whiteSpace="nowrap"
          display="inline-flex"
          alignItems="center"
          w="100%"
          overflow="hidden"
          href={ data.value }
          textStyle="sm"
          loading={ isLoading }
        >
          <TruncatedText text={ data.value } w="calc(100% - var(--chakra-sizes-4))" loading={ isLoading }/>
        </Link>
      );
    }

    return <TruncatedText text={ data.value } fontSize="sm" w="100%" loading={ isLoading }/>;
  })();

  return (
    <GridItem
      bgColor="bg.surface"
      borderRadius="md"
      px={ 4 }
      py={ 2 }
      display="flex"
      flexDir="column"
      alignItems="flex-start"
    >
      <TruncatedText
        text={ data.trait_type }
        textStyle="xs"
        w="100%"
        color="text.secondary"
        fontWeight="medium"
        mb={ 1 }
        loading={ isLoading }
      />
      { value }
    </GridItem>
  );
};

const TokenInstanceMetadataInfo = ({ data, isLoading: isLoadingProp }: Props) => {
  const { status: refetchStatus } = useMetadataUpdateContext() || {};

  const metadata = React.useMemo(() => parseMetadata(data?.metadata), [ data ]);

  const attributes = metadata?.attributes?.filter(attribute => attribute.value);
  if (!metadata?.name && !metadata?.description && !attributes?.length) {
    return null;
  }

  const isLoading = isLoadingProp || refetchStatus === 'WAITING_FOR_RESPONSE';

  const content = (
    <>
      <DetailedInfo.ItemDivider colSpan={ 1 }/>
      { metadata?.name && (
        <>
          <DetailedInfo.ItemLabel
            hint="NFT name"
            isLoading={ isLoading }
          >
            Name
          </DetailedInfo.ItemLabel>
          <DetailedInfo.ItemValue
            whiteSpace="normal"
            wordBreak="break-word"
          >
            <Skeleton loading={ isLoading }>
              { metadata.name }
            </Skeleton>
          </DetailedInfo.ItemValue>
        </>
      ) }
      { metadata?.description && (
        <>
          <DetailedInfo.ItemLabel
            hint="NFT description"
            isLoading={ isLoading }
          >
            Description
          </DetailedInfo.ItemLabel>
          <DetailedInfo.ItemValue
            whiteSpace="normal"
            wordBreak="break-word"
          >
            <Skeleton loading={ isLoading }>
              { metadata.description }
            </Skeleton>
          </DetailedInfo.ItemValue>
        </>
      ) }
      { attributes && attributes.length > 0 && (
        <>
          <DetailedInfo.ItemLabel
            hint="NFT attributes"
            isLoading={ isLoading }
          >
            Attributes
          </DetailedInfo.ItemLabel>
          <DetailedInfo.ItemValue overflowX="auto" role="region" aria-label="NFT attributes" tabIndex={ 0 }>
            <Grid gap={ 2 } templateColumns="repeat(auto-fill,minmax(var(--chakra-sizes-40), 1fr))" w="100%" whiteSpace="normal">
              { attributes.map((attribute, index) => <Item key={ index } data={ attribute } isLoading={ isLoading }/>) }
            </Grid>
          </DetailedInfo.ItemValue>
        </>
      ) }
    </>
  );

  return (
    <Box mt={ 3 }>
      <SummaryCard title="Metadata">{ content }</SummaryCard>
    </Box>
  );
};

export default React.memo(TokenInstanceMetadataInfo);
