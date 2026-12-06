/** Copies text, falling back when the clipboard API is unavailable or takes too long. */
export async function copyText(value: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      const copied = await Promise.race([
        navigator.clipboard.writeText(value).then(
          () => true,
          () => false
        ),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), 1000);
        }),
      ]);
      if (copied) return true;
    }
  } catch {
    // Some browsers expose the API but refuse access before returning a promise.
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  if (typeof document === 'undefined') return false;
  const field = document.createElement('textarea');
  const focused = document.activeElement;
  try {
    field.value = value;
    field.readOnly = true;
    field.tabIndex = -1;
    field.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.append(field);
    field.select();
    field.setSelectionRange(0, value.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
