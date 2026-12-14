import type { ReactNode } from 'react';
import { preload } from 'react-dom';
import { chartEntry } from '@/widgets/trading/chart-scripts';
import { CoinChartLayout } from '@/widgets/trading/token-market-layout';

export default function CoinLayout({ children }: { children: ReactNode }) {
  preload(chartEntry, { as: 'script', fetchPriority: 'high' });
  return <CoinChartLayout>{children}</CoinChartLayout>;
}
