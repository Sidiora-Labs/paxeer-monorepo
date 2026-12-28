import { Box } from '@chakra-ui/react';
import { omit, upperFirst } from 'es-toolkit';
import { useRouter } from 'next/router';
import React from 'react';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import { shareLatestBlockPage } from 'lib/block/blockCounts';
import { useMultichainContext } from 'lib/contexts/multichain';
import getQueryParamString from 'lib/router/getQueryParamString';
import { liveListOptions } from 'lib/socket/useListSocket';
import { BLOCK } from 'stubs/block';
import { generateListStub } from 'stubs/utils';
import { Link } from 'toolkit/chakra/link';
import BlocksContent from 'ui/blocks/BlocksContent';
import BlocksTabSlot from 'ui/blocks/BlocksTabSlot';
import Flashblocks from 'ui/blocks/Flashblocks';
import IconSvg from 'ui/shared/IconSvg';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { ScanSectionTabs, TitleRow } from 'ui/shared/scan';

const flashblocksFeature = config.features.flashblocks;

const BlocksPageContent = () => {
  const router = useRouter();
  const context = useMultichainContext();
  const tab = getQueryParamString(router.query.tab);
  const flashblocksTabId = flashblocksFeature.isEnabled ? flashblocksFeature.name + 's' : undefined;
  const isFlashblocksTab = tab === flashblocksTabId && flashblocksTabId !== undefined;

  const blocksQuery = useQueryWithPages({
    resourceName: 'general:blocks',
    filters: { type: 'block' },
    options: {
      ...liveListOptions,
      structuralSharing: shareLatestBlockPage,
      enabled: !isFlashblocksTab,
      placeholderData: generateListStub<'general:blocks'>(BLOCK, 8, { next_page_params: {
        block_number: 8988686,
        items_count: 50,
      } }),
    },
  });

  const changeTab = React.useCallback((id: string) => {
    const query = { ...omit(router.query, [ 'page', 'next_page_params' ]), tab: id };
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true });
  }, [ router ]);

  const tabs = [
    { id: 'blocks', title: 'All' },
    flashblocksFeature.isEnabled && flashblocksTabId && { id: flashblocksTabId, title: upperFirst(flashblocksFeature.name) + 's' },
  ].filter(Boolean);

  return (
    <>
      <TitleRow kind="Blocks" icon={ <IconSvg name="block" boxSize={ 6 }/> }/>
      <BlocksTabSlot height={ isFlashblocksTab || blocksQuery.isPlaceholderData ? undefined : blocksQuery.data?.items[0]?.height }/>
      <Box mt={ 8 } mb={ 3 }>
        <ScanSectionTabs
          panelId="blocks-results"
          items={ tabs }
          value={ isFlashblocksTab ? flashblocksTabId : 'blocks' }
          onValueChange={ changeTab }
          rightSlot={ (
            <Link href={ route({ pathname: '/block/countdown' }, context) } fontSize="sm">
              <IconSvg name="hourglass" boxSize={ 4 } mr={ 1 }/>
              Block countdown
            </Link>
          ) }
        />
      </Box>
      <Box id="blocks-results" role="tabpanel" aria-label="Blocks">
        { isFlashblocksTab ? <Flashblocks/> : <BlocksContent type="block" query={ blocksQuery }/> }
      </Box>
    </>
  );
};

export default BlocksPageContent;
