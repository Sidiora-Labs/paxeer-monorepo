// @vitest-environment jsdom
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import { useShellCore } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { BottomNav } from './BottomNav';
import { ShellHeader, fallbackBackTarget } from './ShellHeader';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

function Navigation({ pushed = false }: { pushed?: boolean }) {
  const shell = useShellCore();
  const adapters = useViewAdapters();
  const [value, setValue] = useState('');
  const { hold } = shell;
  useEffect(() => {
    if (value) return hold('search');
  }, [hold, value]);
  return (
    <>
      <ShellHeader
        variant={pushed ? 'pushed' : 'root-search'}
        title={pushed ? 'Token' : undefined}
        onBack={adapters.onBack}
        search={pushed ? undefined : { value, placeholder: 'Search', onChange: setValue }}
      />
      <BottomNav
        active={shell.location.tab}
        onNavigate={adapters.onNavigate}
        onRetap={shell.retap}
      />
    </>
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, '', '/wallet/');
});

async function mount(pushed = false) {
  await act(async () =>
    root.render(
      <ShellProvider config={OPEN_CONFIG} interface="phone">
        <Navigation pushed={pushed} />
      </ShellProvider>
    )
  );
}

async function shellLookFunctionalPreservesHeldInputAndNavigation() {
  await mount();
  const input = container.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error('Search is missing');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Input value is unavailable');
    setter.call(input, 'Travel');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input.value).toBe('Travel');
  const swap = container.querySelector<HTMLButtonElement>('[data-tab="swap"]');
  if (!swap) throw new Error('Swap tab is missing');
  await act(async () => swap.click());
  expect(window.location.search).toBe('');
  expect(container.querySelector('input')).toBe(input);
  expect(input.value).toBe('Travel');
  const cancel = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Cancel'
  );
  if (!cancel) throw new Error('Cancel is missing');
  await act(async () => cancel.click());
  expect(input.value).toBe('');
  await act(async () => swap.click());
  expect(window.location.search).toBe('?screen=swap');
  expect(swap.getAttribute('aria-current')).toBe('page');
}

test(
  shellLookFunctionalPreservesHeldInputAndNavigation.name,
  shellLookFunctionalPreservesHeldInputAndNavigation
);

async function shellLookFunctionalBackUsesTheColdShellParent() {
  window.history.replaceState(null, '', '/wallet/?screen=token-detail&token=pax');
  await mount(true);
  expect(window.history.state.paxportDepth).toBe(1);
  const back = container.querySelector<HTMLButtonElement>('[data-shell-back]');
  if (!back) throw new Error('Back is missing');
  await act(async () => {
    const popped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true })
    );
    back.click();
    await popped;
  });
  expect(window.location.pathname + window.location.search).toBe('/wallet/');
  expect(window.history.state.paxportDepth).toBe(0);
  expect(fallbackBackTarget('/wallet/account/history/')).toBe('/wallet/account/');
  expect(fallbackBackTarget('/wallet/surfaces/bridge/')).toBe('/wallet/?screen=discover');
  expect(fallbackBackTarget('/wallet/privacy/')).toBe('/wallet/');
}

test(
  shellLookFunctionalBackUsesTheColdShellParent.name,
  shellLookFunctionalBackUsesTheColdShellParent
);
