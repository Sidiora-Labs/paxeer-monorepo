import { NextRequest } from 'next/server';
import { proxyMarketGet } from '@/app/api/market/upstream';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const resolvedParams = await params;
  return proxyMarketGet(request, {
    path: resolvedParams.path,
    maxSegments: 3,
    kind: 'history',
  });
}
