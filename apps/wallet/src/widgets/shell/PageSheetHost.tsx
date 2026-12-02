'use client';

/**
 * Up to two sheets over the tab stack, each over its own scrim. A sheet draws on the raised
 * surface with the sheet's top radius, a grabber and a 44 header; its height follows its content
 * up to the standard limit. Settings and Send take the full height below the safe area. The page
 * behind is never scaled or rounded. A drag down from the band, a tap on the scrim, the close
 * control or Escape (ShellLayout) dismiss the sheet, unless a flow holds the shell.
 */
import {
  AnimatePresence,
  motion,
  useDragControls,
  useReducedMotionConfig,
  type PanInfo,
} from 'framer-motion';
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ShellHeader } from '@/components/nav/ShellHeader';
import type { ShellRouteName } from '@/domains/shell';
import type { HeaderConfig } from './context';
import { defaultHeader, Frame } from './ShellFrame';
import { CHROME, KitGrabber, shellMotion } from './kit';
import type { SheetFrame } from './navigator';
import { useShellChrome, useShellCore } from './useShell';
import { useKeyboardInset } from './useKeyboardInset';

export const SHEET_DISMISS_OFFSET = 120;
export const SHEET_DISMISS_VELOCITY = 800;

/** Sheets that take the full height below the safe area (page sheets with pushed pages). */
export const FULL_HEIGHT_SHEETS: ReadonlySet<ShellRouteName> = new Set<ShellRouteName>([
  'settings',
  'send',
]);

export function sheetDragDismisses(offsetY: number, velocityY: number): boolean {
  return offsetY > SHEET_DISMISS_OFFSET || velocityY > SHEET_DISMISS_VELOCITY;
}

/** Whether a sheet may be dragged or tapped away: never while a flow holds the shell. */
export function sheetDismissible(holds: readonly string[]): boolean {
  return holds.length === 0;
}

export function isFullHeightSheet(sheet: readonly SheetFrame[]): boolean {
  return sheet.some((frame) => FULL_HEIGHT_SHEETS.has(frame.route.name));
}

/**
 * The content height of a frame's scroll container, in px: its in-flow children plus its padding. The
 * bottom padding carries the pinned band's room, so a fitted sheet counts the band.
 */
export function contentHeight(scroll: HTMLElement): number {
  const style = window.getComputedStyle(scroll);
  let total = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  for (const child of Array.from(scroll.children)) {
    const position = window.getComputedStyle(child).position;
    if (position === 'absolute' || position === 'fixed') continue;
    total += (child as HTMLElement).offsetHeight;
  }
  return Math.ceil(total);
}

/**
 * Follows the content height of the sheet's top frame (null until measured). It measures again when a
 * child resizes, when the child list changes, when the frame's own style changes, and when `pinned`
 * (the band height the top frame reported) changes: the band reports after mount and grows the padding.
 */
export function useTopFrameHeight(
  sheetRef: React.RefObject<HTMLDivElement | null>,
  topId: string,
  enabled: boolean,
  pinned = 0
) {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    const sheet = sheetRef.current;
    const scroll = sheet?.querySelector<HTMLElement>(
      `[data-frame-id="${topId}"] [data-shell-frame]`
    );
    if (!scroll) return;
    const measure = () => setHeight(contentHeight(scroll));
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const observeChildren = () => {
      if (!observer) return;
      observer.disconnect();
      for (const child of Array.from(scroll.children)) observer.observe(child);
    };
    observeChildren();
    const mutations =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            observeChildren();
            measure();
          });
    mutations?.observe(scroll, {
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class'],
    });
    return () => {
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [sheetRef, topId, enabled, pinned]);
  return height;
}

