'use client';

/**
 * The phone navigation bar in its six variants. A bar is a 44 row under max(16, safe-top);
 * with `largeTitle` a 52 row with the 34 bold title follows and collapses into the row as a
 * 17 semibold centred title on glass while the page scrolls. A search row may follow. Sheet
 * variants sit under the sheet's grabber. Visible titles are hidden from assistive technology;
 * one visually hidden h1 per bar names the page and takes focus on a page change.
 * The `pushed` variant also works outside the shell (no provider): it then follows the window
 * scroll and goes back through history or to a fallback target.
 */
import {
  isValidElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  FrameContext,
  ShellCoreContext,
  type HeaderAction,
  type HeaderConfig,
  type HeaderVariant,
} from '@/widgets/shell/context';
import {
  CHROME,
  CHROME_TYPE,
  FOCUS_RING,
  SHEET_BAND,
  KitAvatar,
  KitBackGlyph,
  KitChevronDownGlyph,
  KitIconButton,
  KitSearchField,
  KitSheetHeader,
  cn,
} from '@/widgets/shell/kit';
import { PHONE_WORDING } from '@/widgets/shell/phoneWording';

/* ------------------------------------------------------------------ heights */

const SEARCH_ROW = `calc(${CHROME.row} + ${CHROME.gap})`;

function isSheetVariant(variant: HeaderVariant): boolean {
  return variant === 'sheet-root' || variant === 'sheet-pushed' || variant === 'sheet-root-search';
}

function hasSearchRow(config: Pick<HeaderConfig, 'variant' | 'search'>): boolean {
  if (config.variant === 'root-search' || config.variant === 'sheet-root-search') return true;
  return config.variant !== 'root-account' && Boolean(config.search);
}

/** Height of a bar as the frame pads its content (CSS length). */
export function headerHeight(
  config: Pick<HeaderConfig, 'variant' | 'largeTitle' | 'search'>
): string {
  const base = isSheetVariant(config.variant) ? SHEET_BAND : `${CHROME.barTop} + ${CHROME.row}`;
  const parts = [base];
  if (config.largeTitle) parts.push(CHROME.largeRow);
  if (hasSearchRow(config)) parts.push(SEARCH_ROW);
  return `calc(${parts.join(' + ')})`;
}

/** Height of each variant without a large title or optional search row. */
export const HEADER_HEIGHT: Readonly<Record<HeaderVariant, string>> = {
  'root-account': headerHeight({ variant: 'root-account' }),
  'root-search': headerHeight({ variant: 'root-search' }),
  pushed: headerHeight({ variant: 'pushed' }),
  'sheet-root': headerHeight({ variant: 'sheet-root' }),
  'sheet-pushed': headerHeight({ variant: 'sheet-pushed' }),
  'sheet-root-search': headerHeight({ variant: 'sheet-root-search' }),
};

/* ------------------------------------------------------------------ outside the shell */

/** Where a page outside the shell goes back to when there is no history to go back through. */
export function fallbackBackTarget(pathname: string): string {
  const path = pathname.replace(/^\/wallet(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  if (path === '/account') return '/wallet/?screen=settings&page=account';
  if (path.startsWith('/account/')) return '/wallet/account/';
  if (path.startsWith('/surfaces/')) return '/wallet/?screen=discover';
  return '/wallet/';
}

function sameOriginReferrer(): boolean {
  try {
    return (
      Boolean(document.referrer) && new URL(document.referrer).origin === window.location.origin
    );
  } catch {
    return false;
  }
}

/** Back from a page outside the shell. */
export function standaloneBack(backTarget: string): void {
  const inSession =
    typeof window.history.state === 'object' &&
    window.history.state !== null &&
    'paxportSession' in (window.history.state as object);
  if (window.history.length > 1 && (sameOriginReferrer() || inSession)) {
    window.history.back();
  } else {
    window.location.replace(backTarget);
  }
}

/* ------------------------------------------------------------------ scroll collapse */

/** The progress the bar has collapsed (0 = large title shown, 1 = folded into the bar). */
export function collapseProgress(scrollTop: number, largeRowPx: number): number {
  if (largeRowPx <= 0) return scrollTop > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, scrollTop / largeRowPx));
}

