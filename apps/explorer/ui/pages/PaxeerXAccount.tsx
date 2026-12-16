import { Box, Flex, Grid, Text } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';

import type { PaxeerXCapabilities } from 'types/api/paxeerX';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import useApiQuery, { getResourceKey } from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import getQueryParamString from 'lib/router/getQueryParamString';
import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tag } from 'toolkit/chakra/tag';
import ActivityList from 'ui/paxeerX/account/ActivityList';
import AssetList from 'ui/paxeerX/account/AssetList';
import IdentityList from 'ui/paxeerX/account/IdentityList';
import { UNIFIED_ACCOUNT_PLACEHOLDER } from 'ui/paxeerX/account/placeholderData';
import { listIdentities } from 'ui/paxeerX/account/utils';
import TextAd from 'ui/shared/ad/TextAd';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import AddressIdenticon from 'ui/shared/entities/address/AddressIdenticon';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import IconSvg from 'ui/shared/IconSvg';
import type { ScanSectionTabItem } from 'ui/shared/scan';
import { ChipsRow, ScanSectionTabs, SummaryCard, SummaryItem, TitleRow } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

const feature = config.features.paxeerXLists;
const apiDocsFeature = config.features.apiDocs;

const CAPABILITY_ROWS: Array<{ key: keyof PaxeerXCapabilities; label: string; hint: string }> = [
  { key: 'addr', label: 'Account binding', hint: 'Whether this node answers the account binding precompile that spells one account four ways' },
];

// The probe answers three booleans; until it has answered, the card says nothing either way.
const capabilityLabel = (capabilities: PaxeerXCapabilities | undefined, key: keyof PaxeerXCapabilities) => {
  if (capabilities === undefined) {
    return '—';
  }

  return capabilities[key] ? 'Available' : 'Not available';
};

