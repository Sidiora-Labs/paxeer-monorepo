import { HydrationBoundary, QueryClient, dehydrate, type DehydratedState } from '@tanstack/react-query';
import type { GetServerSideProps, NextPage } from 'next';
import React from 'react';

import type { Route } from 'nextjs-routes';
import type { Props } from 'nextjs/getServerSideProps/handlers';
import * as gSSP from 'nextjs/getServerSideProps/main';
import PageNextJs from 'nextjs/PageNextJs';
import detectBotRequest from 'nextjs/utils/detectBotRequest';
import fetchApi from 'nextjs/utils/fetchApi';

import config from 'configs/app';
import { getResourceKey } from 'lib/api/useApiQuery';
import getQueryParamString from 'lib/router/getQueryParamString';
import { legacyNamesEnabled } from 'lib/search/paxNames';
import { ADDRESS_REGEXP } from 'toolkit/utils/regexp';
import MultichainAddress from 'ui/multichain/address/MultichainAddress';
import Address from 'ui/pages/Address';

const pathname: Route['pathname'] = '/address/[hash]';

type PageProps = Props<typeof pathname> & { snapshot?: DehydratedState };

const Page: NextPage<PageProps> = (props: PageProps) => {
  return (
    <PageNextJs pathname={ pathname } query={ props.query } apiData={ props.apiData }>
      { config.features.multichain.isEnabled ? <MultichainAddress/> : <HydrationBoundary state={ props.snapshot }><Address/></HydrationBoundary> }
    </PageNextJs>
  );
};

export default Page;

export const getServerSideProps: GetServerSideProps<PageProps> = async(ctx) => {
  const hash = getQueryParamString(ctx.query.hash);
  if (/^0x/i.test(hash) && !ADDRESS_REGEXP.test(hash) && !hash.includes('.')) {
    return { notFound: true };
  }

  const baseResponse = await gSSP.base<typeof pathname>(ctx);
  if ('props' in baseResponse && !config.features.multichain.isEnabled && /^0x[0-9a-f]{40}$/i.test(hash)) {
    const address = await fetchApi({ resource: 'general:address', pathParams: { hash }, timeout: 500 });
    if (address) {
      const props = await baseResponse.props;
      const client = new QueryClient();
      client.setQueryData(getResourceKey('general:address', { pathParams: { hash } }), address);
      if (config.meta.og.enhancedDataEnabled && detectBotRequest(ctx.req)?.type === 'social_preview') {
        props.apiData = legacyNamesEnabled && address.ens_domain_name ? { domain_name: address.ens_domain_name } : null;
      }
      return { props: { ...props, snapshot: dehydrate(client) } };
    }
  }

  return baseResponse;
};
