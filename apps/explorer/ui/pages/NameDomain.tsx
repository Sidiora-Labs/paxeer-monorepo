import { Box, Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import getErrorObjStatusCode from 'lib/errors/getErrorObjStatusCode';
import getQueryParamString from 'lib/router/getQueryParamString';
import { ENS_DOMAIN } from 'stubs/ENS';
import { Link } from 'toolkit/chakra/link';
import { Tooltip } from 'toolkit/chakra/tooltip';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import NameDomainDetails from 'ui/nameDomain/NameDomainDetails';
import NameDomainHistory from 'ui/nameDomain/NameDomainHistory';
import TextAd from 'ui/shared/ad/TextAd';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import IconSvg from 'ui/shared/IconSvg';
import PageTitle from 'ui/shared/Page/PageTitle';

const feature = config.features.nameServices;
const availableProtocols = feature.isEnabled && feature.ens.isEnabled ? feature.ens.protocols : [];

const NameDomain = () => {
  const router = useRouter();
  const domainName = getQueryParamString(router.query.name);
  const protocolId = getQueryParamString(router.query.protocol_id) || availableProtocols[0];

  const infoQuery = useApiQuery('bens:domain_info', {
    pathParams: { name: domainName },
    queryParams: {
      protocol_id: protocolId,
    },
    queryOptions: {
      placeholderData: ENS_DOMAIN,
      gcTime: 0,
    },
  });

  // The chain can be behind the browser clock. Check activity at the indexed block
  // before displaying records past their nominal expiry.
  const detail = infoQuery.data;
  const verifyExpiry = !infoQuery.isPlaceholderData && detail?.protocol?.id === 'pax' &&
    Boolean(detail.expiry_date && Date.parse(detail.expiry_date) <= Date.now());
  const activity = useApiQuery('bens:domains_lookup', {
    queryParams: { name: domainName, only_active: true, protocols: [ 'pax' ] },
    queryOptions: { enabled: verifyExpiry, gcTime: 0 },
  });

  const tabs: Array<TabItemRegular> = [
    { id: 'details', title: 'Details', component: <NameDomainDetails query={ infoQuery }/> },
    { id: 'history', title: 'History', component: <NameDomainHistory domain={ infoQuery.data }/> },
  ];

  if (infoQuery.isError || (verifyExpiry && activity.isError && activity.error.status !== 404)) {
    return (
      <>
        <PageTitle title="Name details" secondRow={ <Box overflowWrap="anywhere">{ domainName }</Box> }/>
        <p role="alert">{ getErrorObjStatusCode(infoQuery.error) === 404 ? 'Name not found.' : 'Name service is temporarily unavailable.' }</p>
      </>
    );
  }

  if (verifyExpiry) {
    const current = activity.data?.items.find(item => item.id === detail?.id);
    if (activity.isPending || activity.isFetching) {
      return <PageTitle title="Name details" secondRow="Checking activity..."/>;
    }
    if (!current || current.owner?.hash !== detail?.owner?.hash || current.registration_date !== detail?.registration_date) {
      return (
        <>
          <PageTitle title="Name details" secondRow={ <Box overflowWrap="anywhere">{ domainName }</Box> }/>
          <p role="status">{ current ? 'Registration changed. Refresh to see current records.' : 'Expired' }</p>
        </>
      );
    }
  }

  const isLoading = infoQuery.isPlaceholderData;

  const titleSecondRow = (
    <Flex
      columnGap={ 3 }
      rowGap={ 3 }
      alignItems="center"
      w="100%"
      flexWrap={{ base: 'wrap', lg: 'nowrap' }}
    >
      <EnsEntity
        domain={ isLoading ? domainName : infoQuery.data?.name ?? domainName }
        protocol={ infoQuery.data?.protocol }
        isLoading={ isLoading }
        noLink
        minW={ 0 }
        maxW={{ base: '100%', lg: infoQuery.data?.resolved_address ? 'var(--chakra-spacing-75)' : 'max-content' }}
        variant="subheading"
      />
      { infoQuery.data?.resolved_address && (
        <Flex alignItems="center" maxW="100%" columnGap={ 2 }>
          <AddressEntity
            address={ infoQuery.data?.resolved_address }
            isLoading={ isLoading }
            variant="subheading"
          />
          <Tooltip content="Lookup for related domain names">
            <Link
              flexShrink={ 0 }
              display="inline-flex"
              href={ route({
                pathname: '/name-services',
                query: { tab: 'domains', owned_by: 'true', resolved_to: 'true', address: infoQuery.data?.resolved_address?.hash },
              }) }
            >
              <IconSvg name="search" boxSize={ 5 } isLoading={ isLoading }/>
            </Link>
          </Tooltip>
        </Flex>
      ) }
    </Flex>
  );

  return (
    <>
      <TextAd mb={ 6 }/>
      <PageTitle title="Name details" secondRow={ titleSecondRow }/>
      <RoutedTabs tabs={ tabs } isLoading={ infoQuery.isPlaceholderData }/>
    </>
  );
};

export default NameDomain;
