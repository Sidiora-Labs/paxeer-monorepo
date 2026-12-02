'use client';

/**
 * The command palette of the desktop interface: one search field from which every page, action,
 * account, token, setting and contact is reached. A modal on the overlay layer, drawn here (the
 * overlay kit's dialog is centred and 420–512 wide; the palette sits at a fixed top and is wider).
 *
 * The search field is a combobox that owns a listbox: arrow keys, Home and End move the active
 * option (`aria-activedescendant`), Enter runs it, Escape closes; focus stays in the field and
 * goes back to where it was when the palette closes. Nothing is drawn on the phone interface.
 */

import { hideSiblings, lockScroll } from '@/components/ui/overlay/layers';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';

import {
  MOTION_TOKENS_MS,
  motionEase,
  paletteEnterFrom,
  paletteEnterSpring,
  paletteHighlightSpring,
} from '@/theme/motion';
import { TAB_ITEMS } from '@/components/nav/items';
import { useTheme } from '@/theme/ThemeProvider';
import { useWallet } from '@/wallet/WalletProvider';
import { useShell } from '@/widgets/shell/useShell';
import type { ShellApi } from '../../context';
import { BUILTIN_SEQUENCES, BUILTIN_SOURCE, builtinItems } from './builtins';
import { GROUP_GLYPH, PALETTE_STROKE, PaletteGlyph } from './PaletteGlyph';
import { MAX_TOTAL, rankItems } from './rank';
import {
  PALETTE_GROUPS,
  closePalette,
  collectPaletteItems,
  ensureShortcuts,
  getPaletteState,
  getRecentKeys,
  getServerPaletteState,
  recordRecent,
  registerPaletteItems,
  setPaletteRelease,
  setPaletteShell,
  subscribePalette,
  subscribePaletteSources,
  RECENT_LIMIT,
  type CollectedItem,
  type PaletteGroup,
} from './registry';
import { ACTION_SHORTCUTS, PALETTE_DIALOG_ATTRIBUTE, SEQUENCE_LEADER } from './shortcuts';
import { PALETTE_CLASSES as C } from './styles';
import { paletteText, type PaletteWordingKey } from './wording';

type SectionId = PaletteGroup | 'recent';

interface Section {
  id: SectionId;
  rows: CollectedItem[];
}

const GROUP_LABEL: Record<SectionId, PaletteWordingKey> = {
  recent: 'group.recent',
  pages: 'group.pages',
  actions: 'group.actions',
  accounts: 'group.accounts',
  tokens: 'group.tokens',
  settings: 'group.settings',
  contacts: 'group.contacts',
};

/** The sections the palette shows for a query. An empty query shows recent items, then the pages. */
/** The tab pages in the order of `TAB_ITEMS`, then Names and Settings. */
const LEADING_PAGES: readonly string[] = [
  ...TAB_ITEMS.map((t) => `${BUILTIN_SOURCE}:page-${t.route}`),
  `${BUILTIN_SOURCE}:page-names`,
  `${BUILTIN_SOURCE}:page-settings`,
];

/**
 * The order of an empty query: in Pages, the shell's tab pages, then Names and Settings, then
 * every other page (built-in or registered by a view) by title; other groups keep their registration order.
 */
export function emptyQueryOrder(items: readonly CollectedItem[]): CollectedItem[] {
  const lead = (i: CollectedItem) => {
    const at = LEADING_PAGES.indexOf(i.key);
    return at < 0 ? LEADING_PAGES.length : at;
  };
  const pages = items
    .filter((i) => i.group === 'pages')
    .sort(
      (a, b) =>
        lead(a) - lead(b) ||
        a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
        a.order - b.order
    );
  return [...pages, ...items.filter((i) => i.group !== 'pages')].map((item, order) => ({
    ...item,
    order,
  }));
}

