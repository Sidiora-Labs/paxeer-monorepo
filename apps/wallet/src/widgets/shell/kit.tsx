'use client';

/**
 * The shell's only door to the UI kit and the token file. Every kit component, glyph,
 * motion value and measure the phone chrome (header, tab bar, stacks, sheets, pinned band,
 * toast) uses is taken here, so a kit or token change is absorbed in this one file.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import {
  ArrowLeftRight,
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  Clock,
  Compass,
  Settings,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  ActionSheet,
  Avatar,
  Chip,
  IconButton,
  Notice,
  PinnedActions,
  SearchField,
  Spinner,
} from '@/components/ui';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { BackgroundStatus } from '@/components/ui/BackgroundStatus';
import { WhatsNewModal } from '@/components/ui/WhatsNewModal';
import { toast as kitToastStore } from '@/components/ui/use-toast';
import { cn } from '@/lib/cn';
import {
  TOAST_DURATION_MS,
  motionDurations,
  popMotion,
  pushMotion,
  pushUnderOffset,
  sheetDismissMotion,
  sheetMotion,
} from '@/theme/motion';
import { FOCUS, TYPE } from '@/components/ui/kit-styles';
import { ICON_STROKE, PHONE_RAMP } from '@/theme/tokens';
import { usePlatform } from '@/theme/interface';
import type { ToastInput } from './context';
import { PHONE_WORDING } from './phoneWording';

export { SvgIcon, ErrorBoundary, BackgroundStatus, WhatsNewModal, PinnedActions, Notice, cn };

/* ------------------------------------------------------------------ measures */

const SAFE_TOP = 'var(--safe-area-top)';
const SAFE_BOTTOM = 'var(--safe-area-bottom)';
const SAFE_LEFT = 'var(--safe-area-left)';
const SAFE_RIGHT = 'var(--safe-area-right)';

/**
 * Phone chrome measures as CSS lengths. Every value is a token of the token file; the shell
 * files compose them and never carry a length of their own.
 */
export const CHROME = {
  safeTop: SAFE_TOP,
  safeBottom: SAFE_BOTTOM,
  safeLeft: SAFE_LEFT,
  safeRight: SAFE_RIGHT,
  /** The phone column. */
  column: 'var(--size-column)',
  /** Gutter and gaps. */
  gutter: 'var(--space-4)',
  gap: 'var(--space-2)',
  /** Bar row, hit target, large-title row, top of the bar. */
  row: 'var(--size-header)',
  largeRow: 'var(--size-large-title)',
  barTop: `max(var(--space-4), ${SAFE_TOP})`,
  /** Floating tab bar: 64 high, 16 from the sides and the bottom safe edge; pages clear 96. */
  tabBar: 'var(--size-tab-bar)',
  tabBarInset: 'var(--space-4)',
  tabClearance: 'var(--size-tab-clearance)',
  /** Sheets: top radius, standard height limit, grabber, its top offset. */
  sheetRadius: 'var(--radius-sheet)',
  sheetMax: 'var(--size-sheet-max)',
  grabberWidth: 'var(--size-grabber-width)',
  grabberHeight: 'var(--size-grabber-height)',
  grabberTop: 'var(--offset-grabber)',
  /** Glass blur of the bar, the tab bar and the toast. */
  glassBlur: 'var(--size-glass-blur)',
  /** Layers. */
  zHeader: 'var(--z-header)',
  zTabBar: 'var(--z-tab-bar)',
  zPinned: 'var(--z-pinned)',
  zSheet: 'var(--z-page-sheet)',
  /** Step between two page-sheet levels. */
  zSheetStep: 'var(--z-header)',
} as const;

/** Type roles of the chrome, from the kit's closed type ramp. */
export const CHROME_TYPE = {
  largeTitle: TYPE.largeTitle,
  title: TYPE.navTitle,
  tabLabel: TYPE.tabLabel,
} as const;

/** The keyboard focus ring of chrome controls (keyboard input only). */
export const FOCUS_RING = FOCUS;

/** Glass on iOS, an opaque raised sheet on Android. */
export const CHROME_GLASS =
  'bg-pax-glass backdrop-blur-[var(--size-glass-blur)] android:bg-pax-raised-sheet android:backdrop-blur-none';

/** Platform press state, clipped to each control's rounded shape. */
export const CHROME_PRESS =
  'android:active:shadow-[inset_0_0_0_100vmax_color-mix(in_srgb,currentColor_12%,transparent)] disabled:active:shadow-none';

