// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kitToast } from '../kit';
import { PageBar, PageBarSlot } from './PageBar';
import { PageGrid } from './PageGrid';
import { SettingsSplit } from './SettingsSplit';
import { ToastStack, TOAST_VISIBLE } from './ToastStack';
import { TwoColumn } from './TwoColumn';
import { TOAST_EXIT } from './styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
const q = (s: string) => container.querySelector(s);
const qa = (s: string) => Array.from(container.querySelectorAll(s));
/** Body-level layers (the toast stack) render outside the container. */
const bq = (s: string) => document.body.querySelector(s);
const bqa = (s: string) => Array.from(document.body.querySelectorAll(s));
async function render(node: JSX.Element) {
  await act(async () => root.render(node));
}

beforeEach(() => {
  document.documentElement.setAttribute('data-interface', 'desktop');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  document.documentElement.removeAttribute('data-motion');
});

describe('PageGrid', () => {
  it('names its layout and gives a form page its column width token', async () => {
    await render(
      <PageGrid layout="form" width={420}>
        <p />
      </PageGrid>
    );
    expect(q('[data-page-layout="form"]')).not.toBeNull();
    expect((q('[data-page-column]') as HTMLElement).style.maxWidth).toBe('var(--size-form-narrow)');
  });

  it('leaves a wide page the whole track', async () => {
    await render(
      <PageGrid layout="wide">
        <p />
      </PageGrid>
    );
    expect((q('[data-page-column]') as HTMLElement).style.maxWidth).toBe('');
  });
});

describe('TwoColumn', () => {
  it('keeps main first in the document by default', async () => {
    await render(<TwoColumn main={<p data-m="" />} side={<p data-s="" />} />);
    expect(qa('[data-column]').map((e) => e.getAttribute('data-column'))).toEqual(['main', 'side']);
  });

  it('puts the side column first in the document without moving it on screen', async () => {
    await render(<TwoColumn main={<p />} side={<p />} sideWidth={480} sideFirstInDom />);
    const columns = qa('[data-column]');
    expect(columns.map((e) => e.getAttribute('data-column'))).toEqual(['side', 'main']);
    expect(columns[0].className).toContain('lg:col-start-2');
    expect(columns[1].className).toContain('lg:col-start-1');
    expect(q('[data-side-width="480"]')).not.toBeNull();
  });
});

describe('SettingsSplit (outside the host)', () => {
  it('draws the list and the pane, marks the current section and moves with the arrow keys', async () => {
    const onSelect = vi.fn();
    await render(
      <SettingsSplit
        sections={[
          { page: 'a', label: 'A' },
          { page: 'b', label: 'B' },
        ]}
        current="b"
        onSelect={onSelect}
      >
        <p data-pane="" />
      </SettingsSplit>
    );
    expect(q('[data-pane]')).not.toBeNull();
    expect(q('[aria-current="page"]')?.getAttribute('data-settings-section')).toBe('b');
    const first = q('[data-settings-section="a"]') as HTMLButtonElement;
    first.focus();
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('data-settings-section')).toBe('b');
    await act(async () => (document.activeElement as HTMLButtonElement).click());
    expect(onSelect).toHaveBeenCalledWith('b');
  });
});

describe('PageBar', () => {
  it('draws the newest bar in the slot under the header', async () => {
    await render(
      <>
        <PageBarSlot />
        <PageBar tone="warning">first</PageBar>
        <PageBar tone="destructive" action={{ label: 'Retry', onPress: () => undefined }}>
          second
        </PageBar>
      </>
    );
    const bars = qa('[data-page-bar]');
    expect(bars).toHaveLength(1);
    expect(bars[0].textContent).toContain('second');
    expect(bars[0].getAttribute('role')).toBe('alert');
    expect(bars[0].parentElement?.hasAttribute('data-page-bar-slot')).toBe(true);
  });
});

