// Helpers for the cases of this directory only.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { KonstaRoot } from '@/theme/KonstaRoot';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

export async function render(element: ReactElement): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<KonstaRoot>{element}</KonstaRoot>));
  return host;
}

export async function rerender(element: ReactElement): Promise<void> {
  await act(async () => root!.render(<KonstaRoot>{element}</KonstaRoot>));
}

export async function cleanup(): Promise<void> {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = null;
  host = null;
}

export async function key(target: Element, name: string): Promise<void> {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
    );
  });
}

export async function paste(target: Element, text: string): Promise<void> {
  await act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
      clipboardData: { getData(type: string): string };
    };
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
    target.dispatchEvent(event);
  });
}

export async function click(target: Element | null | undefined): Promise<void> {
  if (!target) throw new Error('nothing to click');
  await act(async () => (target as HTMLElement).click());
}

export function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => {
    if (button.getAttribute('aria-label') === text) return true;
    const content = button.cloneNode(true) as HTMLElement;
    for (const hidden of content.querySelectorAll('[aria-hidden="true"], .invisible'))
      hidden.remove();
    return (content.textContent ?? '').trim() === text;
  });
}

export async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}
