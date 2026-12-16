// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { copyText } from './copy-text';

const address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const writeText = vi.fn<(value: string) => Promise<void>>();
const execCommand = vi.fn<(command: string) => boolean>();
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const execDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue(undefined);
  execCommand.mockReset().mockReturnValue(true);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
});

afterEach(() => {
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
  if (execDescriptor) Object.defineProperty(document, 'execCommand', execDescriptor);
  else Reflect.deleteProperty(document, 'execCommand');
  vi.useRealTimers();
});

test('copies the exact text with the clipboard API and clears its timeout', async () => {
  expect(await copyText(address)).toBe(true);
  expect(writeText).toHaveBeenCalledWith(address);
  expect(execCommand).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test.each(['missing', 'rejecting', 'throwing'] as const)(
  '%s clipboard falls back to a selected readonly textarea and removes it',
  async (kind) => {
    if (kind === 'missing') Object.defineProperty(navigator, 'clipboard', { value: undefined });
    if (kind === 'rejecting') writeText.mockRejectedValue(new Error('Copy refused'));
    if (kind === 'throwing')
      writeText.mockImplementation(() => {
        throw new Error('Copy refused');
      });
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    execCommand.mockImplementation((command) => {
      expect(command).toBe('copy');
      const field = document.querySelector('textarea');
      expect(field?.value).toBe(address);
      expect(field?.readOnly).toBe(true);
      expect(field?.selectionStart).toBe(0);
      expect(field?.selectionEnd).toBe(address.length);
      return true;
    });
    expect(await copyText(address)).toBe(true);
    expect(execCommand).toHaveBeenCalledOnce();
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(button);
    button.remove();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  }
);

test('an unsettled clipboard falls back after 1000 ms', async () => {
  writeText.mockImplementation(() => new Promise(() => {}));
  const result = copyText(address);
  await vi.advanceTimersByTimeAsync(999);
  expect(execCommand).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBe(true);
  expect(execCommand).toHaveBeenCalledWith('copy');
  expect(document.querySelector('textarea')).toBeNull();
});

test.each(['false', 'throw', 'missing'] as const)(
  'total failure (%s) resolves false',
  async (kind) => {
    writeText.mockRejectedValue(new Error('Copy refused'));
    if (kind === 'false') execCommand.mockReturnValue(false);
    if (kind === 'throw')
      execCommand.mockImplementation(() => {
        throw new Error('Copy refused');
      });
    if (kind === 'missing') Reflect.deleteProperty(document, 'execCommand');
    expect(await copyText(address)).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  }
);
