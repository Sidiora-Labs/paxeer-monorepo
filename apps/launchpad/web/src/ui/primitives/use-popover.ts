'use client';

import { surfaceToken } from '@/core/app-foundation/surface-token';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

export interface PopoverPosition {
  top: number;
  left: number;
  minWidth: number;
}

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface SizeWatch {
  track(layer: Element, anchor: Element | null): void;
  stop(): void;
}

function entrySize(entry: ResizeObserverEntry): string {
  const box = entry.borderBoxSize?.[0];
  return box
    ? `${box.inlineSize}x${box.blockSize}`
    : `${entry.contentRect.width}x${entry.contentRect.height}`;
}

/**
 * Observes the layer and its anchor. A notification only records sizes: when one changed, the
 * measure runs in the next frame, outside the observer callback, so moving the layer never
 * feeds a new size back into the delivery that caused it. Repeated sizes measure nothing.
 */
function sizeWatch(onResize: () => void): SizeWatch {
  const sizes = new WeakMap<Element, string>();
  const watched = new Set<Element>();
  let frame = 0;
  const observer = new ResizeObserver((entries) => {
    let changed = false;
    for (const entry of entries) {
      const size = entrySize(entry);
      if (sizes.get(entry.target) === size) continue;
      sizes.set(entry.target, size);
      changed = true;
    }
    if (!changed || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      onResize();
    });
  });
  return {
    track(layer, anchor) {
      const next = new Set<Element>(anchor ? [layer, anchor] : [layer]);
      for (const target of watched) {
        if (next.has(target)) continue;
        observer.unobserve(target);
        watched.delete(target);
      }
      for (const target of next) {
        if (watched.has(target)) continue;
        observer.observe(target);
        watched.add(target);
      }
    },
    stop() {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      observer.disconnect();
      watched.clear();
    },
  };
}

/** Anchors portalled layers. Fixed layers flip to fit the viewport; absolute layers move with their trigger. */
export function usePopoverPosition(
  anchorRef: RefObject<HTMLElement | null>,
  layerRef: RefObject<HTMLElement | null>,
  open: boolean,
  align: 'start' | 'end' | 'center' = 'start',
  offset?: number,
  popover: 'manual' | 'hint' | 'auto' = 'manual',
  strategy: 'fixed' | 'absolute' = 'fixed'
): PopoverPosition | null {
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  const measure = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const layer = layerRef.current;
    if (layer instanceof HTMLDialogElement) {
      if (!layer.open) layer.showModal();
    } else if (layer && typeof layer.showPopover === 'function') {
      layer.classList.add('sl-popover');
      layer.setAttribute('popover', popover);
      if (!layer.matches(':popover-open')) Reflect.apply(layer.showPopover, layer, [{ source: anchor }]);
    }
    const gutter = surfaceToken('--sl-viewport-gutter');
    const gap = offset ?? surfaceToken('--sl-popover-gap');
    const layerWidth = layer?.offsetWidth ?? rect.width;
    const layerHeight = layer?.offsetHeight ?? 0;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    let left =
      align === 'end'
        ? rect.right - layerWidth
        : align === 'center'
          ? rect.left + rect.width / 2 - layerWidth / 2
          : rect.left;
    left = Math.max(gutter, Math.min(left, viewportW - layerWidth - gutter));
    let top = rect.bottom + gap;
    if (strategy === 'fixed') {
      if (
        layerHeight &&
        top + layerHeight > viewportH - gutter &&
        rect.top - gap - layerHeight > gutter
      ) {
        top = rect.top - gap - layerHeight;
      }
      top = Math.max(gutter, Math.min(top, viewportH - layerHeight - gutter));
    }
    if (strategy === 'absolute') {
      top += window.scrollY;
      left += window.scrollX;
    }
    setPosition((current) =>
      current?.top === top && current.left === left && current.minWidth === rect.width
        ? current
        : { top, left, minWidth: rect.width }
    );
  }, [anchorRef, layerRef, align, offset, popover, strategy]);

  const latestMeasure = useRef(measure);
  const watch = useRef<SizeWatch | null>(null);

  // Every commit re-measures, and the layer and anchor joining or changing are observed by one
  // observer that lives as long as the layer is open.
  useIsoLayoutEffect(() => {
    latestMeasure.current = measure;
    if (!open) return;
    measure();
    const layer = layerRef.current;
    if (!layer || typeof ResizeObserver === 'undefined') return;
    watch.current ??= sizeWatch(() => latestMeasure.current());
    watch.current.track(layer, anchorRef.current);
  });

  useIsoLayoutEffect(() => {
    if (!open) return;
    return () => {
      watch.current?.stop();
      watch.current = null;
    };
  }, [open]);

  useIsoLayoutEffect(() => {
    if (!open) {
      const layer = layerRef.current;
      if (layer instanceof HTMLDialogElement && layer.open) layer.close();
      else if (layer && typeof layer.hidePopover === 'function' && layer.matches(':popover-open'))
        layer.hidePopover();
      setPosition(null);
      return;
    }
    measure();
    const onChange = () => flushSync(measure);
    const onScroll = () => {
      if (!(layerRef.current instanceof HTMLDialogElement)) onChange();
    };
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, measure, layerRef]);

  return position;
}

export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  return mounted;
}

/** Closes when a pointer event lands outside both refs, or on Escape. */
export function useDismiss(
  open: boolean,
  onDismiss: () => void,
  refs: Array<RefObject<HTMLElement | null>>
) {
  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (refs.some((ref) => ref.current?.contains(target))) return;
      onDismiss();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onDismiss();
        refs[0]?.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onDismiss, refs]);
}

let idCounter = 0;
export function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}
