// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from './primitives';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const pointerCaptureDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'setPointerCapture'
);

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  if (!pointerCaptureDescriptor) {
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: () => undefined,
    });
  }
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  if (!pointerCaptureDescriptor) Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture');
});

async function renderSheet(onClose: () => void, closeDisabled = false, glyph?: ReactNode) {
  await act(async () => {
    root.render(
      <Sheet
        open
        onClose={onClose}
        title="Swap settings"
        closeLabel="Close swap settings"
        closeDisabled={closeDisabled}
        glyph={glyph}
      >
        Slippage
      </Sheet>
    );
  });
  const sheet = document.querySelector<HTMLDialogElement>('dialog[data-kit-panel="sheet"]')!;
  Object.defineProperty(sheet, 'clientHeight', { value: 400 });
  const handle = sheet.querySelector('[data-ui="sheet-header"]')!.parentElement!;
  const close = sheet.querySelector<HTMLButtonElement>('[data-ui="close"]')!;
  return { sheet, handle, close };
}

async function pointer(target: Element, type: string, clientY: number, timeStamp: number) {
  const event = new MouseEvent(type, { bubbles: true, clientY });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    timeStamp: { value: timeStamp },
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
}

describe('sheet close controls', () => {
  it('lets the close disc receive one click without capturing its pointer', async () => {
    const onClose = vi.fn();
    const capture = vi.spyOn(HTMLElement.prototype, 'setPointerCapture');
    const { close } = await renderSheet(onClose);
    const icon = close.querySelector('svg')!;

    await pointer(icon, 'pointerdown', 100, 1000);
    await pointer(icon, 'pointerup', 100, 1100);
    await act(async () => {
      icon.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
  });

  it.each([
    [
      'button',
      <button key="button">
        <span>Back</span>
      </button>,
    ],
    [
      'link',
      <a key="link" href="#swap">
        <span>Back</span>
      </a>,
    ],
    ['input', <input key="input" aria-label="Amount" />],
    [
      'select',
      <select key="select" aria-label="Token">
        <option>PAX</option>
      </select>,
    ],
    ['textarea', <textarea key="textarea" aria-label="Note" />],
    [
      'button role',
      <span key="role" role="button" tabIndex={0}>
        <span>Back</span>
      </span>,
    ],
    [
      'close control',
      <span key="close" data-ui="close">
        <span>Back</span>
      </span>,
    ],
  ])('does not start a drag from a header %s', async (_name, control) => {
    const onClose = vi.fn();
    const capture = vi.spyOn(HTMLElement.prototype, 'setPointerCapture');
    const { sheet, handle } = await renderSheet(onClose, false, control);
    const controlElement = sheet.querySelector('h2 [aria-hidden="true"]')!.firstElementChild!;
    const target = controlElement.firstElementChild ?? controlElement;

    await pointer(target, 'pointerdown', 100, 1000);
    await pointer(handle, 'pointermove', 340, 2000);
    expect(sheet.style.transform).toBe('');
    await pointer(handle, 'pointerup', 340, 2000);

    expect(onClose).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it.each(['grabber', 'title'])('keeps dragging from the %s to dismiss at 60 percent', async (area) => {
    const onClose = vi.fn();
    const capture = vi.spyOn(HTMLElement.prototype, 'setPointerCapture');
    const { sheet, handle } = await renderSheet(onClose);
    const target = area === 'grabber' ? handle.firstElementChild! : handle.querySelector('h2 span')!;

    await pointer(target, 'pointerdown', 100, 1000);
    expect(capture).toHaveBeenCalledExactlyOnceWith(1);
    expect(capture.mock.contexts[0]).toBe(handle);
    await pointer(handle, 'pointermove', 340, 2000);
    expect(sheet.style.transform).toBe('translateY(240px)');
    await pointer(handle, 'pointerup', 340, 2000);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sheet.style.transform).toBe('');
  });

  it.each([
    [100, 1000, false],
    [101, 1000, true],
    [80, 100, false],
    [81, 100, true],
  ])(
    'keeps the distance and velocity thresholds for %i px in %i ms',
    async (distance, elapsed, dismissed) => {
      const onClose = vi.fn();
      const { handle } = await renderSheet(onClose);

      await pointer(handle, 'pointerdown', 100, 1000);
      await pointer(handle, 'pointerup', 100 + distance, 1000 + elapsed);

      expect(onClose).toHaveBeenCalledTimes(dismissed ? 1 : 0);
    }
  );

  it('keeps a disabled close disc inert and prevents drag dismissal', async () => {
    const onClose = vi.fn();
    const capture = vi.spyOn(HTMLElement.prototype, 'setPointerCapture');
    const { close, handle } = await renderSheet(onClose, true);

    expect(close.disabled).toBe(true);
    await pointer(close, 'pointerdown', 100, 1000);
    await pointer(close, 'pointerup', 100, 1100);
    await act(async () => close.click());
    expect(onClose).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();

    await pointer(handle, 'pointerdown', 100, 2000);
    await pointer(handle, 'pointermove', 340, 3000);
    await pointer(handle, 'pointerup', 340, 3000);
    expect(onClose).not.toHaveBeenCalled();
  });
});