function SheetFrameLayer({
  frame,
  index,
  length,
  topSurface,
  sheetId,
  header,
  onBandPointerDown,
  keyboardLifted,
}: {
  frame: SheetFrame;
  index: number;
  length: number;
  topSurface: boolean;
  sheetId: string;
  header: HeaderConfig;
  keyboardLifted: boolean;
  onBandPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
}) {
  const core = useShellCore();
  const reduce = useReducedMotionConfig() ?? false;
  const isRoot = index === 0;
  const isTop = index === length - 1;
  const kind = isRoot ? 'sheet-root' : 'sheet-page';
  const back = () => {
    if (!sheetDismissible(core.holds) || header.backDisabled) return;
    if (header.onBack?.() === true) return;
    core.pop();
  };
  // A page that draws its own header keeps its top controls clickable: the drag starts from a
  // pointer down in the grabber band of the page that is not on a control.
  const onHiddenBandPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const grabber = event.currentTarget
      .closest('[data-shell-sheet]')
      ?.querySelector<HTMLElement>('[data-shell-grabber]');
    // The band reaches as far below the grabber as the grabber stands from the top.
    const limit = grabber ? grabber.offsetTop * 2 + grabber.offsetHeight : 0;
    if (event.clientY - event.currentTarget.getBoundingClientRect().top > limit) return;
    onBandPointerDown(event);
  };
  const backDisabled = !sheetDismissible(core.holds) || Boolean(header.backDisabled);
  const band = header.hidden ? null : (
    <div
      data-shell-sheet-band=""
      onPointerDown={onBandPointerDown}
      className="absolute inset-x-0 top-0"
      style={{ zIndex: CHROME.zHeader, touchAction: 'none' }}
    >
      <ShellHeader
        variant={header.variant}
        title={header.title}
        trailing={header.trailing}
        search={header.search}
        largeTitle={header.largeTitle}
        backDisabled={backDisabled}
        onBack={back}
        onClose={() => {
          if (sheetDismissible(core.holds)) core.closeSheet();
        }}
        titleId={`shell-title-${frame.id}`}
      />
    </div>
  );
  const offset = index < length - 1 ? shellMotion.under : '0%';
  return (
    <motion.div
      className="absolute inset-0"
      data-shell-layer={offset === '0%' ? 'top' : 'beneath'}
      style={{
        zIndex: index,
        backgroundColor: 'var(--color-raised-sheet)',
        visibility: topSurface || isTop ? 'visible' : 'hidden',
        transition: topSurface || isTop ? undefined : 'visibility 0s linear var(--motion-slow)',
      }}
      onPointerDown={header.hidden ? onHiddenBandPointerDown : undefined}
      initial={isRoot ? false : { x: '100%' }}
      animate={{
        x: offset,
        transition: reduce
          ? shellMotion.none
          : offset === '0%' && !isTop
            ? shellMotion.pop
            : shellMotion.push,
      }}
      exit={{ x: '100%', transition: reduce ? shellMotion.none : shellMotion.pop }}
    >
      <Frame
        frame={frame}
        kind={kind}
        isTop={isTop}
        topSurface={topSurface}
        sheetId={sheetId}
        header={header}
        before={band}
        keyboardLifted={keyboardLifted}
      />
    </motion.div>
  );
}

