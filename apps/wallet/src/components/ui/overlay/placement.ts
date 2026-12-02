/**
 * Placement of an anchored popover: on the preferred side when it fits, else on the side with more room;
 * shifted along the edge so that it keeps `margin` from the window; its height clamped to the room left.
 */

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PlacementInput {
  anchor: Rect;
  /** Natural size of the panel (its height before any clamp). */
  panel: { width: number; height: number };
  viewport: { width: number; height: number };
  side: 'bottom' | 'top';
  align: 'start' | 'end';
  /** Gap between anchor and panel. */
  offset: number;
  /** Distance kept from the window edges. */
  margin: number;
  /** Right-to-left writing: `start` aligns right edges. */
  rtl?: boolean;
  /** Keep `side` even when the other side has more room (an open panel does not jump across its anchor). */
  keepSide?: boolean;
}

export interface Placement {
  top: number;
  left: number;
  side: 'bottom' | 'top';
  /** Height the panel may take; its content scrolls inside beyond it. */
  maxHeight: number;
}

export function place(input: PlacementInput): Placement {
  const { anchor, panel, viewport, offset, margin } = input;
  const below = viewport.height - (anchor.top + anchor.height) - offset - margin;
  const above = anchor.top - offset - margin;

  let side = input.side;
  const preferred = side === 'bottom' ? below : above;
  const other = side === 'bottom' ? above : below;
  if (!input.keepSide && panel.height > preferred && other > preferred) side = side === 'bottom' ? 'top' : 'bottom';

  const room = Math.max(0, side === 'bottom' ? below : above);
  const height = Math.min(panel.height, room);
  const top =
    side === 'bottom' ? anchor.top + anchor.height + offset : anchor.top - offset - height;

  const startAtLeft = (input.align === 'start') !== Boolean(input.rtl);
  let left = startAtLeft ? anchor.left : anchor.left + anchor.width - panel.width;
  const maxLeft = viewport.width - margin - panel.width;
  left = Math.min(left, maxLeft);
  left = Math.max(left, margin);

  return { top: Math.round(top), left: Math.round(left), side, maxHeight: Math.floor(room) };
}
