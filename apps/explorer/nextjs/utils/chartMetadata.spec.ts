import type { GetServerSidePropsContext } from 'next';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { expect, test, vi } from 'vitest';

import { getServerSideProps } from 'pages/stats/[id]';

vi.hoisted(() => {
  vi.stubEnv('NEXT_PUBLIC_STATS_API_HOST', '');
  vi.stubEnv('NEXT_PUBLIC_SEO_ENHANCED_DATA_ENABLED', 'true');
});

test.each([ [ 'coinPrice', 'PAX price' ], [ 'newTxns', 'Daily transactions' ], [ 'unknown', undefined ] ])(
  'renders metadata for %s without a stats service', async(id, title) => {
    const req = Object.assign(new IncomingMessage(new Socket()), { cookies: {} });
    const ctx: GetServerSidePropsContext = {
      req,
      res: new ServerResponse(req),
      query: { id },
      resolvedUrl: '/stats/' + id,
    };
    const result = await getServerSideProps(ctx);
    if (!title) {
      expect(result).toEqual({ notFound: true });
      return;
    }
    if (!('props' in result)) {
      throw new Error('Missing chart props');
    }
    expect((await result.props).apiData?.title).toBe(title);
  },
);
