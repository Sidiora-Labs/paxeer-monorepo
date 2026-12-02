// @vitest-environment jsdom
import { useState } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './index';
import { openLayerCount } from './layers';
import { byText, focus, key, mount, press, rerender, unmountAll } from './test-support';

afterEach(() => {
  vi.useRealTimers();
  unmountAll();
});

function Harness(props: {
  initial?: boolean;
  dirty?: boolean;
  field?: boolean;
  footer?: boolean;
  hideTitle?: boolean;
  onBack?: () => void;
  onClose?: () => void;
  width?: 420 | 480 | 512;
}) {
  const [open, setOpen] = useState(props.initial ?? false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Opener
      </button>
      <Dialog
        open={open}
        onClose={() => {
          props.onClose?.();
          setOpen(false);
        }}
        title="Edit contact"
        width={props.width}
        dirty={props.dirty}
        hideTitle={props.hideTitle}
        onBack={props.onBack}
        footer={props.footer ? <button type="button">Save</button> : undefined}
      >
        <p>Body text</p>
        {props.field && <input aria-label="Name" />}
        <button type="button">Inner</button>
      </Dialog>
    </>
  );
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const alert = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const closeControl = () => dialog()!.querySelector<HTMLElement>('[data-overlay-close]')!;
const scrim = () => document.querySelector<HTMLElement>('[data-overlay="dialog"] [data-overlay-scrim]')!;

describe('Dialog', () => {
  it('opens as a modal dialog labelled by its title', () => {
    mount(<Harness initial />);
    const panel = dialog()!;
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(panel.getAttribute('aria-labelledby')!)!.textContent).toBe('Edit contact');
  });

  it('puts focus on the first field, else on the title', () => {
    mount(<Harness initial field />);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Name');
    unmountAll();
    mount(<Harness initial />);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Edit contact');
  });

  it('closes on Escape, on a scrim press and on the close control, returning focus to the opener', () => {
    mount(<Harness />);
    const opener = byText('Opener');
    for (const close of [() => key('Escape'), () => press(scrim()), () => press(closeControl())]) {
      focus(opener);
      press(opener);
      expect(dialog()).not.toBeNull();
      close();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(opener);
    }
    expect(openLayerCount()).toBe(0);
  });

  it('keeps Tab inside the panel', () => {
    mount(<Harness initial footer />);
    const panel = dialog()!;
    focus(byText('Save'));
    key('Tab');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
    key('Tab', { shiftKey: true });
    expect(document.activeElement?.textContent).toBe('Save');
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it('hides the page from assistive technology and locks its scroll without touching its overflow', () => {
    mount(<Harness initial />);
    const root = document.documentElement;
    const wheel = (target: Element) => {
      const event = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const arrow = (target: Element) => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(byText('Opener').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(root.style.overflow).toBe('');
    expect(root.style.getPropertyValue('scrollbar-gutter')).toBe('');
    expect(root.hasAttribute('data-scroll-locked')).toBe(true);
    expect(wheel(byText('Opener'))).toBe(true);
    expect(wheel(dialog()!)).toBe(true);
    expect(arrow(dialog()!)).toBe(true);
    key('Escape');
    expect(root.hasAttribute('data-scroll-locked')).toBe(false);
    expect(wheel(byText('Opener'))).toBe(false);
    expect(byText('Opener').closest('[aria-hidden="true"]')).toBeNull();
  });

  it('asks to discard when dirty: Keep editing stays, Discard closes', () => {
    const onClose = vi.fn();
    mount(<Harness initial dirty onClose={onClose} />);
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    expect(alert()).not.toBeNull();
    expect(byText('Discard changes?')).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Keep editing');
    press(byText('Keep editing'));
    expect(alert()).toBeNull();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.contains(document.activeElement)).toBe(true);

    press(scrim());
    expect(alert()).not.toBeNull();
    key('Escape');
    expect(alert()).toBeNull();
    expect(dialog()).not.toBeNull();

    press(closeControl());
    press(byText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(alert()).toBeNull();
    expect(openLayerCount()).toBe(0);
  });

  it('shows the back control only with onBack', () => {
    const onBack = vi.fn();
    mount(<Harness initial />);
    expect(dialog()!.querySelector('[aria-label="Back"]')).toBeNull();
    unmountAll();
    mount(<Harness initial onBack={onBack} />);
    press(dialog()!.querySelector('[aria-label="Back"]')!);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();
  });

  it('keeps a hidden title for assistive technology', () => {
    mount(<Harness initial hideTitle />);
    const title = document.getElementById(dialog()!.getAttribute('aria-labelledby')!)!;
    expect(title.textContent).toBe('Edit contact');
    expect(title.className).toContain('sr-only');
  });

  it('fits a 640-high window: panel capped by the window, body scrolls, header and footer stay', () => {
    mount(<Harness initial footer width={512} />);
    const panel = dialog()!;
    const positioner = panel.parentElement!;
    const header = panel.querySelector('[data-overlay-header]')!;
    const body = panel.querySelector('[data-overlay-body]')!;
    const footer = panel.querySelector('[data-overlay-footer]')!;
    expect(positioner.className).toMatch(/\bfixed\b/);
    expect(positioner.className).toMatch(/\binset-0\b/);
    expect(panel.className).toMatch(/\bflex-col\b/);
    expect(panel.className).toMatch(/max-h-\[calc\(100dvh-/);
    expect(panel.className).toMatch(/\boverflow-hidden\b/);
    expect(body.className).toMatch(/\bmin-h-0\b/);
    expect(body.className).toMatch(/\bflex-1\b/);
    expect(body.className).toMatch(/\boverflow-y-auto\b/);
    expect(header.className).toMatch(/\bshrink-0\b/);
    expect(footer.className).toMatch(/\bshrink-0\b/);
    expect(footer.textContent).toBe('Save');
  });

  it('leaves at once under reduced motion and after its exit transition otherwise', () => {
    const style = document.createElement('style');
    style.textContent = '[data-overlay-panel] { transition-duration: 220ms; }';
    document.head.appendChild(style);
    try {
      vi.useFakeTimers();
      mount(<Harness initial />);
      key('Escape');
      expect(dialog()).not.toBeNull();
      expect(dialog()!.parentElement!.getAttribute('data-state')).toBe('closed');
      act(() => vi.advanceTimersByTime(230));
      expect(dialog()).toBeNull();
      unmountAll();

      document.documentElement.setAttribute('data-motion', 'reduced');
      mount(<Harness initial />);
      key('Escape');
      expect(dialog()).toBeNull();
    } finally {
      style.remove();
    }
  });

  it('closes when the parent sets open to false', () => {
    function Controlled({ open }: { open: boolean }) {
      return (
        <Dialog open={open} onClose={() => {}} title="Edit contact">
          <p>Body</p>
        </Dialog>
      );
    }
    mount(<Controlled open />);
    expect(dialog()).not.toBeNull();
    rerender(<Controlled open={false} />);
    expect(dialog()).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
  });
});

describe('Dialog labels', () => {
  it('takes its words from labels, with English defaults for the rest', () => {
    function Labelled() {
      const [open, setOpen] = useState(true);
      return (
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          title="Edit contact"
          dirty
          onBack={() => {}}
          labels={{ close: 'Schließen', discardTitle: 'Änderungen verwerfen?' }}
        >
          <p>Body</p>
        </Dialog>
      );
    }
    mount(<Labelled />);
    const panel = document.querySelector('[role="dialog"]')!;
    expect(panel.querySelector('[aria-label="Schließen"]')).not.toBeNull();
    expect(panel.querySelector('[aria-label="Back"]')).not.toBeNull();
    key('Escape');
    expect(byText('Änderungen verwerfen?')).toBeTruthy();
    expect(byText('Keep editing')).toBeTruthy();
  });
});