const PaxeerXAccountPageContent = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const chainId = useMultichainContext()?.chain.id;
  const hash = getQueryParamString(router.query.hash);
  const tab = getQueryParamString(router.query.tab);
  const cursor = getQueryParamString(router.query.cursor);
  const malformedCursor = router.query.cursor !== undefined &&
    (typeof router.query.cursor !== 'string' || cursor.length === 0 || cursor.length > 4096);
  const [ previousCursor, setPreviousCursor ] = React.useState<string | null>(null);
  const previousKey = React.useCallback((value: string) => `paxeer-x-history:${ hash.toLowerCase() }:${ value }`, [ hash ]);

  const capabilitiesQuery = useApiQuery('general:paxeer_x_capabilities', {
    queryOptions: {
      enabled: feature.isEnabled,
    },
  });

  const accountQuery = useApiQuery('general:paxeer_x_unified_account', {
    pathParams: { hash },
    queryParams: cursor ? { cursor } : undefined,
    queryOptions: {
      enabled: feature.isEnabled && router.isReady && Boolean(hash) && !malformedCursor,
      retry: false,
      placeholderData: UNIFIED_ACCOUNT_PLACEHOLDER,
    },
  });

  const navigate = React.useCallback((nextCursor: string | undefined, replace = false) => {
    const query: typeof router.query = { ...router.query, tab: 'activity' };
    if (nextCursor) {
      query.cursor = nextCursor;
    } else {
      delete query.cursor;
    }
    return router[replace ? 'replace' : 'push']({ pathname: router.pathname, query }, undefined, { shallow: true });
  }, [ router ]);

  React.useEffect(() => {
    const pageCursor = accountQuery.data?.page_cursor;
    if (!cursor && !malformedCursor && pageCursor && !accountQuery.isPlaceholderData) {
      queryClient.setQueryData(
        getResourceKey('general:paxeer_x_unified_account', { pathParams: { hash }, queryParams: { cursor: pageCursor }, chainId }),
        accountQuery.data,
      );
      router.replace({ pathname: router.pathname, query: { ...router.query, cursor: pageCursor } }, undefined, { shallow: true });
    }
  }, [ accountQuery.data, accountQuery.isPlaceholderData, chainId, cursor, hash, malformedCursor, queryClient, router ]);

  React.useEffect(() => {
    try {
      setPreviousCursor(cursor ? sessionStorage.getItem(previousKey(cursor)) : null);
    } catch {
      setPreviousCursor(null);
    }
  }, [ cursor, previousKey ]);

  const handleNextPage = React.useCallback(() => {
    const next = accountQuery.data?.next_page_params?.cursor;
    if (!next || accountQuery.isFetching) {
      return;
    }
    // Browser back/forward remains available when session storage is unavailable.
    try {
      sessionStorage.setItem(previousKey(next), cursor || accountQuery.data?.page_cursor || '');
    } catch {}
    navigate(next);
  }, [ accountQuery.data, accountQuery.isFetching, cursor, navigate, previousKey ]);

  const handleTabChange = React.useCallback((value: string) => {
    router.push({ pathname: router.pathname, query: { ...router.query, tab: value } }, undefined, { shallow: true });
  }, [ router ]);

  const handlePrevPage = React.useCallback(() => {
    if (previousCursor) {
      navigate(previousCursor);
    }
  }, [ navigate, previousCursor ]);

  const handleResetPage = React.useCallback(() => {
    navigate(accountQuery.data?.first_page_cursor);
  }, [ accountQuery.data, navigate ]);

  const handleRetry = React.useCallback(() => {
    accountQuery.refetch();
  }, [ accountQuery ]);

  const handleStartOver = React.useCallback(() => {
    navigate(undefined);
  }, [ navigate ]);

  const isLoading = !malformedCursor && (accountQuery.isPlaceholderData || accountQuery.isPending);
  const capabilities = capabilitiesQuery.data;
  const data = accountQuery.data;

  if (!feature.isEnabled) {
    return null;
  }

  const identities = data ? listIdentities(data.identities) : [];
  const latestActivity = data?.activity[0];

  const summary = data ? (
    <Grid
      data-account-details
      templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' }}
      gap={ 3 }
      mb={ 8 }
    >
      <SummaryCard title="Overview">
        <SummaryItem label={ <span title="Number of assets the account holds on the chain">Assets held</span> }>
          <Skeleton loading={ isLoading } data-field="assets-count">{ data.balances.length }</Skeleton>
        </SummaryItem>
        <SummaryItem label={ <span title="Page-local count, not the complete account history">Activity entries on this page</span> }>
          <Skeleton loading={ isLoading } data-field="activity-count">{ data.activity.length }</Skeleton>
        </SummaryItem>
        <SummaryItem label={ <span title="Number of spellings of this account the node answers for">Identities</span> }>
          <Skeleton loading={ isLoading } data-field="identities-count">{ identities.length }</Skeleton>
        </SummaryItem>
      </SummaryCard>

      <SummaryCard title="More info">
        <SummaryItem label={ <span title="The EVM address this account is bound to">Chain address</span> }>
          { data.identities.evm ? (
            <AddressEntity address={{ hash: data.identities.evm }} isLoading={ isLoading } truncation="constant" noIcon/>
          ) : (
            <Text color="text.secondary" data-field="chain-address">—</Text>
          ) }
        </SummaryItem>
        <SummaryItem label={ <span title="Time of the first entry on this page">Newest activity on this page</span> }>
          { latestActivity ? (
            <TimeWithTooltip timestamp={ latestActivity.timestamp } isLoading={ isLoading }/>
          ) : (
            <Text color="text.secondary" data-field="latest-activity">—</Text>
          ) }
        </SummaryItem>
        <SummaryItem label={ <span title="Block of the first entry on this page">Newest block on this page</span> }>
          { latestActivity ? (
            <BlockEntity number={ latestActivity.block_number } isLoading={ isLoading } truncation="none" noIcon/>
          ) : (
            <Text color="text.secondary" data-field="latest-block">—</Text>
          ) }
        </SummaryItem>
      </SummaryCard>

      <SummaryCard title="Node capabilities">
        { CAPABILITY_ROWS.map(({ key, label, hint }) => (
          <SummaryItem key={ key } label={ <span title={ hint }>{ label }</span> }>
            <Skeleton loading={ capabilitiesQuery.isPending } data-capability={ key }>
              { capabilityLabel(capabilities, key) }
            </Skeleton>
          </SummaryItem>
        )) }
      </SummaryCard>
    </Grid>
  ) : null;

  const tabs: Array<ScanSectionTabItem & { component: React.ReactNode }> = data ? [
    {
      id: 'identities',
      title: 'Identities',
      count: identities.length,
      component: capabilities && !capabilities.addr ? (
        <Box color="text.secondary" data-capability-notice="addr">The account binding precompile is not available on this node.</Box>
      ) : (
        <IdentityList identities={ data.identities } isLoading={ isLoading }/>
      ),
    },
    {
      id: 'assets',
      title: 'Assets',
      count: data.balances.length,
      component: (
        <Flex flexDir="column" rowGap={ 3 }>
          <AssetList items={ data.balances } isLoading={ isLoading }/>
        </Flex>
      ),
    },
    {
      id: 'activity',
      title: 'Activity',
      component: <ActivityList key={ data.page_cursor } items={ data.activity } isLoading={ isLoading }
        page={ data.page_number } total={ data.activity_total } hasNextPage={ Boolean(data.next_page_params) }
        canGoBackwards={ Boolean(previousCursor) } onNextPageClick={ handleNextPage }
        onPrevPageClick={ handlePrevPage }
        resetPage={ handleResetPage }/>,
    },
  ] : [];

  const activeTab = tabs.find(({ id }) => id === tab) ?? tabs[0];

  const apiEntry = apiDocsFeature.isEnabled ? (
    <Link href={ route({ pathname: '/api-docs' }) } textStyle="sm" display="inline-flex" alignItems="center" data-api-entry>
      <IconSvg name="API" boxSize={ 4 } mr={ 1 }/>
      API
    </Link>
  ) : null;

  return (
    <>
      <Box data-account-identifier>
        <TitleRow kind="Unified account" subject={ hash }
          icon={ hash ? <AddressIdenticon size={ 28 } hash={ hash }/> : undefined }
          actions={ <CopyToClipboard text={ hash } isLoading={ isLoading }/> }/>
      </Box>
      <TextAd/>
      <Box my={ 4 }>
        <ChipsRow actions={ apiEntry }>
          <Tag variant="outlined">Account</Tag>
          <Tag colorPalette="blue">Paxeer X</Tag>
        </ChipsRow>
      </Box>
      { malformedCursor || accountQuery.isError || !data ? (
        <Box role="alert">
          <Text>Unable to load this history page. Its cursor may be invalid, expired, or refer to a changed account or chain snapshot.</Text>
          <Button onClick={ handleRetry } disabled={ malformedCursor || accountQuery.isFetching }>Retry this page</Button>
          <Button onClick={ handleStartOver }>Start a new history view</Button>
        </Box>
      ) : (
        <>
          { isLoading && <Box role="status" aria-live="polite">Loading this history page…</Box> }
          { summary }
          <Flex flexDir="column" rowGap={ 3 }>
            <ScanSectionTabs
              items={ tabs.map(({ id, title, count }) => ({ id, title, count })) }
              value={ activeTab?.id ?? 'identities' }
              onValueChange={ handleTabChange }
            />
            { activeTab?.component }
          </Flex>
        </>
      ) }
    </>
  );
};

export default PaxeerXAccountPageContent;