export function paletteSections(
  items: readonly CollectedItem[],
  query: string,
  recentKeys: readonly string[] = []
): Section[] {
  if (query.trim() === '') {
    const byKey = new Map(items.map((i) => [i.key, i]));
    const recent = [...new Set(recentKeys)]
      .map((k) => byKey.get(k))
      .filter((i): i is CollectedItem => Boolean(i))
      .slice(0, RECENT_LIMIT);
    const shown = new Set(recent.map((i) => i.key));
    const sections: Section[] = [];
    if (recent.length) sections.push({ id: 'recent', rows: recent });
    const ranked = rankItems(emptyQueryOrder(items.filter((i) => !shown.has(i.key))), '', {
      groupOrder: ['pages'],
      maxPerGroup: MAX_TOTAL,
      maxTotal: MAX_TOTAL - recent.length,
    });
    for (const s of ranked) sections.push({ id: s.group, rows: s.rows.map((r) => r.item) });
    return sections;
  }
  const groupLabels = Object.fromEntries(
    PALETTE_GROUPS.map((g) => [g, paletteText(GROUP_LABEL[g])])
  ) as Record<PaletteGroup, string>;
  return rankItems(items, query, { groupOrder: PALETTE_GROUPS, groupLabels }).map((s) => ({
    id: s.group,
    rows: s.rows.map((r) => r.item),
  }));
}

function Kbd({ children }: { children: string }) {
  return <kbd className={C.kbd}>{children}</kbd>;
}

function RowShortcut({ item }: { item: CollectedItem }) {
  const action = ACTION_SHORTCUTS.find((shortcut) => shortcut.itemKey === item.key);
  if (action) {
    const key = action.key.toUpperCase();
    const modifier = paletteText('palette.keyAlt');
    const shift = paletteText('palette.keyShift');
    return (
      <span
        className={C.rowKeys}
        data-palette-shortcut=""
        aria-label={paletteText(action.shift ? 'palette.shiftShortcut' : 'palette.shortcut', {
          modifier,
          shift,
          key,
        })}
      >
        <Kbd>{modifier}</Kbd>
        {action.shift ? <Kbd>{shift}</Kbd> : null}
        <Kbd>{key}</Kbd>
      </span>
    );
  }
  if (item.source !== BUILTIN_SOURCE) return null;
  const seq = BUILTIN_SEQUENCES[item.id];
  if (!seq) return null;
  const leader = SEQUENCE_LEADER.toUpperCase();
  const key = seq.key.toUpperCase();
  return (
    <span
      className={C.rowKeys}
      data-palette-shortcut=""
      aria-label={paletteText('palette.sequence', { leader, key })}
    >
      <Kbd>{leader}</Kbd>
      <Kbd>{key}</Kbd>
    </span>
  );
}

