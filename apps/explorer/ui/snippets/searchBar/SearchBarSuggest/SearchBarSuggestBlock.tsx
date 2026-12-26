import { Text, Flex, Grid, Box } from '@chakra-ui/react';
import React from 'react';

import type { ItemsProps } from './types';
import type * as multichain from 'types/client/multichainAggregator';
import type { SearchResultBlock } from 'types/client/search';

import { Tag } from 'toolkit/chakra/tag';
import * as BlockEntity from 'ui/shared/entities/block/BlockEntity';
import HashStringShortenDynamic from 'ui/shared/HashStringShortenDynamic';
import HighlightedText from 'ui/shared/search/HighlightedText';
import Time from 'ui/shared/time/Time';

import { resultLayout } from './resultLayout';

const SearchBarSuggestBlock = ({ data, searchTerm, chainInfo }: ItemsProps<SearchResultBlock | multichain.QuickSearchResultBlock>) => {
  const icon = <BlockEntity.Icon chain={ chainInfo }/>;
  const shouldHighlightHash = data.block_hash?.toLowerCase() === searchTerm.toLowerCase();
  const isFutureBlock = 'timestamp' in data && data.timestamp === undefined;
  const hasOnlyHash = data.block_number === undefined && data.block_hash !== undefined;

  if (hasOnlyHash) {
    const hash = (
      <Box
        overflow="hidden"
        whiteSpace="nowrap"
        as="mark"
        display="block"
      >
        <HashStringShortenDynamic fontFamily="mono" fontVariantNumeric="tabular-nums" hash={ data.block_hash } noTooltip/>
      </Box>
    );
    return (
      <Flex alignItems="center">
        { icon }
        { hash }
      </Flex>
    );
  }

  const blockNumber = (
    <Text
      textStyle="number"
      overflow="hidden"
      whiteSpace="nowrap"
      textOverflow="ellipsis"
    >
      <span><HighlightedText text={ data.block_number.toString() } searchTerm={ searchTerm }/></span>
    </Text>
  );
  const hash = data.block_hash && !isFutureBlock ? (
    <Text
      color="text.secondary"
      overflow="hidden"
      whiteSpace="nowrap"
      as={ shouldHighlightHash ? 'mark' : 'span' }
      display="block"
    >
      <HashStringShortenDynamic fontFamily="mono" fontVariantNumeric="tabular-nums" hash={ data.block_hash } noTooltip/>
    </Text>
  ) : null;
  const date = 'timestamp' in data && data.timestamp && !isFutureBlock ? <Time timestamp={ data.timestamp } color="text.secondary" format="lll_s"/> : undefined;
  const futureBlockText = <Text color="text.secondary">Learn estimated time for this block to be created.</Text>;
  const blockType = 'block_type' in data ? data.block_type : undefined;

  return (
    <Grid css={ resultLayout } gap={ 2 }>
      <Flex alignItems="center">
        { icon }
        { blockNumber }
      </Flex>
      <Flex columnGap={ 3 } minW={ 0 } alignItems="center">
        { blockType === 'reorg' && <Tag flexShrink={ 0 }>Reorg</Tag> }
        { blockType === 'uncle' && <Tag flexShrink={ 0 }>Uncle</Tag> }
        { isFutureBlock ? futureBlockText : hash }
      </Flex>
      { date && <Text color="text.secondary" textAlign="end">{ date }</Text> }
    </Grid>
  );
};

export default React.memo(SearchBarSuggestBlock);
