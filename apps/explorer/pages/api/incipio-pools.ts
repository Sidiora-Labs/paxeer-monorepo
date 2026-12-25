import type { NextApiRequest, NextApiResponse } from 'next';

import { getIncipioPoolLabelsResponse, isIncipioPoolsComplete, refreshIncipioPools, waitForInitialIncipioPools } from 'lib/address/incipioPoolsServer';

export default async function handler(_req: NextApiRequest, res: NextApiResponse) {
  void refreshIncipioPools();
  await waitForInitialIncipioPools();
  const complete = isIncipioPoolsComplete();
  res.setHeader('Cache-Control', complete ? 'public, max-age=60, stale-while-revalidate=120' : 'no-store');
  res.status(200).json({ pools: getIncipioPoolLabelsResponse(), complete });
}