function PalettePanel({ shell, closing }: { shell: ShellApi; closing: boolean }) {
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  // React 18 has no `inert` prop: set the attribute while the panel leaves.
  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    if (closing) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [closing]);
  // Read at the opening and again whenever a source is registered or removed while the palette is open: a view
  // that registers late (after its wallet state settles, for example) shows up without a new opening.
  const [items, setItems] = useState(() => collectPaletteItems());
  useEffect(() => {
    if (closing) return;
    setItems(collectPaletteItems());
    return subscribePaletteSources(() => setItems(collectPaletteItems()));
  }, [closing]);
  const [recentKeys] = useState(() => getRecentKeys());
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const sections = useMemo(
    () => paletteSections(items, query, recentKeys),
    [items, query, recentKeys]
  );
  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const count = rows.length;
  const activeIndex = count ? Math.min(active, count - 1) : -1;
  const optionId = (i: number) => `${baseId}-option-${i}`;
  const listboxId = `${baseId}-listbox`;

  // Focus the field on open; while open, the page behind is inert and hidden from assistive technology and
  // its scroll is locked (the overlay kit's counted helpers, shared with any kit layer).
  useLayoutEffect(() => {
    if (closing) return;
    const layer = layerRef.current;
    const showPage = layer ? hideSiblings(layer) : () => {};
    let shown = false;
    const release = () => {
      if (shown) return;
      shown = true;
      showPage();
    };
    setPaletteRelease(release);
    const unlock = lockScroll(layer);
    inputRef.current?.focus({ preventScroll: true });
    return () => {
      release();
      setPaletteRelease(null);
      unlock();
    };
  }, [closing]);

  useEffect(() => {
    if (activeIndex < 0) return;
    const el = document.getElementById(optionId(activeIndex));
    el?.scrollIntoView?.({ block: 'nearest' });
    // optionId depends only on baseId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, baseId]);

  const run = useCallback(
    (index: number) => {
      const item = rows[index];
      if (!item || item.disabled) return;
      recordRecent(item.key);
      closePalette();
      item.run(shell);
    },
    [rows, shell]
  );

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (count) setActive((activeIndex + 1) % count);
        return;
      case 'ArrowUp':
        event.preventDefault();
        if (count) setActive((activeIndex - 1 + count) % count);
        return;
      case 'Home':
        event.preventDefault();
        setActive(0);
        return;
      case 'End':
        event.preventDefault();
        if (count) setActive(count - 1);
        return;
      case 'Enter':
        event.preventDefault();
        if (activeIndex >= 0) run(activeIndex);
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        closePalette();
        return;
      case 'Tab':
        // The field is the only stop inside the palette.
        event.preventDefault();
        return;
      default:
    }
  };

  let index = -1;
  const trimmed = query.trim();

  return (
    <div
      className={C.layer}
      {...{ [PALETTE_DIALOG_ATTRIBUTE]: '' }}
      ref={layerRef}
      aria-hidden={closing || undefined}
    >
      <motion.div
        className={C.scrim}
        aria-hidden="true"
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: closing ? 0 : 1 }}
        transition={{
          duration: (closing ? MOTION_TOKENS_MS['palette-out'] : MOTION_TOKENS_MS.backdrop) / 1000,
          ease: motionEase,
        }}
        onMouseDown={() => closePalette()}
      />
      <motion.div
        role={closing ? undefined : 'dialog'}
        aria-modal={closing ? undefined : true}
        aria-label={paletteText('palette.label')}
        className={C.panel}
        data-palette-panel=""
        // The panel draws its own sizes and focus states; the page-wide touch and ring rules stay out.
        data-ui=""
        initial={reduce ? false : { opacity: 0, ...paletteEnterFrom }}
        animate={closing ? { opacity: 0 } : { opacity: 1, y: 0, scale: 1 }}
        transition={
          closing
            ? { duration: MOTION_TOKENS_MS['palette-out'] / 1000, ease: motionEase }
            : paletteEnterSpring
        }
      >
        <div className={C.searchRow}>
          <span className={C.searchIcon}>
            <PaletteGlyph name="search" />
          </span>
          <input
            ref={inputRef}
            type="text"
            role={closing ? undefined : 'combobox'}
            aria-expanded={count > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            aria-label={paletteText('palette.label')}
            placeholder={paletteText('palette.placeholder')}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className={C.input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            tabIndex={-1}
            className={C.escChip}
            aria-label={paletteText('palette.hintClose')}
            onClick={() => closePalette()}
          >
            <span className={C.escChipFace}>{paletteText('palette.keyEsc')}</span>
          </button>
        </div>

        <div
          id={listboxId}
          role="listbox"
          aria-label={paletteText('palette.results')}
          className={C.list}
          hidden={count === 0}
        >
          {sections.map((section) => {
            const labelId = `${baseId}-group-${section.id}`;
            return (
              <div key={section.id} role="group" aria-labelledby={labelId} className={C.group}>
                <div id={labelId} role="presentation" className={C.groupLabel}>
                  {paletteText(GROUP_LABEL[section.id])}
                </div>
                {section.rows.map((item) => {
                  index += 1;
                  const i = index;
                  const selected = i === activeIndex;
                  return (
                    <div
                      key={item.key}
                      id={optionId(i)}
                      role="option"
                      aria-selected={selected}
                      aria-disabled={item.disabled || undefined}
                      data-active={selected ? '' : undefined}
                      className={item.disabled ? `${C.row} ${C.rowDisabled}` : C.row}
                      onPointerMove={() => {
                        if (!selected) setActive(i);
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => run(i)}
                    >
                      {selected ? (
                        <motion.span
                          layoutId={`${baseId}-highlight`}
                          className={C.rowHighlight}
                          transition={reduce ? { duration: 0 } : paletteHighlightSpring}
                        />
                      ) : null}
                      <span
                        className={C.rowIcon}
                        style={{ strokeWidth: PALETTE_STROKE }}
                        data-palette-icon=""
                      >
                        {item.icon ?? <PaletteGlyph name={GROUP_GLYPH[item.group]} />}
                      </span>
                      <span className={C.rowTitle}>{item.title}</span>
                      {item.hint ? <span className={C.rowHint}>{item.hint}</span> : null}
                      <RowShortcut item={item} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {count === 0 ? (
          <div className={C.state} role="status">
            <p className={C.stateTitle}>
              {trimmed
                ? paletteText('palette.noResultTitle', { query: trimmed })
                : paletteText('palette.emptyTitle')}
            </p>
            <p className={C.stateBody}>
              {trimmed ? paletteText('palette.noResultBody') : paletteText('palette.emptyBody')}
            </p>
          </div>
        ) : null}

        <div className={C.footer} aria-hidden="true">
          <span className={C.footerHint}>
            <Kbd>{paletteText('palette.keyArrows')}</Kbd>
            {paletteText('palette.hintMove')}
          </span>
          <span className={C.footerHint}>
            <Kbd>{paletteText('palette.keyEnter')}</Kbd>
            {paletteText('palette.hintRun')}
          </span>
          <span className={C.footerHint}>
            <Kbd>{paletteText('palette.keyEsc')}</Kbd>
            {paletteText('palette.hintClose')}
          </span>
        </div>
      </motion.div>
    </div>
  );
}

export default function CommandPalette(): JSX.Element {
  const shell = useShell();
  const desktop = shell.interface === 'desktop';
  const state = useSyncExternalStore(subscribePalette, getPaletteState, getServerPaletteState);
  const { resolved, setSelection } = useTheme();

  const { mode, hasLocalWallet, localState } = useWallet();
  const held = shell.holds.length > 0;
  const builtins = useMemo(
    () =>
      builtinItems(
        { current: resolved.id, set: (theme) => setSelection({ theme }) },
        { mode, hasLocalWallet, localState },
        held
      ),
    [resolved.id, setSelection, mode, hasLocalWallet, localState, held]
  );

  useEffect(() => {
    ensureShortcuts();
    return registerPaletteItems(BUILTIN_SOURCE, builtins);
  }, [builtins]);

  useEffect(() => {
    setPaletteShell(shell);
  }, [shell]);
  useEffect(() => () => setPaletteShell(null), []);

  useEffect(() => {
    if (!desktop && state.open) closePalette({ restoreFocus: false });
  }, [desktop, state.open]);

  // The panel stays for its exit (`palette-out`, 0 under reduced motion), inert and without roles.
  const reduce = useReducedMotion() ?? false;
  const [leaving, setLeaving] = useState<number | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (state.open) {
      wasOpen.current = true;
      setLeaving(null);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (reduce) return;
    setLeaving(state.session);
    const t = window.setTimeout(() => setLeaving(null), MOTION_TOKENS_MS['palette-out']);
    return () => window.clearTimeout(t);
  }, [reduce, state.open, state.session]);

  if (!desktop || typeof document === 'undefined') return <></>;
  if (state.open) {
    return createPortal(
      <PalettePanel key={state.session} shell={shell} closing={false} />,
      document.body
    );
  }
  if (leaving === state.session || (wasOpen.current && !reduce)) {
    return createPortal(<PalettePanel key={state.session} shell={shell} closing />, document.body);
  }
  return <></>;
}
