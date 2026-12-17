import type { ReactNode } from 'react';
import { CoinChartLayout } from '@/widgets/trading/token-market-layout';

export default function CoinLayout({ children }: { children: ReactNode }) {
  return <CoinChartLayout>{children}</CoinChartLayout>;
}
