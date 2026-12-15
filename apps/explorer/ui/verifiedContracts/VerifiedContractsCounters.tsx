import { SimpleGrid } from '@chakra-ui/react';
import React from 'react';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import { VERIFIED_CONTRACTS_COUNTERS, VERIFIED_CONTRACTS_COUNTERS_MICROSERVICE } from 'stubs/contract';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { StatCard } from 'ui/shared/scan';

const VerifiedContractsCounters = () => {
  const multichainContext = useMultichainContext();

  const chainConfig = multichainContext?.chain.app_config || config;
  const isStatsFeatureEnabled = chainConfig.features.stats.isEnabled && Boolean(chainConfig.apis.stats);

  const countersStatsQuery = useApiQuery('stats:pages_contracts', {
    queryOptions: {
      enabled: isStatsFeatureEnabled,
      placeholderData: isStatsFeatureEnabled ? VERIFIED_CONTRACTS_COUNTERS_MICROSERVICE : undefined,
    },
  });

  const countersApiQuery = useApiQuery('general:verified_contracts_counters', {
    queryOptions: {
      enabled: !isStatsFeatureEnabled,
      placeholderData: !isStatsFeatureEnabled ? VERIFIED_CONTRACTS_COUNTERS : undefined,
    },
  });

  if (!(isStatsFeatureEnabled ? countersStatsQuery.data : countersApiQuery.data)) {
    return null;
  }

  const isLoading = isStatsFeatureEnabled ? countersStatsQuery.isPlaceholderData : countersApiQuery.isPlaceholderData;

  const contractsCount = isStatsFeatureEnabled ? countersStatsQuery.data?.total_contracts?.value : countersApiQuery.data?.smart_contracts;
  const newContractsCount = isStatsFeatureEnabled ? countersStatsQuery.data?.new_contracts_24h?.value : countersApiQuery.data?.new_smart_contracts_24h;

  const verifiedContractsCount = isStatsFeatureEnabled ?
    countersStatsQuery.data?.total_verified_contracts?.value :
    countersApiQuery.data?.verified_smart_contracts;
  const newVerifiedContractsCount = isStatsFeatureEnabled ?
    countersStatsQuery.data?.new_verified_contracts_24h?.value :
    countersApiQuery.data?.new_verified_smart_contracts_24h;

  const figure = (value: string | number | undefined) => (
    <Skeleton loading={ isLoading } w="fit-content">{ value == null ? '–' : Number(value).toLocaleString() }</Skeleton>
  );

  const verifiedLabel = chainConfig.features.stats.isEnabled ? (
    <Link data-touch-inline href={ route({
      pathname: '/stats/[id]',
      query: { id: 'verifiedContractsGrowth', ...(multichainContext?.chain.id ? { chain_id: multichainContext.chain.id } : {}) },
    }) }>
      Verified contracts
    </Link>
  ) : 'Verified contracts';

  return (
    <SimpleGrid gap={ 3 } columns={{ base: 1, md: 2, lg: 4 }}>
      <StatCard label="Total contracts" value={ figure(contractsCount) }/>
      <StatCard label={ verifiedLabel } value={ figure(verifiedContractsCount) }/>
      <StatCard label="New contracts (24h)" value={ figure(newContractsCount) }/>
      <StatCard label="New verified contracts (24h)" value={ figure(newVerifiedContractsCount) }/>
    </SimpleGrid>
  );
};

export default VerifiedContractsCounters;
