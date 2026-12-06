import { withPlatformSecret, type PaxeerNativePlugin } from './bridge';

export const RESUME_LOCK_MS = 30_000;

export interface ResumeLockOptions {
  /** Null unless a device wallet is unlocked; changes on account switches and locks. */
  session(): number | null;
  unlock(secret: Uint8Array, session: number): Promise<void>;
  lock(): void | Promise<void>;
  cover(): () => void;
  reason(): string;
}

export async function startResumeLock(plugin: PaxeerNativePlugin, options: ResumeLockOptions) {
  let stopped = false;
  let pending: Promise<void> | null = null;
  let uncover: (() => void) | undefined;
  const handle = await plugin.addListener('appResumed', ({ backgroundMs }) => {
    if (stopped) return;
    if (pending) return pending;
    const session = options.session();
    if (session === null || (Number.isFinite(backgroundMs) && backgroundMs < RESUME_LOCK_MS))
      return;
    uncover = options.cover();
    pending = (async () => {
      try {
        await withPlatformSecret(plugin, options.reason(), async (secret) => {
          if (stopped || options.session() !== session) return;
          await options.unlock(secret, session);
        });
      } catch {
        // The native prompt reports AUTH_FAILED after three failed biometric attempts.
        // Reopening it here would give another three attempts.
        await options.lock();
      }
      uncover?.();
      uncover = undefined;
    })().finally(() => {
      pending = null;
    });
    return pending;
  });
  try {
    await plugin.resumeLock.configure({ afterMs: RESUME_LOCK_MS });
  } catch (error) {
    stopped = true;
    await handle.remove();
    throw error;
  }
  let removing: Promise<void> | undefined;
  return () =>
    (removing ??= (async () => {
      stopped = true;
      if (pending) await options.lock();
      await handle.remove();
      uncover?.();
      uncover = undefined;
    })());
}

/** The modal covers pixels and makes the page inert while the native prompt is open. */
export function coverWallet(document: Document, label: string): () => void {
  const dialog = document.createElement('dialog');
  const previous = document.activeElement as HTMLElement | null;
  dialog.dataset.nativeResumeCover = '';
  dialog.setAttribute('aria-label', label);
  dialog.setAttribute('aria-modal', 'true');
  dialog.textContent = label;
  dialog.style.cssText =
    'position:fixed;inset:0;margin:0;width:100vw;height:100dvh;max-width:none;max-height:none;padding:2rem;border:0;background:var(--color-surface-page,Canvas);color:var(--color-text-primary,CanvasText);z-index:2147483647;';
  const cancel = (event: Event) => event.preventDefault();
  dialog.addEventListener('cancel', cancel);
  const siblings = Array.from(document.body.children)
    .filter((element): element is HTMLElement => element instanceof HTMLElement)
    .map((element) => ({ element, inert: element.inert }));
  for (const { element } of siblings) element.inert = true;
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  return () => {
    dialog.removeEventListener('cancel', cancel);
    dialog.remove();
    for (const { element, inert } of siblings) element.inert = inert;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  };
}
