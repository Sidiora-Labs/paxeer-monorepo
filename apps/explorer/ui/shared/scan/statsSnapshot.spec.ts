import { describe, expect, it } from 'vitest';

import { consensusHeight, statsRefreshDelay } from './statsSnapshot';

describe('independent stats and list snapshots', () => {
  it('uses the newer consensus height in either request order', () => {
    expect(consensusHeight('53523559', 53523617)).toBe(53523617);
    expect(consensusHeight('53523726', 53523617)).toBe(53523726);
    expect(consensusHeight(undefined, 53523617)).toBe(53523617);
    expect(consensusHeight(undefined)).toBeUndefined();
  });

  it('keeps the price refreshing even when gas timing is stale or unavailable', () => {
    expect(statsRefreshDelay(15048)).toBe(15048);
    expect(statsRefreshDelay(0)).toBe(30000);
    expect(statsRefreshDelay(-1)).toBe(30000);
    expect(statsRefreshDelay(60000)).toBe(30000);
    expect(statsRefreshDelay()).toBe(30000);
  });
});
