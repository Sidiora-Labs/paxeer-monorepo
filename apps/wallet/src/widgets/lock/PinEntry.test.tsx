// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinEntry } from './PinEntry';
import { SetPinFlow } from './SetPinFlow';
import { cleanup, key, paste, render, rerender } from './test-kit';

afterEach(cleanup);

function Harness(p: {
  length?: number;
  minLength?: number;
  error?: string | null;
  onComplete?(v: string): void;
  seen?(v: string): void;
}) {
  const [value, setValue] = useState('');
  return (
    <PinEntry
      value={value}
      onChange={(next) => {
        setValue(next);
        p.seen?.(next);
      }}
      onComplete={p.onComplete}
      length={p.length ?? 6}
      minLength={p.minLength}
      label="Enter your PIN"
      error={p.error}
    />
  );
}

const field = () => document.querySelector<HTMLElement>('[data-part=pin-field]')!;
const entered = () => /(\d+) (of \d+ )?digits entered/.exec(field().getAttribute('aria-label') ?? '')?.[1];

describe('PinEntry', () => {
  it('draws one row of dots, no cells and no caret, and marks them on an error (R43)', async () => {
    await render(<Harness error="Wrong PIN" />);
    await key(field(), '4');
    const dots = document.querySelector<HTMLElement>('[data-part=pin-dots]')!;
    expect(dots.children).toHaveLength(6);
    expect(dots.querySelectorAll('[data-filled]')).toHaveLength(1);
    expect(dots.dataset.error).toBe('true');
    expect(document.querySelector('[data-ui=pin-field], input, [data-part=pin-cell]')).toBeNull();
  });

  it('takes digits from the keyboard, ignores other keys and completes at six', async () => {
    const onComplete = vi.fn();
    await render(<Harness onComplete={onComplete} />);
    await key(field(), 'a');
    for (const digit of '59382') await key(field(), digit);
    expect(entered()).toBe('5');
    expect(onComplete).not.toHaveBeenCalled();
    await key(field(), '7');
    expect(onComplete).toHaveBeenCalledWith('593827');
    await key(field(), '1');
    expect(entered()).toBe('6');
  });

  it('removes with Backspace', async () => {
    await render(<Harness />);
    await key(field(), '5');
    await key(field(), '9');
    await key(field(), 'Backspace');
    expect(entered()).toBe('1');
  });

  it('pastes digits and completes; a paste with letters enters nothing', async () => {
    const onComplete = vi.fn();
    await render(<Harness onComplete={onComplete} />);
    await paste(field(), 'ab12');
    expect(entered()).toBe('0');
    await paste(field(), '593 827');
    expect(onComplete).toHaveBeenCalledWith('593827');
  });

  it('submits a variable length on Enter from six digits only', async () => {
    const onComplete = vi.fn();
    await render(<Harness length={12} minLength={6} onComplete={onComplete} />);
    for (const digit of '59382') await key(field(), digit);
    await key(field(), 'Enter');
    expect(onComplete).not.toHaveBeenCalled();
    for (const digit of '71') await key(field(), digit);
    await key(field(), 'Enter');
    expect(onComplete).toHaveBeenCalledWith('5938271');
  });

  it('shows the line, and the first digit after an error starts a fresh entry', async () => {
    const seen = vi.fn();
    await render(<Harness seen={seen} />);
    for (const digit of '593') await key(field(), digit);
    await rerender(<Harness seen={seen} error="Wrong PIN. Try again." />);
    expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe('Wrong PIN. Try again.');
    expect(document.querySelector('[data-shake=on]')).not.toBeNull();
    await key(field(), '4');
    expect(seen).toHaveBeenLastCalledWith('4');
  });

  it('hands back an empty value when it leaves', async () => {
    const seen = vi.fn();
    await render(<Harness seen={seen} />);
    await key(field(), '5');
    await cleanup();
    expect(seen).toHaveBeenLastCalledWith('');
  });
});

describe('SetPinFlow', () => {
  it('restarts with the mismatch line when the confirmation differs and never calls onDone', async () => {
    const onDone = vi.fn();
    await render(<SetPinFlow onDone={onDone} />);
    for (const digit of '593827') await key(field(), digit);
    expect(document.querySelector('[data-view=set-pin]')?.getAttribute('data-step')).toBe('confirm');
    for (const digit of '593828') await key(field(), digit);
    const view = document.querySelector('[data-view=set-pin]')!;
    expect(view.getAttribute('data-step')).toBe('enter');
    expect(document.querySelector('[data-part=pin-line]')?.textContent).toBe('The PINs did not match. Create it again.');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('calls onDone once with the PIN on a match', async () => {
    const onDone = vi.fn();
    await render(<SetPinFlow onDone={onDone} />);
    for (const digit of '593827') await key(field(), digit);
    for (const digit of '593827') await key(field(), digit);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith('593827');
  });
});