/**
 * Follows the frame's scroll container (in the shell) or the window (outside it) and writes
 * `--shell-collapse` (0…1) and `data-scrolled` on the bar, without a render per scroll step.
 */
function useScrollCollapse(
  bar: RefObject<HTMLElement | null>,
  largeRow: RefObject<HTMLElement | null>
): void {
  const frame = useContext(FrameContext);
  const scrollRef = frame?.scrollRef;
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const target: HTMLElement | null = scrollRef ? scrollRef.current : null;
    if (scrollRef && !target) return;
    const read = () => (target ? target.scrollTop : window.scrollY);
    let raf = 0;
    const apply = () => {
      raf = 0;
      const top = read();
      const p = collapseProgress(top, largeRow.current?.offsetHeight ?? 0);
      el.style.setProperty('--shell-collapse', String(p));
      if (top > 0) el.setAttribute('data-scrolled', '');
      else el.removeAttribute('data-scrolled');
      if (p >= 1) el.setAttribute('data-collapsed', '');
      else el.removeAttribute('data-collapsed');
    };
    const onScroll = () => {
      if (raf || typeof requestAnimationFrame !== 'function') {
        if (!raf) apply();
        return;
      }
      raf = requestAnimationFrame(apply);
    };
    apply();
    const source: HTMLElement | Window = target ?? window;
    source.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      source.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [bar, largeRow, scrollRef]);
}

/* ------------------------------------------------------------------ title fit */

/** Lowest scale a title shrinks to before it wraps to two lines. */
export const TITLE_MIN_SCALE = 0.4;

/** The scale a title takes in `available` px when it needs `natural` px at full size. */
export function titleFit(natural: number, available: number): { scale: number; wrap: boolean } {
  if (natural <= 0 || available <= 0 || natural <= available) return { scale: 1, wrap: false };
  const scale = available / natural;
  return scale >= TITLE_MIN_SCALE ? { scale, wrap: false } : { scale: TITLE_MIN_SCALE, wrap: true };
}

