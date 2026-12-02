export function hasEditableFocus(element: Element | null): boolean {
  if (!element || element.closest('[inert], [hidden]')) return false;
  if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly;
  if (element instanceof HTMLInputElement) {
    return (
      !element.disabled &&
      !element.readOnly &&
      ['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(element.type)
    );
  }
  const editable = element.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

export function keyboardViewportInset(
  innerHeight: number,
  viewport: { height: number; offsetTop: number; scale: number },
  editableFocused: boolean
): number {
  if (!editableFocused || viewport.scale < 0.99 || viewport.scale > 1.01) return 0;
  return Math.max(0, Math.round(innerHeight - viewport.height - viewport.offsetTop));
}
