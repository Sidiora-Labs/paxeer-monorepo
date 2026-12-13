'use client';
import { useParams } from 'next/navigation';
import { ReceiptMarket, useLaunchReceipt } from '@/widgets/create/receipt-market';
import { TokenMarketLoading } from '@/widgets/trading/token-market-layout';

export default function Loading() {
  const { address } = useParams<{ address: string }>();
  const launch = useLaunchReceipt(address ?? '');
  return launch ? <ReceiptMarket launch={launch} /> : <TokenMarketLoading />;
}