/** A title that shrinks to fit its box (down to 0.4×), then wraps to two lines; never an ellipsis. */
function FitTitle({ text, className }: { text: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const outer = box.current;
    const span = inner.current;
    if (!outer || !span) return;
    const fit = () => {
      span.style.fontSize = '1em';
      span.style.whiteSpace = 'nowrap';
      const { scale, wrap } = titleFit(span.scrollWidth, outer.clientWidth);
      span.style.fontSize = `${scale}em`;
      span.style.whiteSpace = wrap ? 'normal' : 'nowrap';
      span.dataset.fit = wrap ? 'wrap' : scale < 1 ? 'shrink' : 'full';
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span ref={box} aria-hidden="true" className={cn('block min-w-0 overflow-hidden', className)}>
      <span ref={inner} data-fit="full" className="inline-block max-w-full [text-wrap:balance]">
        {text}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ pieces */

function isActionList(value: HeaderConfig['trailing']): value is HeaderAction[] {
  return Array.isArray(value) && value.every((item) => !isValidElement(item));
}

const GLASS: CSSProperties = {
  backgroundColor: 'var(--color-overlay-glass)',
  backdropFilter: `blur(${CHROME.glassBlur})`,
  WebkitBackdropFilter: `blur(${CHROME.glassBlur})`,
};

/** One glass capsule holding the bar's controls (root: up to 2, other bars: 1); a node shrinks. */
function Trailing({ trailing, max }: { trailing: HeaderConfig['trailing']; max: number }) {
  if (trailing === undefined || trailing === null) return null;
  if (isActionList(trailing)) {
    const actions = trailing.slice(0, max);
    if (actions.length === 0) return null;
    return (
      <div
        data-shell-header-trailing=""
        data-shell-capsule=""
        className="flex shrink-0 items-center rounded-full android:[backdrop-filter:none]"
        style={GLASS}
      >
        {actions.map((action) => (
          <KitIconButton
            key={action.label}
            icon={action.icon}
            label={action.label}
            onPress={action.onPress}
            disabled={action.disabled}
          />
        ))}
      </div>
    );
  }
  return (
    <div
      data-shell-header-trailing=""
      className="flex min-w-0 shrink items-center justify-end overflow-hidden"
    >
      {trailing as ReactNode}
    </div>
  );
}

function BackButton({ onPress, disabled }: { onPress(): void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={PHONE_WORDING.back}
      data-shell-back=""
      onClick={onPress}
      disabled={disabled}
      className={`flex shrink-0 items-center justify-center rounded-full ${FOCUS_RING} disabled:text-pax-disabled`}
      style={{ ...GLASS, width: CHROME.row, height: CHROME.row }}
    >
      <KitBackGlyph />
    </button>
  );
}

/** The search row: the round field, and Cancel while it is in use (clears, leaves the field). */
function SearchRow({ search }: { search: NonNullable<HeaderConfig['search']> }) {
  const [focused, setFocused] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const active = focused || search.value !== '';
  const cancel = () => {
    search.onChange('');
    const field = row.current?.querySelector('input');
    field?.blur();
    setFocused(false);
    search.onFocusChange?.(false);
  };
  return (
    <div
      ref={row}
      data-shell-search=""
      data-active={active ? 'true' : undefined}
      className="pointer-events-auto flex items-center"
      style={{
        height: CHROME.row,
        marginBottom: CHROME.gap,
        paddingInline: CHROME.gutter,
        gap: CHROME.gap,
      }}
    >
      <div className="min-w-0 flex-1">
        <KitSearchField
          value={search.value}
          placeholder={search.placeholder}
          onChange={search.onChange}
          onFocusChange={(next) => {
            setFocused(next);
            search.onFocusChange?.(next);
          }}
        />
      </div>
      {active ? (
        <button
          type="button"
          onClick={cancel}
          onMouseDown={(event) => event.preventDefault()}
          className={`shrink-0 font-medium text-pax-action-text ${FOCUS_RING}`}
          style={{ minHeight: CHROME.row }}
        >
          {PHONE_WORDING.cancel}
        </button>
      ) : null}
    </div>
  );
}

/** The 52 large-title row; it moves up and fades as the bar collapses. */
function LargeTitle({ text, rowRef }: { text: string; rowRef: RefObject<HTMLDivElement> }) {
  return (
    <div
      ref={rowRef}
      data-shell-large-title=""
      className="pointer-events-none overflow-hidden"
      style={{ height: CHROME.largeRow, paddingInline: CHROME.gutter }}
    >
      <div
        className={`flex h-full items-end ${CHROME_TYPE.largeTitle}`}
        style={{
          transform: `translateY(calc(var(--shell-collapse, 0) * -1 * ${CHROME.largeRow}))`,
          opacity: 'calc(1 - 2 * var(--shell-collapse, 0))',
        }}
      >
        <FitTitle text={text} className="pb-1" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the bar */

export interface ShellHeaderAccount {
  name: string;
  avatarSrc?: string;
  onPress(): void;
}

export interface ShellHeaderProps {
  variant?: HeaderVariant;
  title?: string;
  trailing?: HeaderConfig['trailing'];
  search?: HeaderConfig['search'];
  /** Draw the 52 large-title row that collapses into the bar. */
  largeTitle?: boolean;
  /** In the shell: back (pushed, sheet-pushed). */
  onBack?(): void;
  /** The Back control shows but cannot be used (a step is running). */
  backDisabled?: boolean;
  /** In the shell: close (sheet-root). */
  onClose?(): void;
  /** Outside the shell: where back goes without history. Defaults by path. */
  backTarget?: string;
  /** Glass fill of a bar without a large title; when omitted, it follows the scroll. */
  glass?: boolean;
  /** root-account / root-search leading control. */
  account?: ShellHeaderAccount;
  /** Id of the visually hidden page heading (focus moves to it on a page change). */
  titleId?: string;
  /** Text of that heading when the bar shows no title (a tab root takes its tab label). */
  heading?: string;
}

const BAR_LAYER: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  marginInline: 'auto',
  width: '100%',
  maxWidth: CHROME.column,
  zIndex: CHROME.zHeader,
  paddingTop: CHROME.barTop,
};

export function ShellHeader(props: ShellHeaderProps) {
  const {
    variant = 'pushed',
    title,
    trailing,
    search,
    largeTitle = false,
    onBack,
    backDisabled,
    onClose,
    account,
    titleId,
  } = props;
  const inShell = useContext(ShellCoreContext) !== null;
  const bar = useRef<HTMLElement>(null);
  const largeRow = useRef<HTMLDivElement>(null) as RefObject<HTMLDivElement>;
  useScrollCollapse(bar, largeRow);
  const large = largeTitle && Boolean(title);
  const headingText = title || props.heading || '';
  const heading = (
    <h1 id={titleId} tabIndex={-1} className="sr-only">
      {headingText}
    </h1>
  );
  // Glass: a large-title bar takes it as it collapses; another bar once its page has scrolled
  // (or as the caller says).
  const glassLayer = (
    <div
      aria-hidden="true"
      data-shell-glass=""
      className={cn(
        'pointer-events-none absolute inset-x-0 top-0 android:[backdrop-filter:none]',
        large
          ? undefined
          : props.glass === undefined
            ? 'opacity-0 group-data-[scrolled]/bar:opacity-100'
            : undefined
      )}
      style={{
        ...GLASS,
        transition: large ? undefined : 'opacity var(--motion-fast) var(--motion-ease-standard)',
        height: large
          ? `calc(100% - ${CHROME.largeRow}${hasSearchRow({ variant, search }) ? ` - ${SEARCH_ROW}` : ''})`
          : '100%',
        opacity: large
          ? 'var(--shell-collapse, 0)'
          : props.glass === undefined
            ? undefined
            : props.glass
              ? 1
              : 0,
      }}
    />
  );
  const barTitle = title ? (
    <div
      className={`min-w-0 text-center ${CHROME_TYPE.title}`}
      style={large ? { opacity: 'calc(-0.5 + 1.5 * var(--shell-collapse, 0))' } : undefined}
    >
      <FitTitle text={title} />
    </div>
  ) : (
    <div />
  );

  if (isSheetVariant(variant)) {
    const sheetTrailing =
      trailing === undefined ? undefined : <Trailing trailing={trailing} max={1} />;
    return (
      <header
        ref={bar}
        data-shell-header={variant}
        data-large-title={large ? '' : undefined}
        className="group/bar pointer-events-none relative"
        style={{
          zIndex: CHROME.zHeader,
          paddingTop: `calc(${CHROME.grabberTop} + ${CHROME.grabberHeight})`,
        }}
      >
        {glassLayer}
        {heading}
        <div className="pointer-events-auto relative" style={large ? { opacity: 1 } : undefined}>
          <KitSheetHeader
            variant={variant === 'sheet-pushed' ? 'sheet-pushed' : 'sheet-root'}
            title={large ? undefined : title}
            titleHidden
            onClose={variant === 'sheet-pushed' ? undefined : onClose}
            onBack={variant === 'sheet-pushed' ? onBack : undefined}
            backDisabled={backDisabled}
            trailing={sheetTrailing}
            glass={false}
          />
          {large ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center"
              style={{
                height: CHROME.row,
                paddingInline: `calc(${CHROME.row} + ${CHROME.gutter})`,
              }}
            >
              {barTitle}
            </div>
          ) : null}
        </div>
        {large && title ? <LargeTitle text={title} rowRef={largeRow} /> : null}
        {hasSearchRow({ variant, search }) && search ? <SearchRow search={search} /> : null}
      </header>
    );
  }

  if (variant === 'pushed') {
    const back = () => {
      if (onBack) onBack();
      else standaloneBack(props.backTarget ?? fallbackBackTarget(window.location.pathname));
    };
    return (
      <header
        ref={bar}
        data-shell-header="pushed"
        data-large-title={large ? '' : undefined}
        className="group/bar pointer-events-none"
        style={BAR_LAYER}
      >
        {glassLayer}
        {heading}
        <div
          className="pointer-events-auto relative grid items-center"
          style={{
            height: CHROME.row,
            paddingInline: CHROME.gutter,
            gap: CHROME.gap,
            gridTemplateColumns: `minmax(${CHROME.row}, 1fr) auto minmax(${CHROME.row}, 1fr)`,
          }}
        >
          <div className="flex items-center justify-start">
            <BackButton onPress={back} disabled={backDisabled} />
          </div>
          {barTitle}
          <div className="flex min-w-0 items-center justify-end">
            <Trailing trailing={trailing} max={1} />
          </div>
        </div>
        {large && title ? <LargeTitle text={title} rowRef={largeRow} /> : null}
        {search ? <SearchRow search={search} /> : null}
      </header>
    );
  }

  const name = account?.name || PHONE_WORDING.accountFallback;

  if (variant === 'root-search' || large) {
    // A root bar with a title or a search row: the account control is its avatar only.
    return (
      <header
        ref={bar}
        data-shell-header={variant}
        data-large-title={large ? '' : undefined}
        className="group/bar pointer-events-none"
        style={BAR_LAYER}
      >
        {glassLayer}
        {heading}
        <div
          className="pointer-events-auto relative grid items-center"
          style={{
            height: CHROME.row,
            paddingInline: CHROME.gutter,
            gap: CHROME.gap,
            gridTemplateColumns: `minmax(${CHROME.row}, 1fr) auto minmax(${CHROME.row}, 1fr)`,
          }}
        >
          <div className="flex items-center justify-start">
            <button
              type="button"
              aria-label={PHONE_WORDING.accounts(name)}
              data-shell-account=""
              onClick={account?.onPress}
              className={`flex shrink-0 items-center justify-center rounded-full ${FOCUS_RING}`}
              style={{ width: CHROME.row, height: CHROME.row }}
            >
              <KitAvatar src={account?.avatarSrc} name={name} size={32} />
            </button>
          </div>
          {large ? barTitle : <div />}
          <div className="flex min-w-0 items-center justify-end">
            <Trailing trailing={trailing} max={2} />
          </div>
        </div>
        {large && title ? <LargeTitle text={title} rowRef={largeRow} /> : null}
        {variant === 'root-search' && search ? <SearchRow search={search} /> : null}
      </header>
    );
  }

  // root-account: the account switcher heads the page; no title.
  return (
    <header
      ref={bar}
      data-shell-header="root-account"
      className="group/bar pointer-events-none"
      style={BAR_LAYER}
    >
      {glassLayer}
      {heading}
      <div
        className="pointer-events-auto relative flex items-center justify-between"
        style={{ height: CHROME.row, paddingInline: CHROME.gutter, gap: CHROME.gap }}
      >
        <button
          type="button"
          aria-label={PHONE_WORDING.accounts(name)}
          data-shell-account=""
          onClick={account?.onPress}
          className={`flex min-w-0 items-center rounded-full ${FOCUS_RING}`}
          style={{ height: CHROME.row, gap: CHROME.gap }}
        >
          <KitAvatar src={account?.avatarSrc} name={name} size={32} />
          <span className={`min-w-0 truncate ${CHROME_TYPE.title}`}>{name}</span>
          <KitChevronDownGlyph />
        </button>
        <Trailing trailing={trailing} max={2} />
      </div>
    </header>
  );
}
