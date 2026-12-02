// @vitest-environment jsdom
import { type ReactNode, useRef, useState } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog, Popover } from './index';
import { openLayerCount } from './layers';
import { place } from './placement';
import { byText, focus, key, mount, press, unmountAll } from './test-support';

afterEach(() => {
  vi.useRealTimers();
  unmountAll();
});

function Harness(props: {
  initial?: boolean;
  onClose?: () => void;
  width?: 320 | 'anchor';
  content?: ReactNode;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(props.initial ?? false);
  return (
    <>
      <button type="button" ref={anchor} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Network
      </button>
      <button type="button">After</button>
      <p>Page text</p>
      <Popover
        open={open}
        onClose={() => {
          props.onClose?.();
          setOpen(false);
        }}
        anchor={anchor}
        width={props.width}
        label="Networks"
      >
        {props.content ?? (
          <>
            <button type="button">Mainnet</button>
            <button type="button">Testnet</button>
          </>
        )}
      </Popover>
    </>
  );
}

const popover = () => document.querySelector<HTMLElement>('[data-overlay="popover"]');

describe('Popover', () => {
  it('opens as a dialog named by its label, moves focus in and does not hide the page', () => {
    mount(<Harness initial />);
    const panel = popover()!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-label')).toBe('Networks');
    expect(panel.hasAttribute('aria-modal')).toBe(false);
    expect(document.activeElement?.textContent).toBe('Mainnet');
    expect(byText('After').closest('[aria-hidden="true"]')).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('leaves the naming to a menu or listbox inside it', () => {
    mount(
      <Harness
        initial
        content={
          <div role="menu" aria-label="Account actions">
            <button type="button" role="menuitem">
              Lock
            </button>
          </div>
        }
      />
    );
    const panel = popover()!;
    expect(panel.hasAttribute('role')).toBe(false);
    expect(panel.hasAttribute('aria-label')).toBe(false);
  });

  it('closes on Escape and returns focus to the anchor', () => {
    mount(<Harness />);
    const anchor = byText('Network');
    focus(anchor);
    press(anchor);
    expect(popover()).not.toBeNull();
    key('Escape');
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(anchor);
    expect(openLayerCount()).toBe(0);
  });

  it('closes on a press outside; a press on the anchor toggles it once', () => {
    const onClose = vi.fn();
    mount(<Harness onClose={onClose} />);
    const anchor = byText('Network');
    press(anchor);
    expect(popover()).not.toBeNull();
    press(document.querySelector('p')!);
    expect(popover()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    press(anchor);
    expect(popover()).not.toBeNull();
    press(anchor);
    expect(popover()).toBeNull();
  });

  it('closes when Tab leaves it: forward to the control after the anchor, backward to the anchor', () => {
    mount(<Harness />);
    const anchor = byText('Network');
    press(anchor);
    focus(byText('Testnet'));
    key('Tab');
    expect(popover()).toBeNull();
    expect(document.activeElement?.textContent).toBe('After');

    press(anchor);
    expect(document.activeElement?.textContent).toBe('Mainnet');
    key('Tab', { shiftKey: true });
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(anchor);
  });

  it('closes when focus moves to an element outside it', () => {
    const onClose = vi.fn();
    mount(<Harness initial onClose={onClose} />);
    focus(byText('After'));
    expect(popover()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('places itself before it is painted, out of the page flow, and again on reopening', () => {
    let rect = { top: 100, left: 40, width: 120, height: 44 };
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          ...rect,
          bottom: rect.top + rect.height,
          right: rect.left + rect.width,
          x: rect.left,
          y: rect.top,
          toJSON: () => ({}),
        }) as DOMRect
    );
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    try {
      mount(<Harness initial />);
      const panel = popover()!;
      // First commit, no frame run yet: already visible at its final place.
      expect(panel.style.visibility).toBe('');
      expect(panel.style.getPropertyValue('translate')).toBe(`40px ${144 + 14}px`);
      const root = panel.closest<HTMLElement>('[data-overlay-root]')!;
      expect(root.className).toMatch(/\bfixed\b/);
      expect(root.className).toMatch(/\bsize-0\b/);
      key('Escape');
      rect = { top: 300, left: 200, width: 120, height: 44 };
      press(byText('Network'));
      expect(popover()!.style.getPropertyValue('translate')).toBe(`200px ${344 + 14}px`);
      expect(frames).toHaveBeenCalled();
    } finally {
      frames.mockRestore();
      spy.mockRestore();
    }
  });

  it('takes the anchor width when asked', () => {
    function Wide() {
      const anchor = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button type="button" ref={anchor}>
            Token
          </button>
          <Popover open onClose={() => {}} anchor={anchor} width="anchor" label="Tokens">
            <button type="button">PAX</button>
          </Popover>
        </>
      );
    }
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: 40,
      width: 280,
      height: 44,
      bottom: 144,
      right: 320,
      x: 40,
      y: 100,
      toJSON: () => ({}),
    } as DOMRect);
    try {
      mount(<Wide />);
      const panel = popover()!;
      expect(panel.style.width).toBe('280px');
      expect(panel.style.top).toBe('0px');
      expect(panel.style.getPropertyValue('translate')).toMatch(new RegExp(` ${144 + 14}px$`));
      expect(panel.style.visibility).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('inside a dialog: lives in the dialog layer and Escape closes only the popover', () => {
    function InDialog() {
      const anchor = useRef<HTMLButtonElement>(null);
      const [pop, setPop] = useState(false);
      const [dialogOpen, setDialogOpen] = useState(true);
      return (
        <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} title="Send">
          <button type="button" ref={anchor} onClick={() => setPop(true)}>
            Choose token
          </button>
          <Popover open={pop} onClose={() => setPop(false)} anchor={anchor} label="Tokens">
            <button type="button">PAX</button>
          </Popover>
        </Dialog>
      );
    }
    mount(<InDialog />);
    const anchor = byText('Choose token');
    focus(anchor);
    press(anchor);
    const panel = popover()!;
    const dialogLayer = document.querySelector('[role="dialog"]')!.closest('[data-overlay-root]')!;
    expect(dialogLayer.contains(panel)).toBe(true);
    expect(panel.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.activeElement?.textContent).toBe('PAX');

    key('Escape');
    expect(popover()).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.activeElement).toBe(anchor);

    // a scrim press with the popover open closes only the popover
    press(anchor);
    press(document.querySelector('[data-overlay-scrim]')!);
    expect(popover()).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    key('Escape');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('closes when a dialog opens', () => {
    function Both() {
      const anchor = useRef<HTMLButtonElement>(null);
      const [dialogOpen, setDialogOpen] = useState(false);
      const [pop, setPop] = useState(true);
      return (
        <>
          <button type="button" ref={anchor}>
            Account
          </button>
          <Popover open={pop} onClose={() => setPop(false)} anchor={anchor} label="Account">
            <button type="button" onClick={() => setDialogOpen(true)}>
              Settings
            </button>
          </Popover>
          <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} title="Settings">
            <p>Pane</p>
          </Dialog>
        </>
      );
    }
    mount(<Both />);
    press(byText('Settings'));
    expect(popover()).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('leaves at once under reduced motion', () => {
    const style = document.createElement('style');
    style.textContent = '[data-overlay="popover"] { transition-duration: 180ms; }';
    document.head.appendChild(style);
    try {
      vi.useFakeTimers();
      mount(<Harness initial />);
      key('Escape');
      expect(popover()?.getAttribute('data-state')).toBe('closed');
      act(() => vi.advanceTimersByTime(200));
      expect(popover()).toBeNull();
      unmountAll();
      document.documentElement.setAttribute('data-motion', 'reduced');
      mount(<Harness initial />);
      key('Escape');
      expect(popover()).toBeNull();
    } finally {
      style.remove();
    }
  });
});

describe('popover placement', () => {
  const base = {
    panel: { width: 320, height: 300 },
    viewport: { width: 1280, height: 640 },
    side: 'bottom' as const,
    align: 'start' as const,
    offset: 14,
    margin: 16,
  };

  it('sits below the anchor, start-aligned', () => {
    const at = place({ ...base, anchor: { top: 10, left: 100, width: 44, height: 44 } });
    expect(at).toEqual({ top: 68, left: 100, side: 'bottom', maxHeight: 640 - 54 - 14 - 16 });
  });

  it('end-aligns and shifts to keep 16 from the window edge', () => {
    const end = place({ ...base, align: 'end', anchor: { top: 10, left: 1000, width: 200, height: 44 } });
    expect(end.left).toBe(1200 - 320);
    const shifted = place({ ...base, anchor: { top: 10, left: 1100, width: 44, height: 44 } });
    expect(shifted.left).toBe(1280 - 16 - 320);
    const startEdge = place({ ...base, align: 'end', anchor: { top: 10, left: 0, width: 44, height: 44 } });
    expect(startEdge.left).toBe(16);
  });

  it('flips above when it does not fit below and there is more room above', () => {
    const at = place({ ...base, anchor: { top: 500, left: 100, width: 44, height: 44 } });
    expect(at.side).toBe('top');
    expect(at.top).toBe(500 - 14 - 300);
  });

  it('keeps its side while open and clamps instead of flipping', () => {
    const at = place({ ...base, keepSide: true, anchor: { top: 500, left: 100, width: 44, height: 44 } });
    expect(at.side).toBe('bottom');
    expect(at.top).toBe(500 + 44 + 14);
    expect(at.maxHeight).toBe(640 - 544 - 14 - 16);
  });

  it('clamps to the room left at a 640-high window and scrolls inside', () => {
    const at = place({
      ...base,
      panel: { width: 320, height: 900 },
      anchor: { top: 10, left: 100, width: 44, height: 44 },
    });
    expect(at.side).toBe('bottom');
    expect(at.maxHeight).toBe(640 - 54 - 14 - 16);
    expect(at.top + at.maxHeight).toBeLessThanOrEqual(640 - 16);
  });

  it('mirrors alignment in right-to-left writing', () => {
    const at = place({ ...base, rtl: true, anchor: { top: 10, left: 900, width: 100, height: 44 } });
    expect(at.left).toBe(1000 - 320);
  });
});