describe('ToastStack', () => {
  it('takes the shell toasts on the desktop, shows only the newest and lets it go after its time', async () => {
    vi.useFakeTimers();
    await render(<ToastStack />);
    await act(async () => {
      for (let i = 0; i < 4; i += 1)
        kitToast({ title: `t${i}`, variant: i === 0 ? 'destructive' : 'success' });
    });
    const toasts = bqa('[data-toast]');
    expect(TOAST_VISIBLE).toBe(1);
    expect(toasts).toHaveLength(TOAST_VISIBLE);
    expect(toasts[0].textContent).toContain('t3');
    expect(bq('[data-toast-stack]')?.getAttribute('aria-label')).toBe('Notifications');
    expect(bq('body > [data-toast-stack][data-overlay-keep]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(bqa('[data-toast]')).toHaveLength(0);
  });

  it('draws a toast as a polite status with no focusable control, even when a caller passes an action', async () => {
    vi.useFakeTimers();
    const onPress = vi.fn();
    await render(<ToastStack />);
    await act(async () => {
      kitToast({ title: 'Saved', variant: 'destructive', action: { label: 'Undo', onPress } });
    });
    const toast = bq('[data-toast]') as HTMLElement;
    expect(toast.getAttribute('role')).toBe('status');
    expect(toast.getAttribute('aria-live')).toBe('polite');
    expect(bq('[data-toast-error][aria-live="assertive"]')?.textContent).toBe('Saved');
    expect(bq('[data-toast-stack]')?.querySelectorAll('button, a, input, [tabindex]')).toHaveLength(
      0
    );
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(bqa('[data-toast]')).toHaveLength(0);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('holds the timer while the pointer rests on the stack', async () => {
    vi.useFakeTimers();
    await render(<ToastStack />);
    await act(async () => {
      kitToast({ title: 'Contact added', variant: 'success' });
    });
    const stack = bq('[data-toast-stack]') as HTMLElement;
    await act(async () => {
      vi.advanceTimersByTime(1000);
      stack.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(bqa('[data-toast]')).toHaveLength(1);
    await act(async () => {
      stack.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(bqa('[data-toast]')).toHaveLength(0);
  });
});

async function desktopToastLeavesWithMotionBelowTheHeader() {
  vi.useFakeTimers();
  await render(<ToastStack />);
  await act(async () => {
    kitToast({ title: 'Copied' });
  });
  const stack = bq('[data-toast-stack]') as HTMLElement;
  expect(stack.style.top).toBe('calc(var(--size-desktop-header) + var(--space-4))');
  const toast = bq('[data-toast]') as HTMLElement;
  expect(toast.classList.contains('rounded-card')).toBe(true);
  expect(toast.classList.contains('animate-toast-enter')).toBe(true);
  await act(async () => {
    vi.advanceTimersByTime(2000);
  });
  expect(toast.dataset.state).toBe('closed');
  expect(toast.classList.contains(TOAST_EXIT)).toBe(true);
  await act(async () => {
    vi.advanceTimersByTime(199);
  });
  expect(bq('[data-toast]')).toBe(toast);
  await act(async () => {
    vi.advanceTimersByTime(1);
  });
  expect(bq('[data-toast]')).toBeNull();
}
it(desktopToastLeavesWithMotionBelowTheHeader.name, desktopToastLeavesWithMotionBelowTheHeader);

async function desktopToastReducedMotionRemovesItWithoutAnExitWait() {
  document.documentElement.setAttribute('data-motion', 'reduced');
  vi.useFakeTimers();
  await render(<ToastStack />);
  await act(async () => {
    kitToast({ title: 'Copied' });
  });
  expect(bq('[data-toast]')?.classList.contains('animate-toast-enter')).toBe(false);
  await act(async () => {
    vi.advanceTimersByTime(2000);
  });
  expect(bq('[data-toast]')).toBeNull();
}
it(
  desktopToastReducedMotionRemovesItWithoutAnExitWait.name,
  desktopToastReducedMotionRemovesItWithoutAnExitWait
);

async function desktopSettingsRovesThroughSectionsAndReturnsTabToTheSelection() {
  await render(
    <SettingsSplit
      sections={[
        { page: 'a', label: 'A' },
        { page: 'b', label: 'B' },
        { page: 'c', label: 'C' },
      ]}
      current="b"
      onSelect={() => {}}
      search={<input aria-label="Find settings" />}
    >
      <button data-pane-control="">Pane action</button>
    </SettingsSplit>
  );
  const sections = qa('[data-settings-section]') as HTMLButtonElement[];
  expect(sections.map((section) => section.tabIndex)).toEqual([-1, 0, -1]);
  await act(async () => sections[1].focus());
  for (const [key, index] of [
    ['End', 2],
    ['Home', 0],
    ['ArrowDown', 1],
    ['ArrowUp', 0],
  ] as const) {
    await act(async () =>
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    );
    expect(document.activeElement).toBe(sections[index]);
    expect(sections.filter((section) => section.tabIndex === 0)).toEqual([sections[index]]);
  }
  await act(async () => (q('[data-pane-control]') as HTMLButtonElement).focus());
  expect(sections.map((section) => section.tabIndex)).toEqual([-1, 0, -1]);
  expect(q('[data-settings-split]')?.className).toContain(
    'lg:grid-cols-[var(--settings-list)_minmax(0,1fr)]'
  );
}
it(
  desktopSettingsRovesThroughSectionsAndReturnsTabToTheSelection.name,
  desktopSettingsRovesThroughSectionsAndReturnsTabToTheSelection
);