/** Lower bound for title fitting; the closed ramp may impose a larger size. */
export const TITLE_MIN_SCALE = 0.4;

/** Titles take at most two smaller steps on the phone ramp before wrapping. */
export function titleFit(
  natural: number,
  available: number,
  size: 17 | 34 = 17
): { scale: number; wrap: boolean } {
  const index = PHONE_RAMP.findIndex(([value]) => value === size);
  const steps = PHONE_RAMP.slice(Math.max(0, index - 2), index + 1).reverse();
  if (natural <= 0 || available <= 0) return { scale: 1, wrap: false };
  for (const [value] of steps) {
    const scale = value / size;
    if (natural * scale <= available) return { scale, wrap: false };
  }
  return { scale: steps[steps.length - 1][0] / size, wrap: true };
}

/** A full title, fitted to token sizes and then wrapped without an ellipsis. */
export function KitFitTitle({
  text,
  size = 17,
  className,
  decorative = true,
}: {
  text: string;
  size?: 17 | 34;
  className?: string;
  decorative?: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const outer = box.current;
    const span = inner.current;
    if (!outer || !span) return;
    const fit = () => {
      span.style.fontSize = `var(--font-size-${size})`;
      span.style.whiteSpace = 'nowrap';
      span.style.maxWidth = 'none';
      const { scale, wrap } = titleFit(span.scrollWidth, outer.clientWidth, size);
      const step = Math.round(size * scale);
      span.style.fontSize = `var(--font-size-${step})`;
      span.style.lineHeight = `var(--line-height-${step})`;
      span.style.whiteSpace = wrap ? 'normal' : 'nowrap';
      span.style.maxWidth = '100%';
      span.dataset.fit = wrap ? 'wrap' : scale < 1 ? 'shrink' : 'full';
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, [text, size]);
  return (
    <span
      ref={box}
      aria-hidden={decorative ? 'true' : undefined}
      className={cn('block min-w-0', className)}
    >
      <span
        ref={inner}
        data-fit="full"
        className="inline-block max-w-full break-words [text-wrap:balance]"
      >
        {text}
      </span>
    </span>
  );
}

/** Height of the sheet's top band: grabber offset, grabber, then the 44 header row. */
export const SHEET_BAND = `calc(${CHROME.grabberTop} + ${CHROME.grabberHeight} + ${CHROME.row})`;

/** Bottom edge of the area above the floating tab bar (its top edge plus the 16 gap = the 96 clearance). */
export const TAB_CLEARANCE = `calc(${SAFE_BOTTOM} + ${CHROME.tabClearance})`;
/** Top edge of the floating tab bar, from the bottom of the viewport. */
export const TAB_BAR_TOP = `calc(${SAFE_BOTTOM} + ${CHROME.tabBarInset} + ${CHROME.tabBar})`;

/* ------------------------------------------------------------------ motion */

/** Motion of the shell's transitions, from the theme's motion tokens (seconds). */
export const shellMotion = {
  /** Push of a page: the new page enters from the trailing edge. */
  push: pushMotion,
  /** Pop: the reverse. */
  pop: popMotion,
  /** Where the page beneath a pushed page stands (a share of its width). */
  under: `${pushUnderOffset * 100}%`,
  /** Sheet present and dismiss. */
  present: sheetMotion,
  dismiss: sheetDismissMotion,
  /** Short colour and opacity changes (glass, tab capsule). */
  fast: motionDurations.fast,
  /** Reduced motion: nothing moves. */
  none: { duration: 0 },
} as const;

/* ------------------------------------------------------------------ glyphs */

const TAB_GLYPHS: Readonly<Record<string, LucideIcon>> = {
  wallet: Wallet,
  swap: ArrowLeftRight,
  clock: Clock,
  compass: Compass,
  settings: Settings,
};

/** Tab glyph: 24, stroke heavier on the current tab. */
export function KitTabGlyph({ name, current }: { name: string; current: boolean }) {
  const Glyph = TAB_GLYPHS[name];
  if (!Glyph) return <SvgIcon name={name} className="size-icon-tab" />;
  return (
    <Glyph
      aria-hidden="true"
      className="size-icon-tab"
      strokeWidth={current ? ICON_STROKE.tabCurrent : ICON_STROKE.tab}
    />
  );
}

export function KitBackGlyph() {
  const platform = usePlatform();
  const Glyph = platform === 'android' ? ArrowLeft : ChevronLeft;
  return <Glyph aria-hidden="true" className="size-icon-tab" strokeWidth={ICON_STROKE.chevron} />;
}

export function KitChevronDownGlyph() {
  return (
    <ChevronDown
      aria-hidden="true"
      className="size-icon-sm shrink-0"
      strokeWidth={ICON_STROKE.chevron}
    />
  );
}

function glyphOf(icon: string | ReactNode, glyph: 20 | 24): ReactNode {
  if (typeof icon !== 'string') return icon;
  return <SvgIcon name={icon} className={glyph === 24 ? 'size-icon-tab' : 'size-glyph'} />;
}

/* ------------------------------------------------------------------ controls */

/** Icon button: glyph 20 or 24, drawn as a disc or glyph only, 44 hit. */
export function KitIconButton(props: {
  icon: string | ReactNode;
  label: string;
  onPress(): void;
  disabled?: boolean;
  glyph?: 20 | 24;
  disc?: boolean;
  sheet?: boolean;
  className?: string;
}) {
  const {
    icon,
    label,
    onPress,
    disabled,
    glyph = 20,
    disc = false,
    sheet = false,
    className,
  } = props;
  return (
    <IconButton
      label={label}
      onClick={onPress}
      disabled={disabled}
      glyph={glyph}
      variant={disc || sheet ? 'disc' : 'plain'}
      className={cn(CHROME_PRESS, sheet && '[&>span]:bg-pax-container-high', className)}
    >
      {glyphOf(icon, glyph)}
    </IconButton>
  );
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/** Account avatar; decorative (the name is printed beside it or the control carries the label). */
export function KitAvatar(props: { src?: string; name: string; size: 20 | 32 | 40 | 64 }) {
  return (
    <Avatar
      size={props.size}
      initials={initialsOf(props.name)}
      art={
        props.src ? (
          <img src={props.src} alt="" className="h-full w-full object-cover" />
        ) : undefined
      }
    />
  );
}

export function KitChip(props: { label: string; onPress?(): void; leading?: ReactNode }) {
  return (
    <Chip onClick={props.onPress} leading={props.leading}>
      {props.label}
    </Chip>
  );
}

export function KitSpinner(props: { size: 20 | 32; label?: string }) {
  return <Spinner size={props.size} label={props.label} />;
}

export function KitSearchField(props: {
  value: string;
  placeholder: string;
  label?: string;
  onChange(value: string): void;
  onFocusChange?(focused: boolean): void;
  variant?: 'header' | 'sheet';
  className?: string;
}) {
  return (
    <SearchField
      variant={props.variant ?? 'header'}
      value={props.value}
      label={props.label ?? props.placeholder}
      placeholder={props.placeholder}
      onValueChange={props.onChange}
      onFocus={() => props.onFocusChange?.(true)}
      onBlur={() => props.onFocusChange?.(false)}
      className={props.className}
    />
  );
}

/* ------------------------------------------------------------------ sheet pieces */

/** The sheet's grabber (36 × 4 at 8 from the top); decorative, the drag runs on the whole band. */
export function KitGrabber() {
  return (
    <div
      aria-hidden="true"
      data-shell-grabber=""
      className="pointer-events-none absolute inset-x-0 mx-auto rounded-full bg-pax-container-highest"
      style={{ top: CHROME.grabberTop, width: CHROME.grabberWidth, height: CHROME.grabberHeight }}
    />
  );
}

/**
 * Sheet header row: 44 grid `minmax(44,1fr) auto minmax(44,1fr)`, 17 semibold centred title.
 * sheet-root: close at the end; sheet-pushed: back at the start; dialog: title and close, the
 * same row on the desktop dialog. `titleHidden` keeps the visible title out of the reading order
 * (the frame's own heading carries it).
 */
export function KitSheetHeader(props: {
  variant: 'sheet-root' | 'sheet-pushed' | 'dialog';
  title?: string;
  onClose?(): void;
  onBack?(): void;
  backDisabled?: boolean;
  trailing?: ReactNode;
  glass?: boolean;
  titleId?: string;
  titleHidden?: boolean;
}) {
  const pushed = props.variant === 'sheet-pushed';
  const back =
    pushed && props.onBack ? (
      <button
        type="button"
        aria-label={PHONE_WORDING.back}
        data-shell-back=""
        onClick={props.onBack}
        disabled={props.backDisabled}
        className={cn(
          'flex size-hit items-center justify-center rounded-full disabled:text-pax-disabled',
          FOCUS,
          CHROME_PRESS
        )}
      >
        <span className="flex size-close-disc items-center justify-center rounded-full bg-pax-container-high text-pax-secondary [&_svg]:size-glyph">
          <KitBackGlyph />
        </span>
      </button>
    ) : null;
  const close =
    !pushed && props.onClose ? (
      <button
        type="button"
        aria-label={PHONE_WORDING.close}
        data-shell-close=""
        onClick={props.onClose}
        className={cn(
          'flex size-hit shrink-0 items-center justify-center rounded-full',
          FOCUS,
          CHROME_PRESS
        )}
      >
        <span className="flex size-close-disc items-center justify-center rounded-full bg-pax-container-high text-pax-secondary">
          <X aria-hidden="true" className="size-icon-sm" strokeWidth={ICON_STROKE.close} />
        </span>
      </button>
    ) : null;
  return (
    <div
      data-shell-sheet-header={props.variant}
      className={cn('grid items-center', props.glass ? CHROME_GLASS : undefined)}
      style={{
        minHeight: CHROME.row,
        paddingInline: CHROME.gap,
        gridTemplateColumns: `minmax(${CHROME.row}, 1fr) minmax(0, auto) minmax(${CHROME.row}, 1fr)`,
      }}
    >
      <div className="flex min-w-0 items-center justify-start">
        {pushed ? back : props.trailing}
      </div>
      <div
        id={props.titleId}
        aria-hidden={props.titleHidden ? 'true' : undefined}
        className={cn('min-w-0 text-center', CHROME_TYPE.title)}
      >
        {props.title ? (
          <KitFitTitle text={props.title} decorative={Boolean(props.titleHidden)} />
        ) : null}
      </div>
      <div className="flex min-w-0 items-center justify-end">
        {pushed ? props.trailing : null}
        {close}
      </div>
    </div>
  );
}

/**
 * The dirty-sheet prompt: Discard (destructive) / Keep editing.
 * The kit's action sheet calls onClose before a row's onSelect, so a close is held for one
 * microtask and dropped when a row was chosen in the same tap.
 */
export function KitDiscardSheet(props: { open: boolean; onDiscard(): void; onKeep(): void }) {
  const closing = useRef(false);
  const settle = (choice: () => void) => {
    closing.current = false;
    choice();
  };
  return (
    <ActionSheet
      open={props.open}
      title={PHONE_WORDING.discardTitle}
      onClose={() => {
        closing.current = true;
        queueMicrotask(() => {
          if (closing.current) settle(props.onKeep);
        });
      }}
      actions={[
        {
          label: PHONE_WORDING.discard,
          destructive: true,
          onSelect: () => settle(props.onDiscard),
        },
        { label: PHONE_WORDING.keepEditing, onSelect: () => settle(props.onKeep) },
      ]}
    />
  );
}

/* ------------------------------------------------------------------ toast */

/** How long a toast without an action stays (ms). */
export const TOAST_MS = TOAST_DURATION_MS;

type DesktopToastSink = (t: ToastInput & { id: string }) => void;
let desktopToastSink: DesktopToastSink | null = null;
let desktopToastSeq = 0;

/** The desktop toast stack registers here; kitToast hands toasts to it on the desktop interface. */
export function setDesktopToastSink(sink: DesktopToastSink | null): void {
  desktopToastSink = sink;
}

function onDesktop(): boolean {
  return (
    typeof document !== 'undefined' && document.documentElement.dataset.interface === 'desktop'
  );
}

/**
 * Toast. On the desktop interface (with a stack registered) it goes to the desktop stack; on a
 * phone through the kit's store: one at a time, 2000 ms, an action toast stays until acted on or
 * swiped away. The kit draws the icon by variant.
 */
export function kitToast(input: ToastInput): { id: string; dismiss(): void } {
  if (desktopToastSink && onDesktop()) {
    desktopToastSeq += 1;
    const id = `desktop-toast-${desktopToastSeq}`;
    desktopToastSink({
      ...input,
      duration: input.duration ?? (input.action ? undefined : TOAST_MS),
      id,
    });
    // The desktop stack owns the toast's life; it dismisses by its own duration or control.
    return { id, dismiss: () => undefined };
  }
  const handle = kitToastStore({
    title: input.title,
    // The store ignores the duration of an action toast (it waits for the action or a swipe).
    duration: input.duration ?? TOAST_MS,
    description: input.description,
    variant: input.variant,
    actionButton: input.action
      ? {
          label: input.action.label,
          onClick: () => {
            input.action?.onPress();
            handle.dismiss();
          },
        }
      : undefined,
  });
  return { id: handle.id, dismiss: handle.dismiss };
}

export { ChevronLeft };
