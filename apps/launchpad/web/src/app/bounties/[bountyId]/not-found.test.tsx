// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import NotFound, { metadata } from './not-found';

let host: HTMLDivElement;
let root: Root | null = null;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; host.remove(); });

test('bountyNotFoundPageNamesTheBounty', async () => {
  expect(metadata.title).toBe('Bounty not found');
  root = createRoot(host);
  await act(async () => root!.render(<NotFound />));

  const headings = host.querySelectorAll('h1');
  expect(headings).toHaveLength(1);
  expect(headings[0].textContent).toBe('Bounty not found');
  expect(host.textContent).toContain("This bounty doesn't exist or isn't visible to you");
  expect(host.textContent).not.toContain('Page not found');
  expect(host.textContent).not.toContain('Go home');

  const links = Array.from(host.querySelectorAll('a'));
  const browse = links.filter(link => link.getAttribute('href') === '/bounties');
  expect(browse).toHaveLength(1);
  expect(browse[0].textContent?.trim()).toBe('Browse bounties');
  expect(links.some(link => link.getAttribute('href') === '/')).toBe(false);
});
