import { SimpleGrid } from '@chakra-ui/react';
import React from 'react';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import { VERIFIED_CONTRACTS_COUNTERS } from 'stubs/contract';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import HistoryStart from 'ui/shared/HistoryStart';
import { StatCard } from 'ui/shared/scan';
import { isPaxscanStats } from 'ui/stats/useStatsService';

const VerifiedContractsCounters = () => {
  const multichainContext = useMultichainContext();

  const chainConfig = multichainContext?.chain.app_config || config;

  const countersApiQuery = useApiQuery('general:verified_contracts_counters', {
    queryOptions: {
      placeholderData: VERIFIED_CONTRACTS_COUNTERS,
    },
  });

  if (!countersApiQuery.data) {
    return null;
  }

  const isLoading = countersApiQuery.isPlaceholderData;

  const contractsCount = countersApiQuery.data.smart_contracts;
  const newContractsCount = countersApiQuery.data.new_smart_contracts_24h;
  const verifiedContractsCount = countersApiQuery.data.verified_smart_contracts;
  const newVerifiedContractsCount = countersApiQuery.data.new_verified_smart_contracts_24h;

  const figure = (value: string | number | undefined, historical = false) => (
    <>
      <Skeleton loading={ isLoading } w={ isLoading ? '64px' : 'fit-content' } minH="24px" aria-hidden={ isLoading }>
        { !isLoading && (value == null ? '–' : Number(value).toLocaleString()) }
      </Skeleton>
      { historical && !isLoading && value != null && <HistoryStart/> }
    </>
  );

  const verifiedLabel = chainConfig.features.stats.isEnabled && !isPaxscanStats ? (
    <Link data-touch-inline href={ route({
      pathname: '/stats/[id]',
      query: { id: 'verifiedContractsGrowth', ...(multichainContext?.chain.id ? { chain_id: multichainContext.chain.id } : {}) },
    }) }>
      Verified contracts
    </Link>
  ) : 'Verified contracts';

  return (
    <SimpleGrid gap={ 3 } columns={{ base: 1, md: 2, lg: 4 }}>
      <StatCard label="Total contracts" value={ figure(contractsCount, true) }/>
      <StatCard label={ verifiedLabel } value={ figure(verifiedContractsCount, true) }/>
      <StatCard label="New contracts (24h)" value={ figure(newContractsCount) }/>
      <StatCard label="New verified contracts (24h)" value={ figure(newVerifiedContractsCount) }/>
    </SimpleGrid>
  );
};

export default VerifiedContractsCounters;
