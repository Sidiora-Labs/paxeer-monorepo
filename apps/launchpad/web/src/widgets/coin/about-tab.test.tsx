import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import AboutTab from './about-tab';

const snapshot = vi.hoisted(() => ({
  pool: { tokenAddress: '0x1111111111111111111111111111111111111111', poolAddress: '0x2222222222222222222222222222222222222222' },
  metadata: null as { revision: number } | null,
}));

vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ data: snapshot }) }));
vi.mock('@/widgets/trading/pool-chat', () => ({ default: () => null }));
vi.mock('@/widgets/trading/token-description', () => ({ default: () => <p>Creator copy</p> }));
vi.mock('@/features/metadata-media/viewer', () => ({
  MetadataViewer: ({ descriptionShown }: { descriptionShown: boolean }) => descriptionShown ? null : <p>Creator copy</p>,
}));

it('leaves the snapshot description in the side card and keeps the metadata fallback', () => {
  const render = () => renderToStaticMarkup(<AboutTab poolAddress={snapshot.pool.poolAddress} />);
  snapshot.metadata = { revision: 1 };
  expect(render()).not.toContain('Creator copy');
  snapshot.metadata = null;
  expect(render().match(/Creator copy/g)).toHaveLength(1);
});
