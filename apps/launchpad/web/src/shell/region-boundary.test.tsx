// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { RegionBoundary } from './region-boundary';
import { clientCrash } from '@/core/app-foundation/client-crash';

vi.mock('@/core/app-foundation/client-crash', () => ({ clientCrash: vi.fn() }));

test('a failed region leaves siblings mounted and retries manually or on navigation', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container, { onCaughtError: () => {} });
  let broken = true;
  function Bar() {
    if (broken) throw new Error('bar failed');
    return <header>Ready</header>;
  }
  const render = (pathname: string) => act(() => {
    root.render(
      <>
        <RegionBoundary region="top-bar" pathname={pathname}><Bar /></RegionBoundary>
        <main>Article</main>
      </>
    );
  });
  try {
    render('/');
    expect(clientCrash).toHaveBeenCalledWith(expect.any(Error), 'top-bar');
    const article = container.querySelector('main');
    expect(article?.textContent).toBe('Article');
    broken = false;
    act(() => container.querySelector('button')!.click());
    expect(container.querySelector('header')?.textContent).toBe('Ready');
    broken = true;
    render('/');
    expect(container.querySelector('button')).toBeTruthy();
    broken = false;
    render('/docs');
    expect(container.querySelector('main')).toBe(article);
    expect(container.querySelector('header')?.textContent).toBe('Ready');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
