import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isValidElement, type ReactNode } from 'react';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { ProfileBlocks } from '@/widgets/profile/profile-view';

const stub = (name: string) => Object.assign(() => null, { displayName: name });
const leaderboard = vi.hoisted(() => ({ panel: Object.assign(() => null, { displayName: 'LeaderboardPanel' }) }));

vi.mock('@/widgets/profile/leaderboard-panel', () => ({ LeaderboardPanel: leaderboard.panel, default: leaderboard.panel }));
vi.mock('@/widgets/profile/portfolio-block', () => ({ PortfolioBlock: stub('PortfolioBlock') }));
vi.mock('@/widgets/profile/pnl-summary', () => ({ PnlSummary: stub('PnlSummary') }));
vi.mock('@/widgets/profile/top-trades', () => ({ TopTrades: stub('TopTrades') }));
vi.mock('@/widgets/profile/positions-open-closed', () => ({ PositionsOpenClosed: stub('PositionsOpenClosed') }));
vi.mock('@/widgets/profile/utility-rows', () => ({ UtilityRows: stub('UtilityRows') }));
vi.mock('@/widgets/profile/activity-tab', () => ({ ActivityTab: stub('ActivityTab') }));
vi.mock('@/widgets/profile/replies-tab', () => ({ RepliesTab: stub('RepliesTab') }));
vi.mock('@/widgets/profile/profile-view', () => ({}));

const { profileBlocks } = await import('./profile-blocks');

function elementTypes(node: ReactNode, into: unknown[] = []): unknown[] {
  if (Array.isArray(node)) { for (const child of node) elementTypes(child, into); return into; }
  if (!isValidElement(node)) return into;
  into.push(node.type);
  elementTypes((node.props as { children?: ReactNode }).children, into);
  return into;
}

describe('profile blocks', () => {
  it('profileBlocksBuildNoLeftRail', () => {
    for (const isOwner of [true, false]) {
      const blocks = profileBlocks({ wallet: '0x' + 'ab'.repeat(20), isOwner }) as unknown as Record<string, unknown>;
      expect(Object.keys(blocks).sort()).toEqual(['centerExtra', 'headerSummary', 'panels', 'placesIssueNotice', 'rightExtra']);
      expect('left' in blocks).toBe(false);
      const tree = [blocks.headerSummary, blocks.centerExtra, blocks.rightExtra, ...Object.values(blocks.panels as Record<string, ReactNode>)] as ReactNode[];
      expect(elementTypes(tree)).not.toContain(leaderboard.panel);
    }
    // The page module no longer loads the product-wide panel, and the blocks contract has no field for it.
    const source = readFileSync(fileURLToPath(new URL('./profile-blocks.tsx', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/leaderboard-panel|LeaderboardPanel/);
    const view = readFileSync(fileURLToPath(new URL('../../widgets/profile/profile-view.tsx', import.meta.url)), 'utf8');
    expect(view).not.toMatch(/^\s*left\?:/m);
    expectTypeOf<ProfileBlocks>().not.toHaveProperty('left');
  });
});
