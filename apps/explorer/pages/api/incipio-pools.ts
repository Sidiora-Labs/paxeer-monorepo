import type { NextApiRequest, NextApiResponse } from 'next';

import { getIncipioPoolLabelsResponse, refreshIncipioPools } from 'lib/address/incipioPoolsServer';

export default async function handler(_req: NextApiRequest, res: NextApiResponse) {
  void refreshIncipioPools();
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
  res.status(200).json({ pools: getIncipioPoolLabelsResponse() });
}
