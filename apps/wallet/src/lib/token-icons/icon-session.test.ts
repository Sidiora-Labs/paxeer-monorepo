// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { TokenLogo } from '@/components/ui/identity';
import { tokenIconCandidates } from './icons';

async function failed_icon_candidates_are_remembered_by_address_across_mounts() {
  const token = {
    address: `0x${'a'.repeat(40)}`,
    icon_url: 'https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png',
  };
  const other = { address: `0x${'b'.repeat(40)}` };
  const container = document.createElement('div');
  document.body.append(container);
  let root = createRoot(container);
  const mount = () => root.render(createElement(TokenLogo, { token, symbol: 'XY' }));
  try {
    expect(tokenIconCandidates(token)).toHaveLength(2);
    await act(mount);
    const explorer = container.querySelector('img');
    expect(explorer?.getAttribute('src')).toBe(tokenIconCandidates(token)[0]);
    await act(() => {
      explorer!.dispatchEvent(new Event('error'));
    });
    const route = container.querySelector('img');
    expect(route?.getAttribute('src')).toBe(`/wallet/api/token-icon/${token.address}`);
    await act(() => {
      route!.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-ui="token-monogram"]')?.textContent).toBe('XY');
    await act(() => root.unmount());
    root = createRoot(container);
    await act(mount);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-ui="token-monogram"]')?.textContent).toBe('XY');
    expect(tokenIconCandidates(token)).toEqual([]);
    expect(tokenIconCandidates(other)).toEqual([`/wallet/api/token-icon/${other.address}`]);
  } finally {
    await act(() => root.unmount());
    container.remove();
  }
}

test(
  failed_icon_candidates_are_remembered_by_address_across_mounts.name,
  failed_icon_candidates_are_remembered_by_address_across_mounts
);
