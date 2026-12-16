import { Box, Center, Flex, SimpleGrid } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { route } from 'nextjs/routes';

import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import dayjs from 'lib/date/dayjs';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import getQueryParamString from 'lib/router/getQueryParamString';
import { Button } from 'toolkit/chakra/button';
import { Image } from 'toolkit/chakra/image';
import { Link } from 'toolkit/chakra/link';
import { ContentLoader } from 'toolkit/components/loaders/ContentLoader';
import { downloadBlob } from 'toolkit/utils/file';
import BlockCountdownTimer from 'ui/blockCountdown/BlockCountdownTimer';
import createGoogleCalendarLink from 'ui/blockCountdown/createGoogleCalendarLink';
import createIcsFileBlob from 'ui/blockCountdown/createIcsFileBlob';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, StatCard, TitleRow } from 'ui/shared/scan';
import Time from 'ui/shared/time/Time';

import CapybaraRunner from '../games/CapybaraRunner';

type Props = {
  hideCapybaraRunner?: boolean;
};

const BlockCountdown = ({ hideCapybaraRunner }: Props) => {
  const multichainContext = useMultichainContext();
  const router = useRouter();
  const height = getQueryParamString(router.query.height);

  const { data, isPending, isError, error } = useApiQuery('general:block_countdown', {
    queryParams: {
      module: 'block',
      action: 'getblockcountdown',
      blockno: height,
    },
  });

  const handleAddToAppleCalClick = React.useCallback(() => {
    if (!data?.result?.EstimateTimeInSec) {
      return;
    }
    const fileBlob = createIcsFileBlob({ blockHeight: height, date: dayjs().add(Number(data.result.EstimateTimeInSec), 's'), multichainContext });
    downloadBlob(fileBlob, `Block #${ height } creation event.ics`);
  }, [ data?.result?.EstimateTimeInSec, height, multichainContext ]);

  const handleTimerFinish = React.useCallback(() => {
    const target = route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: height } }, multichainContext);
    window.location.assign(target.startsWith('/') ? '/explorer' + target : target);
  }, [ height, multichainContext ]);

  React.useEffect(() => {
    if (!isError && !isPending && !data.result) {
      handleTimerFinish();
    }
  }, [ data?.result, handleTimerFinish, isError, isPending ]);

  if (isError) {
    throwOnResourceLoadError({ isError, error, resource: 'general:block_countdown' });
  }

  if (isPending || !data?.result) {
    return <Center h="100%"><ContentLoader/></Center>;
  }

  return (
    <>
      <TitleRow
        icon={ multichainContext?.chain ? <ChainIcon data={ multichainContext.chain }/> : <IconSvg name="hourglass" boxSize={ 6 }/> }
        kind="Block countdown"
        subject={ `#${ height.replace(/\B(?=(?:\d{3})+(?!\d))/g, ',') }` }
      />
      <Flex direction="column" mt={ 4 } gap={ 3 } overflowWrap="anywhere">
        <DetailCard>
          <Flex align="center" justify="space-between" wrap="wrap" gap={ 3 }>
            <Box color="text.secondary">
              <Box fontWeight="semibold">Estimated target date</Box>
              <Time timestamp={ dayjs().add(Number(data.result.EstimateTimeInSec), 's').valueOf() }/>
            </Box>
            <Flex gap={ 2 } flexWrap="wrap">
              <Link
                external
                variant="underlaid"
                textStyle="sm"
                px={ 2 }
                display="inline-flex"
                href={ createGoogleCalendarLink({ blockHeight: height, timeFromNow: Number(data.result.EstimateTimeInSec), multichainContext }) }
              >
                <Image src="/explorer/static/google_calendar.svg" alt="Google calendar logo" boxSize={ 5 } mr={ 2 }/>
                <span>Google</span>
              </Link>
              <Button
                variant="plain"
                px="calc(var(--chakra-spacing-2) - var(--chakra-border-widths-1))"
                size="sm"
                fontWeight="normal"
                color="link.primary"
                _hover={{ color: 'link.primary.hover' }}
                bgColor="link.underlaid.bg"
                borderWidth="var(--chakra-border-widths-1)"
                borderStyle="solid"
                borderColor="border.strong"
                display="inline-flex"
                onClick={ handleAddToAppleCalClick }
              >
                <Image src="/explorer/static/apple_calendar.svg" alt="Apple calendar logo" boxSize={ 5 }/>
                <span>Apple</span>
              </Button>
            </Flex>
          </Flex>
          { data.result.EstimateTimeInSec && (
            <BlockCountdownTimer
              value={ Math.ceil(Number(data.result.EstimateTimeInSec)) }
              onFinish={ handleTimerFinish }
            />
          ) }
        </DetailCard>
        <SimpleGrid columns={{ base: 1, lg: 2 }} gap={ 3 }>
          <StatCard label="Remaining blocks" value={ data.result.RemainingBlock }/>
          <StatCard label="Current block" value={ data.result.CurrentBlock }/>
        </SimpleGrid>
        { !hideCapybaraRunner && <CapybaraRunner/> }
      </Flex>
    </>
  );
};

export default React.memo(BlockCountdown);
