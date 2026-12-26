import { Box } from '@chakra-ui/react';
import React from 'react';

import { publicClient } from 'lib/web3/client';
import { BLOCK } from 'stubs/block';

import consecutiveBlocks from '../consecutiveBlocks';
import { HomeEmpty } from '../HomeRow';
import LatestBlocksItem from '../LatestBlocksItem';
import LatestBlocksFallback from './LatestBlocksFallback';
import { useHomeRpcDataContext } from './rpcDataContext';

interface Props {
  maxNum: number;
}

const LatestBlocksDegraded = ({ maxNum }: Props) => {

  const { blocks, isError, isLoading, enable } = useHomeRpcDataContext();

  React.useEffect(() => {
    enable(true, 'latest-blocks');
    return () => {
      enable(false, 'latest-blocks');
    };
  }, [ enable ]);

  if (isError || !publicClient) {
    return <LatestBlocksFallback/>;
  }

  const items = isLoading ? Array(maxNum).fill(BLOCK) : consecutiveBlocks(blocks.slice(0, maxNum));

  if (items.length === 0) {
    return <HomeEmpty>No latest blocks found.</HomeEmpty>;
  }

  return (
    <Box>
      { items.map((block, index) => <LatestBlocksItem key={ block.height + (isLoading ? String(index) : '') } block={ block } isLoading={ isLoading }/>) }
    </Box>
  );
};

export default React.memo(LatestBlocksDegraded);
