import { DAILY_TRANSACTIONS, EXPLORER_CHARTS, findExplorerChart } from 'ui/stats/explorerCharts';
import { expect, it } from 'vitest';

import redirects from './redirects';

it('redirects the old daily total to the daily transactions chart and keeps the other chart paths', async() => {
  const routes = await redirects();
  expect(routes).toContainEqual({ source: '/stats/newTxns', destination: '/stats/dailyTransactions', permanent: true });
  for (const { id, field } of EXPLORER_CHARTS) {
    const target = routes.find(route => route.source === `/stats/${ id }`)?.destination ?? `/stats/${ id }`;
    const chart = findExplorerChart(target.slice('/stats/'.length), true, true);
    expect(chart?.field).toBe(field);
    if (id === 'newTxns') expect(chart).toBe(DAILY_TRANSACTIONS);
  }
});
