// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlertDialog } from './index';
import { openLayerCount } from './layers';
import { byText, focus, key, mount, press, rerender, tab, unmountAll } from './test-support';

afterEach(unmountAll);

function Harness(props: {
  tone?: 'default' | 'destructive';
  busy?: boolean;
  actionDisabled?: boolean;
  onAction?: () => void;
  onClose?: () => void;
  initial?: boolean;
}) {
  const [open, setOpen] = useState(props.initial ?? false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Opener
      </button>
      <AlertDialog
        open={open}
        onClose={() => {
          props.onClose?.();
          setOpen(false);
        }}
        title="Remove this wallet?"
        cancelLabel="Cancel"
        actionLabel="Remove"
        tone={props.tone}
        busy={props.busy}
        actionDisabled={props.actionDisabled}
        onAction={() => props.onAction?.()}
      >
        <p>You can restore it with its recovery phrase.</p>
      </AlertDialog>
    </>
  );
}

const panel = () => document.querySelector<HTMLElement>('[role="alertdialog"]');

describe('AlertDialog', () => {
  it('renders nothing while closed', () => {
    mount(<Harness />);
    expect(panel()).toBeNull();
  });

  it('opens as a labelled, described, modal alert dialog', () => {
    mount(<Harness initial />);
    const dialog = panel()!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const title = document.getElementById(dialog.getAttribute('aria-labelledby')!)!;
    expect(title.textContent).toBe('Remove this wallet?');
    const body = document.getElementById(dialog.getAttribute('aria-describedby')!)!;
    expect(body.textContent).toContain('recovery phrase');
  });

  it('puts focus on the action for the default tone and on Cancel for a destructive tone', () => {
    mount(<Harness initial />);
    expect(document.activeElement?.textContent).toBe('Remove');
    unmountAll();
    mount(<Harness initial tone="destructive" />);
    expect(document.activeElement?.textContent).toBe('Cancel');
  });

  it('draws the destructive action in the kit destructive form', () => {
    mount(<Harness initial tone="destructive" />);
    expect(byText('Remove').getAttribute('data-variant')).toBe('danger');
    unmountAll();
    mount(<Harness initial />);
    expect(byText('Remove').getAttribute('data-variant')).toBe('primary');
    expect(byText('Cancel').getAttribute('data-variant')).toBe('secondary');
  });

  it('ignores a press on the scrim', () => {
    const onClose = vi.fn();
    mount(<Harness initial onClose={onClose} />);
    press(document.querySelector('[data-overlay-scrim]')!);
    expect(onClose).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
  });

  it('closes on Escape and on Cancel, and returns focus to the opener', () => {
    mount(<Harness />);
    const opener = byText('Opener');
    focus(opener);
    press(opener);
    expect(panel()).not.toBeNull();
    key('Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener);
    press(opener);
    press(byText('Cancel'));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(openLayerCount()).toBe(0);
  });

  it('calls onAction from the action button', () => {
    const onAction = vi.fn();
    mount(<Harness initial onAction={onAction} />);
    press(byText('Remove'));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('while busy: both buttons disabled, the action in its busy form, Escape ignored', () => {
    const onClose = vi.fn();
    mount(<Harness initial busy onClose={onClose} />);
    const action = byText('Remove');
    const cancel = byText('Cancel');
    expect(action.hasAttribute('disabled')).toBe(true);
    expect(action.getAttribute('aria-busy')).toBe('true');
    expect(cancel.hasAttribute('disabled')).toBe(true);
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    rerender(<Harness initial onClose={onClose} />);
    expect(byText('Remove').hasAttribute('disabled')).toBe(false);
  });

  it('with actionDisabled: the action keeps its place and label but cannot be taken; Cancel and Escape work', () => {
    const onAction = vi.fn();
    const onClose = vi.fn();
    mount(<Harness initial actionDisabled onAction={onAction} onClose={onClose} />);
    const action = byText('Remove');
    const cancel = byText('Cancel');
    expect(action.hasAttribute('disabled')).toBe(true);
    expect(action.textContent).toBe('Remove');
    expect(cancel.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(cancel);
    key('Enter');
    press(action);
    expect(onAction).not.toHaveBeenCalled();
    key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside and hides the page behind it', () => {
    mount(<Harness initial />);
    const opener = byText('Opener');
    expect(opener.closest('[aria-hidden="true"]')).not.toBeNull();
    focus(byText('Remove'));
    key('Tab');
    expect(document.activeElement?.textContent).toBe('Cancel');
    key('Tab', { shiftKey: true });
    expect(document.activeElement?.textContent).toBe('Remove');
  });

  it('destructive confirm: starts on Cancel; Tab and Shift+Tab cycle over both buttons in document order', () => {
    mount(<Harness initial tone="destructive" />);
    const cancel = byText('Cancel');
    const action = byText('Remove');
    expect(document.activeElement).toBe(cancel);
    tab();
    expect(document.activeElement).toBe(action);
    tab();
    expect(document.activeElement).toBe(cancel);
    tab({ shiftKey: true });
    expect(document.activeElement).toBe(action);
    tab({ shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    // From nowhere (focus dropped to the page), Tab enters at the first control: Cancel.
    act(() => cancel.blur());
    tab();
    expect(document.activeElement).toBe(cancel);
    act(() => cancel.blur());
    tab({ shiftKey: true });
    expect(document.activeElement).toBe(action);
  });
});
