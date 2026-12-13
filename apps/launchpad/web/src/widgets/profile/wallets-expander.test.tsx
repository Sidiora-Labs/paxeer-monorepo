import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import WalletsExpander from './wallets-expander';

const links = vi.hoisted(() => vi.fn());
vi.mock('./use-private-account-query', () => ({ usePrivateAccountQuery: links }));

it('shows a dash for a held owner read and counts only known wallets', () => {
  const render = (isOwner: boolean) => renderToStaticMarkup(
    <WalletsExpander wallet={'0x' + '1'.repeat(40)} isOwner={isOwner} />
  );
  links.mockReturnValue({ owner: true, isPending: true });
  const pending = render(true);
  expect(pending).toContain('Wallet count not loaded');
  expect(pending).not.toContain('sl-skeleton');
  expect(render(false)).toMatch(/data-numeric[^>]*>1</);

  links.mockReturnValue({ owner: true, data: [{ wallet: '0x' + '2'.repeat(40), chainId: '125' }] });
  expect(render(true)).toMatch(/data-numeric[^>]*>2</);
  expect(render(false)).toMatch(/data-numeric[^>]*>1</);
});