function SheetLayer({
  sheet,
  index,
  count,
}: {
  sheet: readonly SheetFrame[];
  index: number;
  count: number;
}) {
  const core = useShellCore();
  const chrome = useShellChrome();
  const reduce = useReducedMotionConfig() ?? false;
  const controls = useDragControls();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetId = sheet[0].id;
  const isTopSheet = index === count - 1;
  const covered = !isTopSheet;
  const dismissible = sheetDismissible(core.holds);
  const full = isFullHeightSheet(sheet);
  const keyboard = useKeyboardInset();
  const keyboardLifted = !full && (chrome.keyboardOpen || keyboard > 0);
  const availableHeight = `calc(100dvh - var(--shell-keyboard-inset, 0px) - ${CHROME.barTop})`;
  const top = sheet[sheet.length - 1];
  const natural = useTopFrameHeight(sheetRef, top.id, !full, chrome.pinned[top.id] ?? 0);
  const onDragEnd = (_event: unknown, info: PanInfo) => {
    if (sheetDismissible(core.holds) && sheetDragDismisses(info.offset.y, info.velocity.y))
      core.closeSheet();
  };
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isTopSheet || !sheetDismissible(core.holds)) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [role="button"]')) return;
    controls.start(event);
  };
  const zIndex = `calc(${CHROME.zSheet} + ${index} * ${CHROME.zSheetStep})`;
  const height = full
    ? `calc(100dvh - ${CHROME.safeTop})`
    : natural === null
      ? CHROME.sheetMax
      : `min(${natural}px, ${CHROME.sheetMax})`;
  const present = reduce ? shellMotion.none : shellMotion.present;
  const dismiss = reduce ? shellMotion.none : shellMotion.dismiss;
  return (
    <>
      <motion.div
        aria-hidden="true"
        data-shell-scrim=""
        className="fixed inset-0"
        style={{ zIndex, backgroundColor: 'var(--color-overlay-scrim)' }}
        initial={{ opacity: 0 }}
        animate={{ opacity: covered ? 0 : 1, transition: present }}
        exit={{ opacity: 0, transition: dismiss }}
        onClick={() => {
          if (isTopSheet && sheetDismissible(core.holds)) core.closeSheet();
        }}
      />
      <motion.div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-hidden={covered ? 'true' : undefined}
        aria-labelledby={`shell-title-${top.id}`}
        data-shell-sheet={sheet[0].route.name}
        data-shell-sheet-size={full ? 'full' : 'fit'}
        data-dismissible={dismissible ? 'true' : 'false'}
        className="overflow-hidden"
        style={{
          position: 'fixed',
          bottom: keyboardLifted ? 'var(--shell-keyboard-inset, 0px)' : 0,
          left: 0,
          right: 0,
          marginInline: 'auto',
          width: '100%',
          maxWidth: CHROME.column,
          height: keyboardLifted
            ? `min(${natural === null ? CHROME.sheetMax : `${natural}px`}, ${CHROME.sheetMax}, ${availableHeight})`
            : height,
          maxHeight: full ? undefined : `min(${CHROME.sheetMax}, ${availableHeight})`,
          zIndex,
          borderTopLeftRadius: CHROME.sheetRadius,
          borderTopRightRadius: CHROME.sheetRadius,
          backgroundColor: 'var(--color-raised-sheet)',
        }}
        drag={isTopSheet && dismissible ? 'y' : false}
        dragControls={controls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 1 }}
        dragSnapToOrigin
        onDragEnd={onDragEnd}
        initial={{ y: '100%' }}
        animate={{ y: 0, transition: present }}
        exit={{ y: '100%', transition: dismiss }}
      >
        <AnimatePresence initial={false}>
          {sheet.map((frame, frameIndex) => {
            const isTop = frameIndex === sheet.length - 1;
            const kind = frameIndex === 0 ? 'sheet-root' : 'sheet-page';
            const header = chrome.headers[frame.id] ?? defaultHeader(kind);
            return (
              <SheetFrameLayer
                key={frame.id}
                frame={frame}
                index={frameIndex}
                length={sheet.length}
                topSurface={isTop && isTopSheet}
                sheetId={sheetId}
                header={header}
                onBandPointerDown={startDrag}
                keyboardLifted={keyboardLifted}
              />
            );
          })}
        </AnimatePresence>
        <div
          className="pointer-events-none absolute inset-x-0 top-0"
          style={{ zIndex: CHROME.zHeader }}
        >
          <KitGrabber />
        </div>
      </motion.div>
    </>
  );
}

export function PageSheetHost() {
  const core = useShellCore();
  const { sheets } = core.location;
  return (
    <AnimatePresence>
      {sheets.map((sheet, index) => (
        <SheetLayer key={sheet[0].id} sheet={sheet} index={index} count={sheets.length} />
      ))}
    </AnimatePresence>
  );
}
