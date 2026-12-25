'use client';

/**
 * The phone navigation bar in its six variants. A bar is a 44 row under max(16, safe-top);
 * with `largeTitle` a 52 row with the 34 bold title follows and collapses into the row as a
 * 17 semibold title while the page scrolls. Android pushed titles align after the back arrow.
 * A search row may follow. Sheet
 * variants sit under the sheet's grabber. Visible titles are hidden from assistive technology;
 * one visually hidden h1 per bar names the page and takes focus on a page change.
 * The `pushed` variant also works outside the shell (no provider): it then follows the window
 * scroll and goes back through history or to a fallback target.
 */
import {
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { pageReturnStorage } from '@/widgets/portfolio/new-wallet-storage';
import {
  FrameContext,
  type HeaderAction,
  type HeaderConfig,
  type HeaderVariant,
} from '@/widgets/shell/context';
import {
  CHROME,
  CHROME_TYPE,
  FOCUS_RING,
  SHEET_BAND,
  CHROME_GLASS,
  CHROME_PRESS,
  KitFitTitle,
  KitAvatar,
  KitBackGlyph,
  KitChevronDownGlyph,
  KitIconButton,
  KitSearchField,
  KitSheetHeader,
  cn,
} from '@/widgets/shell/kit';
import { PHONE_WORDING } from '@/widgets/shell/phoneWording';
import { addressInRows } from '@/widgets/accounts/accountFacts';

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
  try {
    const stored = pageReturnStorage.getItem('paxport:v1:page-return');
    const record = stored ? JSON.parse(stored) : null;
    // Router paths omit the app base path; document paths include it.
    const pagePath = (path: string) =>
      path.replace(/^\/wallet(?=\/|$)/, '').replace(/\/+$/, '') || '/';
    if (
      record &&
      typeof record.path === 'string' &&
      typeof record.shellUrl === 'string' &&
      pagePath(record.path) === pagePath(window.location.pathname) &&
      record.shellUrl.startsWith('/') &&
      new URL(record.shellUrl, window.location.origin).origin === window.location.origin
    ) {
      pageReturnStorage.removeItem('paxport:v1:page-return');
      if (window.history.length > 1) window.history.back();
      else window.location.replace(record.shellUrl);
      return;
    }
  } catch {
    // Storage can be unavailable; ordinary standalone navigation still works.
  }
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
    const previousPadding = target?.style.paddingTop;
    const reserveHeader = () => {
      if (target && el.offsetHeight > 0) target.style.paddingTop = `${el.offsetHeight}px`;
    };
    reserveHeader();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reserveHeader);
    resize?.observe(el);
    return () => {
      resize?.disconnect();
      if (target && previousPadding !== undefined) target.style.paddingTop = previousPadding;
      source.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [bar, largeRow, scrollRef]);
}

export { TITLE_MIN_SCALE, titleFit } from '@/widgets/shell/kit';

/* ------------------------------------------------------------------ pieces */

function isActionList(value: HeaderConfig['trailing']): value is HeaderAction[] {
  return Array.isArray(value) && value.every((item) => !isValidElement(item));
}

