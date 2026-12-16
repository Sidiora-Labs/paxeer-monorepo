import { Box, Flex, chakra } from '@chakra-ui/react';
import React from 'react';

import { Heading } from 'toolkit/chakra/heading';
import { Skeleton } from 'toolkit/chakra/skeleton';
import AddressQrCode from 'ui/address/details/AddressQrCode';
import TextAd from 'ui/shared/ad/TextAd';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import ChipsRow from 'ui/shared/scan/ChipsRow';

type Props = {
  title: string;
  kind?: string;
  identifier?: string;
  identifierContent?: React.ReactNode;
  tags?: React.ReactNode;
  className?: string;
  beforeTitle?: React.ReactNode;
  afterTitle?: React.ReactNode;
  contentAfter?: React.ReactNode;
  secondRow?: React.ReactNode;
  isLoading?: boolean;
  withTextAd?: boolean;
};

const PageTitle = ({
  title, kind, identifier, identifierContent, tags, contentAfter, withTextAd, className,
  isLoading = false, afterTitle, beforeTitle, secondRow,
}: Props) => {
  return (
    <Flex className={ className } flexDir="column" rowGap={ 3 } mb={ 6 } minW={ 0 } maxW="100%" data-entity-header={ kind ? true : undefined }>
      <Flex align="center" wrap="wrap" gap={ 2 } minW={ 0 } pb="20px" borderBottomWidth="1px" borderColor="hairline">
        <Flex data-title-row align="center" wrap="wrap" gap={ 2 } minW={ 0 } maxW="100%">
          { beforeTitle }
          { kind && <Box fontSize="19px" fontWeight="bold" lineHeight="28px" color="text.muted" data-entity-kind-label>{ kind.toUpperCase() }</Box> }
          <Skeleton loading={ isLoading } minW={ 0 } maxW="100%">
            <Heading level="1" textStyle={ undefined } fontSize="19px" lineHeight="28px" fontWeight="bold" overflowWrap="anywhere">
              { title }
            </Heading>
          </Skeleton>
          { afterTitle && (
            <Box minW={ 0 } maxW="100%" fontSize={{ base: '13px', lg: '15px' }} overflowWrap="anywhere" data-title-after>
              { afterTitle }
            </Box>
          ) }
        </Flex>
        { identifier && (
          <Flex
            align="center"
            wrap={ identifierContent ? 'wrap' : 'nowrap' }
            gap={ 1 }
            minW={ 0 }
            maxW="100%"
            fontSize={{ base: '13px', lg: '15px' }}
            fontVariantNumeric="tabular-nums"
            data-entity-identifier
          >
            { identifierContent ?? (
              <>
                <Box overflowWrap="anywhere" minW={ 0 }>{ identifier }</Box>
                <CopyToClipboard text={ identifier } isLoading={ isLoading }/>
                <AddressQrCode hash={ identifier } isLoading={ isLoading }/>
              </>
            ) }
          </Flex>
        ) }
        { withTextAd && <TextAd order={{ base: -1, lg: 100 }} ml="auto" w={{ base: '100%', lg: 'auto' }}/> }
      </Flex>
      { (tags || contentAfter || secondRow) && (
        <ChipsRow actions={ contentAfter }>
          { tags && (
            <Flex gap={ 2 } wrap="wrap" align="center" data-entity-tags css={{ '& :is([data-scope="tag"], .chakra-badge)': { borderRadius: 'pill' } }}>
              { tags }
            </Flex>
          ) }
          { secondRow && (
            <Skeleton
              loading={ isLoading }
              alignItems="center"
              minH={ 8 }
              display="flex"
              flexWrap="wrap"
              gap={ 2 }
              minW={ 0 }
              maxW="100%"
              fontSize={{ base: '13px', lg: '15px' }}
              overflowWrap="anywhere"
              data-title-second-row
              _empty={{ display: 'none' }}
            >
              { secondRow }
            </Skeleton>
          ) }
        </ChipsRow>
      ) }
    </Flex>
  );
};

export default chakra(PageTitle);
