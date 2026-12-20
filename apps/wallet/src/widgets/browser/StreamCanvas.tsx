'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { BrowserInput, BrowserTouchPoint, BrowserViewport } from '@sidioralabs/paxeer-wallet-core/browser';
import type { BrowserMessages } from '@/lib/locale/browser-messages';

function modifiers(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  return Number(event.altKey) | Number(event.ctrlKey) << 1 | Number(event.metaKey) << 2 | Number(event.shiftKey) << 3;
}

export function StreamCanvas({ words, paused, connected, setCanvas, onInput, onResize }: {
  words: BrowserMessages;
  paused: boolean;
  connected: boolean;
  setCanvas: (canvas: HTMLCanvasElement | null) => void;
  onInput: (input: BrowserInput) => void;
  onResize: (viewport: BrowserViewport) => void;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const points = useRef(new Map<number, BrowserTouchPoint>());
  const viewport = useRef({ width: 390, height: 640, dpr: 1 });
  const [text, setText] = useState('');
  const disabled = paused || !connected;
  const latest = useRef({ disabled, onInput });
  latest.current = { disabled, onInput };
  useEffect(() => {
    setCanvas(canvas.current);
    return () => setCanvas(null);
  }, [setCanvas]);
  useEffect(() => { if (disabled) { points.current.clear(); setText(''); } }, [disabled]);
  useEffect(() => {
    const resize = () => {
      const rect = area.current?.getBoundingClientRect();
      if (!rect || rect.width < 1 || rect.height < 1) return;
      viewport.current = { width: Math.round(rect.width), height: Math.round(rect.height), dpr: window.devicePixelRatio || 1 };
      onResize(viewport.current);
    };
    resize();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    if (area.current) observer?.observe(area.current);
    window.addEventListener('resize', resize);
    return () => { observer?.disconnect(); window.removeEventListener('resize', resize); };
  }, [onResize, disabled]);
  function position(event: { clientX: number; clientY: number }) {
    const rect = canvas.current?.getBoundingClientRect();
    return {
      x: rect?.width ? (event.clientX - rect.left) * viewport.current.width / rect.width : 0,
      y: rect?.height ? (event.clientY - rect.top) * viewport.current.height / rect.height : 0,
    };
  }
  useEffect(() => {
    const element = canvas.current;
    const wheel = (event: WheelEvent) => {
      if (latest.current.disabled) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.current.height : 1;
      latest.current.onInput({ type: 'wheel', ...position(event), deltaX: event.deltaX * unit, deltaY: event.deltaY * unit, modifiers: modifiers(event) });
    };
    element?.addEventListener('wheel', wheel, { passive: false });
    return () => element?.removeEventListener('wheel', wheel);
  }, []);
  function pointer(event: PointerEvent<HTMLCanvasElement>, action: 'down' | 'move' | 'up' | 'cancel') {
    if (disabled) return;
    event.preventDefault();
    if (action === 'down') { event.currentTarget.focus(); event.currentTarget.setPointerCapture?.(event.pointerId); }
    if (event.pointerType === 'touch') {
      const point = points.current.get(event.pointerId);
      let touchAction: 'start' | 'move' | 'end' | 'cancel';
      if (action === 'down') {
        if (point || points.current.size >= 10) return;
        // Pointer IDs are unbounded; the remote page accepts ten touches with IDs up to 100.
        const used = new Set([...points.current.values()].map((item) => item.id));
        let id = 1;
        while (used.has(id)) id++;
        points.current.set(event.pointerId, { id, ...position(event), force: event.pressure });
        touchAction = 'start';
      } else {
        if (!point) return;
        if (action === 'move') {
          points.current.set(event.pointerId, { ...point, ...position(event), force: event.pressure });
          touchAction = 'move';
        } else if (action === 'cancel') {
          points.current.clear();
          touchAction = 'cancel';
        } else {
          points.current.delete(event.pointerId);
          // A reduced touch set releases one finger; end and cancel require an empty set.
          touchAction = points.current.size ? 'move' : 'end';
        }
      }
      onInput({ type: 'touch', action: touchAction,
        points: [...points.current.values()], modifiers: modifiers(event) });
    } else {
      const buttons = ['left', 'middle', 'right', 'back', 'forward'] as const;
      onInput({ type: 'pointer', action: action === 'cancel' ? 'up' : action, ...position(event),
        button: buttons[event.button] ?? 'none', buttons: event.buttons, modifiers: modifiers(event), clickCount: action === 'down' ? Math.max(1, event.detail) : 0 });
    }
    if (action === 'up' || action === 'cancel') event.currentTarget.releasePointerCapture?.(event.pointerId);
  }
  function key(event: KeyboardEvent<HTMLCanvasElement>, action: 'down' | 'up') {
    if (disabled || event.nativeEvent.isComposing || event.key === 'Unidentified') return;
    // Shift+Tab leaves the remote page so keyboard users can reach the controls.
    if (event.key === 'Tab' && event.shiftKey) return;
    event.preventDefault();
    onInput({ type: 'key', action, key: event.key, ...(event.code ? { code: event.code } : {}), repeat: event.repeat, modifiers: modifiers(event) });
  }
  return <div className="space-y-3">
    <div ref={area} className="relative h-[60dvh] min-h-64 overflow-hidden rounded-card bg-pax-card desktop:h-[65dvh]">
      <canvas ref={canvas} aria-label={words.canvas} aria-disabled={disabled} tabIndex={disabled ? -1 : 0}
        className="h-full w-full touch-none" onPointerDown={(event) => pointer(event, 'down')}
        onPointerMove={(event) => pointer(event, 'move')} onPointerUp={(event) => pointer(event, 'up')}
        onPointerCancel={(event) => pointer(event, 'cancel')}
        onKeyDown={(event) => key(event, 'down')} onKeyUp={(event) => key(event, 'up')}
        onContextMenu={(event) => event.preventDefault()} />
    </div>
    <form className="flex gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (!disabled && text) { onInput({ type: 'text', text }); setText(''); }
    }}>
      <input aria-label={words.keyboard} value={text} onChange={(event) => setText(event.target.value)} disabled={disabled}
        autoComplete="off" className="min-h-hit min-w-0 flex-1 rounded-control bg-pax-card px-3 text-pax-text" />
      <button disabled={disabled || !text} className="min-h-hit rounded-control bg-pax-card px-3 text-pax-text disabled:opacity-40">{words.sendText}</button>
    </form>
  </div>;
}