/** One glass capsule holding the bar's controls (root: up to 2, other bars: 1); a node shrinks. */
function Trailing({
  trailing,
  max,
  sheet = false,
}: {
  trailing: HeaderConfig['trailing'];
  max: number;
  sheet?: boolean;
}) {
  if (trailing === undefined || trailing === null) return null;
  if (isActionList(trailing)) {
    const actions = trailing.slice(0, max);
    if (actions.length === 0) return null;
    return (
      <div
        data-shell-header-trailing=""
        data-shell-capsule=""
        className={cn('flex shrink-0 items-center rounded-full', !sheet && CHROME_GLASS)}
      >
        {actions.map((action) => (
          <KitIconButton
            key={action.label}
            icon={action.icon}
            label={action.label}
            onPress={action.onPress}
            disabled={action.disabled}
            sheet={sheet}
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
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full disabled:text-pax-disabled',
        FOCUS_RING,
        CHROME_GLASS,
        CHROME_PRESS
      )}
      style={{ width: CHROME.row, height: CHROME.row }}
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
      className="pointer-events-auto flex flex-wrap items-center"
      style={{
        minHeight: CHROME.row,
        marginBottom: CHROME.gap,
        paddingInline: CHROME.gutter,
        gap: CHROME.gap,
      }}
    >
      <div className="min-w-hit flex-1 basis-[min(100%,calc(var(--font-size-17)*16))]">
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
          className={cn(
            'ml-auto shrink-0 rounded-full px-2 text-body font-medium text-pax-action-text',
            FOCUS_RING,
            CHROME_PRESS
          )}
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
      className="pointer-events-none"
      style={{ minHeight: CHROME.largeRow, paddingInline: CHROME.gutter }}
    >
      <div
        className={`flex h-full items-end ${CHROME_TYPE.largeTitle}`}
        style={{
          transform: `translateY(calc(var(--shell-collapse, 0) * -1 * ${CHROME.largeRow}))`,
          opacity: 'calc(1 - 2 * var(--shell-collapse, 0))',
        }}
      >
        <KitFitTitle text={text} size={34} className="pb-1" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the bar */

export interface ShellHeaderAccount {
  name: string;
  address?: string;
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
        'pointer-events-none absolute inset-x-0 top-0',
        CHROME_GLASS,
        large
          ? undefined
          : props.glass === undefined
            ? 'opacity-0 group-data-[scrolled]/bar:opacity-100'
            : undefined
      )}
      style={{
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
      className={cn(
        'min-w-0 text-center',
        variant === 'pushed' && 'android:text-start',
        CHROME_TYPE.title
      )}
      style={large ? { opacity: 'calc(-0.5 + 1.5 * var(--shell-collapse, 0))' } : undefined}
    >
      <KitFitTitle text={title} />
    </div>
  ) : (
    <div />
  );

  if (isSheetVariant(variant)) {
    const sheetTrailing =
      trailing === undefined ? undefined : <Trailing trailing={trailing} max={1} sheet />;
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
            minHeight: CHROME.row,
            paddingInline: CHROME.gutter,
            gap: CHROME.gap,
            gridTemplateColumns: `${CHROME.row} minmax(0, 1fr) ${CHROME.row}`,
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
            minHeight: CHROME.row,
            paddingInline: CHROME.gutter,
            gap: CHROME.gap,
            gridTemplateColumns: `minmax(${CHROME.row}, 1fr) minmax(0, auto) minmax(${CHROME.row}, 1fr)`,
          }}
        >
          <div className="flex items-center justify-start">
            <button
              type="button"
              aria-label={PHONE_WORDING.accounts(name)}
              data-shell-account=""
              onClick={account?.onPress}
              className={cn(
                'flex shrink-0 items-center justify-center rounded-full',
                FOCUS_RING,
                CHROME_PRESS
              )}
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
  const address = addressInRows(account?.address ?? '');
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
          aria-label={PHONE_WORDING.accounts(address ? `${name}, ${address}` : name)}
          data-shell-account=""
          onClick={account?.onPress}
          className={cn('flex min-w-0 items-center rounded-full', FOCUS_RING, CHROME_PRESS)}
          style={{ height: CHROME.row, gap: CHROME.gap }}
        >
          <KitAvatar src={account?.avatarSrc} name={name} size={32} />
          <span className="min-w-0 text-start">
            <span className={`block truncate ${CHROME_TYPE.title}`}>{name}</span>
            {address ? (
              <span className="block truncate font-mono text-footnote text-pax-secondary">
                {address}
              </span>
            ) : null}
          </span>
          <KitChevronDownGlyph />
        </button>
        <Trailing trailing={trailing} max={2} />
      </div>
    </header>
  );
}
