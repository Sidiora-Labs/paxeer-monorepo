import { Box, Text } from '@chakra-ui/react';
import dynamic from 'next/dynamic';
import React from 'react';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';

import config from 'configs/app';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import ApiEndpoint from 'ui/apiDocs/ApiEndpoint';
import AlertWithExternalHtml from 'ui/shared/alerts/AlertWithExternalHtml';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, TitleRow } from 'ui/shared/scan';

const EthRpcApi = dynamic(() => import('ui/apiDocs/EthRpcApi'));
const GraphQL = dynamic(() => import('ui/apiDocs/GraphQL'));
const RpcApi = dynamic(() => import('ui/apiDocs/RpcApi'));
const RestApi = dynamic(() => import('ui/apiDocs/RestApi'));

const feature = config.features.apiDocs;

const ApiDocs = () => {

  const tabs: Array<TabItemRegular> = [
    { id: 'rest_api', path: '/api/v2', title: 'REST API', component: <RestApi/> },
    { id: 'eth_rpc_api', path: '/api/eth-rpc', title: 'ETH RPC API', component: <EthRpcApi/> },
    { id: 'rpc_api', path: '/api', title: 'RPC API endpoints', component: <RpcApi/> },
    { id: 'graphql_api', path: '/api/v1/graphql', title: 'GraphQL API', component: <GraphQL/> },
  ].filter(({ id }) => feature.isEnabled && feature.tabs.includes(id)).map(tab => ({
    ...tab,
    component: <DetailCard><ApiEndpoint path={ tab.path }/>{ tab.component }</DetailCard>,
  }));

  return (
    <>
      <TitleRow icon={ <IconSvg name="API" boxSize={ 6 }/> }
        kind={ config.meta.seo.enhancedDataEnabled ? `${ config.chain.name } API documentation` : 'API documentation' }
      />
      { feature.isEnabled && feature.alertMessage ? <AlertWithExternalHtml html={ feature.alertMessage } status="info" showIcon mt={ 4 }/> : null }
      <Box mt={ 8 } css={{ '& [role="tabpanel"]': { pt: 3 } }}>
        { tabs.length > 0 ? <RoutedTabs displayMode="entity" tabs={ tabs }/> : <DetailCard><Text>No API documentation available</Text></DetailCard> }
      </Box>
    </>
  );
};

export default React.memo(ApiDocs);
