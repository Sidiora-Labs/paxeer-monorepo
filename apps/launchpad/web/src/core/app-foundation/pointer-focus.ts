export function installPointerFocus(document: Document): () => void {
  const pointer = () => document.documentElement.setAttribute('data-pointer-focus', '');
  const keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Tab') document.documentElement.removeAttribute('data-pointer-focus');
  };
  const options = { capture: true, passive: true };
  document.addEventListener('pointerdown', pointer, options);
  document.addEventListener('keydown', keyboard, options);
  return () => {
    document.removeEventListener('pointerdown', pointer, options);
    document.removeEventListener('keydown', keyboard, options);
  };
}
