import type { GetServerSideProps, NextPage } from 'next';
import dynamic from 'next/dynamic';
import React from 'react';

import type { Route } from 'nextjs-routes';
import type { Props } from 'nextjs/getServerSideProps/handlers';
import * as gSSP from 'nextjs/getServerSideProps/main';
import PageNextJs from 'nextjs/PageNextJs';
import detectBotRequest from 'nextjs/utils/detectBotRequest';
import fetchApi from 'nextjs/utils/fetchApi';

import config from 'configs/app';
import { MultichainProvider } from 'lib/contexts/multichain';
import dayjs from 'lib/date/dayjs';
import getQueryParamString from 'lib/router/getQueryParamString';
import { findExplorerChart, hasDailyEvm } from 'ui/stats/explorerCharts';
import { getStatsChartTitle, showServiceLine } from 'ui/stats/statsServiceLabels';
import { isPaxscanStats } from 'ui/stats/useStatsService';

const Chart = dynamic(() => import('ui/pages/Chart'), { ssr: false });

const pathname: Route['pathname'] = '/stats/[id]';

const Page: NextPage<Props<typeof pathname>> = (props: Props<typeof pathname>) => {
  return (
    <PageNextJs pathname={ pathname } query={ props.query } apiData={ props.apiData }>
      { config.features.multichain.isEnabled ? (
        <MultichainProvider chainId={ getQueryParamString(props.query?.chain_id) }>
          <Chart/>
        </MultichainProvider>
      ) : (
        <Chart/>
      ) }
    </PageNextJs>
  );
};

export default Page;

export const getServerSideProps: GetServerSideProps<Props<typeof pathname>> = async(ctx) => {
  const baseResponse = await gSSP.base<typeof pathname>(ctx);

  if ('props' in baseResponse) {
    const id = getQueryParamString(ctx.query.id);
    const chart = findExplorerChart(id, Boolean(config.apis.stats), isPaxscanStats);
    if (isPaxscanStats && !chart) {
      const history = id === 'newTxns' ? await fetchApi({ resource: 'general:stats_charts_txs' }) : undefined;
      if (!showServiceLine(id, hasDailyEvm(history))) return { notFound: true };
    }
    if (!config.apis.stats && !config.features.multichain.isEnabled && !chart) {
      return { notFound: true };
    }

    if (
      config.meta.seo.enhancedDataEnabled ||
      (config.meta.og.enhancedDataEnabled && detectBotRequest(ctx.req)?.type === 'social_preview')
    ) {
      if (chart || !config.apis.stats) {
        (await baseResponse.props).apiData = chart ?? null;
        return baseResponse;
      }
      const chartData = await fetchApi({
        resource: 'stats:line',
        pathParams: { id },
        queryParams: { from: dayjs().format('YYYY-MM-DD'), to: dayjs().format('YYYY-MM-DD') },
        timeout: 1000,
      });

      (await baseResponse.props).apiData = chartData?.info ? { ...chartData.info, title: getStatsChartTitle(chartData.info) } : null;
    }
  }

  return baseResponse;
};
