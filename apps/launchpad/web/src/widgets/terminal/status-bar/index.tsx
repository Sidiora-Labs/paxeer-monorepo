'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { Bell, ChevronLeft, ChevronRight, Flame, Globe, Layers, LineChart, Megaphone, Radar, Rss, Settings, Star, Wallet, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconButton } from '@/ui/primitives';
import { HotCalloutsPanel } from '@/widgets/social/hot-callouts-panel';
import { AlertsPanel } from './alerts-panel';
import { BalancesCluster, CommunityLinks } from './balances';
import { terminalViewPath } from '../sub-nav';
import { ConnectionPill } from './connection';
import { isTerminalPanel, terminalOpenPanelEvent, terminalResetColumnsEvent, type TerminalPanel } from './model';
import { FeedPanel, MissingOperationPanel, PnlPanel, TrendingPanel, WatchlistPanel } from './panels';

type Tool = { kind: 'panel'; id: TerminalPanel; label: string; icon: LucideIcon } | { kind: 'link'; href: string; label: string; icon: LucideIcon };

const tools: readonly Tool[] = [
  { kind: 'panel', id: 'watchlist', label: 'Watchlist', icon: Star },
  { kind: 'panel', id: 'wallets', label: 'Wallets tracker', icon: Wallet },
  { kind: 'panel', id: 'pnl', label: 'PnL tracker', icon: LineChart },
  { kind: 'panel', id: 'feed', label: 'Feed', icon: Rss },
  { kind: 'link', href: terminalViewPath('trenches'), label: 'Trenches', icon: Layers },
  { kind: 'panel', id: 'alpha', label: 'Alpha tracker', icon: Radar },
  { kind: 'panel', id: 'alerts', label: 'Price alerts', icon: Bell },
  { kind: 'panel', id: 'trending', label: 'Trending', icon: Flame },
  { kind: 'panel', id: 'callouts', label: 'Callouts', icon: Megaphone },
];

const panelTitles: Record<TerminalPanel, string> = {
  watchlist: 'Watchlist', wallets: 'Wallets tracker', pnl: 'PnL tracker', feed: 'Feed', alpha: 'Alpha tracker',
  alerts: 'Price alerts', trending: 'Trending', callouts: 'Callouts',
};

const { width: PANEL_WIDTH, inset: PANEL_INSET } = launchpadGeometry.statusPanel;
const toolClass = 'inline-flex min-h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs font-semibold text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [&_svg]:size-icon-sm';

function panelBody(id: TerminalPanel, pool: string | null): ReactNode {
  switch (id) {
    case 'watchlist': return <WatchlistPanel />;
    case 'pnl': return <PnlPanel />;
    case 'feed': return <FeedPanel />;
    case 'trending': return <TrendingPanel />;
    case 'alerts': return <AlertsPanel poolAddress={pool} />;
    case 'callouts': return <HotCalloutsPanel poolAddress={pool} initialFeed={pool ? 'coin' : 'hot'} />;
    case 'wallets': return <MissingOperationPanel title="Wallets tracker" operation="tracked-wallet activity (no contract operation)" message="Wallet tracking is coming soon." />;
    case 'alpha': return <MissingOperationPanel title="Alpha tracker" operation="smart-money signals (no contract operation)" message="Alpha tracking is coming soon." />;
  }
}

const settingsItems: readonly { id: string; label: string; onSelect(): void }[] = [
  { id: 'reset-columns', label: 'Reset column layout', onSelect: () => window.dispatchEvent(new CustomEvent(terminalResetColumnsEvent)) },
];

/**
 * Settings menu of the status bar. The bar sits on the bottom edge of the
 * terminal (above the phone navigation), so the menu opens upwards from the
 * bar's top edge, inside the bar, like the tool panels: a menu placed below
 * the trigger lands off-screen on desktop and over the phone navigation.
 */
function SettingsMenu({ barRef }: { barRef: RefObject<HTMLDivElement | null> }) {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState<number>(PANEL_INSET);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  const toggle = () => {
    const bar = barRef.current, trigger = triggerRef.current;
    if (!open && bar && trigger) setLeft(Math.max(PANEL_INSET, trigger.getBoundingClientRect().left - bar.getBoundingClientRect().left));
    setOpen(current => !current);
  };
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const bar = barRef.current, menu = menuRef.current;
    const maxLeft = bar && menu ? bar.clientWidth - menu.offsetWidth - PANEL_INSET : 0;
    if (maxLeft >= PANEL_INSET) setLeft(current => Math.min(current, maxLeft));
    itemRefs.current[0]?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close(true); } };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer); };
  }, [open, close, barRef]);

  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter((item): item is HTMLButtonElement => item !== null);
    const index = items.findIndex(item => item === document.activeElement);
    const move = (next: number) => { event.preventDefault(); items[(next + items.length) % items.length]?.focus(); };
    if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
    else if (event.key === 'Tab') close(false);
  };

  return (
    <>
      <button ref={triggerRef} type="button" aria-label="Terminal settings" title="Terminal settings" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        onClick={toggle}
        onKeyDown={event => { if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); toggle(); } }}
        className={cn(toolClass, 'h-6', open && 'bg-surface-3 text-text hover:bg-surface-3')}>
        <Settings aria-hidden="true" />
      </button>
      {open ? (
        <div ref={menuRef} id={menuId} role="menu" aria-label="Terminal settings" onKeyDown={onMenuKey}
          style={{ left, maxWidth: `calc(100% - ${2 * PANEL_INSET}px)` }}
          className="sl-floating absolute bottom-full z-[var(--sl-z-dropdown)] mb-1 min-w-[min(var(--sl-menu-min-width),calc(100%-var(--sl-space-2)))] max-h-[var(--sl-dialog-max-height)] overflow-y-auto rounded-md p-1">
          {settingsItems.map((item, index) => (
            <button key={item.id} ref={node => { itemRefs.current[index] = node; }} type="button" role="menuitem" tabIndex={index === 0 ? 0 : -1}
              onClick={() => { item.onSelect(); close(true); }}
              className="flex min-h-10 w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-base text-text transition-colors duration-fast hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus">
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

type ToolEdges = { start: boolean; end: boolean };

/**
 * Which ends of the tool strip hide tools. The strip scrolls without a
 * scrollbar, so at narrow widths (and beside the balances cluster) the tools
 * past its edge would otherwise be unreachable by pointer.
 */
function useToolEdges(stripRef: RefObject<HTMLDivElement | null>): ToolEdges {
  const [edges, setEdges] = useState<ToolEdges>({ start: false, end: false });
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const measure = () => {
      const hidden = strip.scrollWidth - strip.clientWidth;
      const start = hidden > 1 && strip.scrollLeft > 1;
      const end = hidden > 1 && strip.scrollLeft < hidden - 1;
      setEdges(current => (current.start === start && current.end === end ? current : { start, end }));
    };
    measure();
    strip.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(strip);
    if (strip.firstElementChild) observer?.observe(strip.firstElementChild);
    return () => { strip.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); observer?.disconnect(); };
  }, [stripRef]);
  return edges;
}

function scrollTools(strip: HTMLDivElement | null, direction: 1 | -1) {
  if (!strip) return;
  const left = direction * Math.max(strip.clientWidth * 0.75, 48);
  if (typeof strip.scrollBy === 'function') strip.scrollBy({ left, behavior: 'smooth' });
  else strip.scrollLeft += left;
}

/**
 * Terminal status bar (28 tall, surface-2): connection pill, settings, tool
 * buttons that open one popover panel at a time above the bar, wallet
 * balances and community links. Other packages open a panel with
 * `window.dispatchEvent(new CustomEvent('sidiora:terminal-open-panel', { detail: 'alerts' }))`.
 */
export default function TerminalStatusBar({ poolAddress }: { poolAddress: string | null }) {
  const pool = poolAddress && /^0x[0-9a-fA-F]{40}$/.test(poolAddress) ? poolAddress.toLowerCase() : null;
  const [open, setOpen] = useState<TerminalPanel | null>(null);
  const [left, setLeft] = useState<number>(PANEL_INSET);
  const barRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const edges = useToolEdges(stripRef);
  const triggers = useRef(new Map<TerminalPanel, HTMLButtonElement>());
  const baseId = useId();

  const show = useCallback((id: TerminalPanel) => {
    const bar = barRef.current, trigger = triggers.current.get(id);
    if (bar && trigger) {
      const barBox = bar.getBoundingClientRect(), box = trigger.getBoundingClientRect();
      const width = Math.min(PANEL_WIDTH, barBox.width - 2 * PANEL_INSET);
      setLeft(Math.max(PANEL_INSET, Math.min(box.left - barBox.left, barBox.width - width - PANEL_INSET)));
    }
    setOpen(id);
  }, []);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(current => {
      if (current && restoreFocus) triggers.current.get(current)?.focus();
      return null;
    });
  }, []);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      if (isTerminalPanel(detail)) show(detail);
    };
    window.addEventListener(terminalOpenPanelEvent, onOpen);
    return () => window.removeEventListener(terminalOpenPanelEvent, onOpen);
  }, [show]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close(true); } };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || panelRef.current?.contains(target)) return;
      for (const trigger of triggers.current.values()) if (trigger.contains(target)) return;
      if (target instanceof Element && target.closest('[role="menu"],[role="dialog"][aria-modal="true"],[role="tooltip"]')) return;
      close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer); };
  }, [open, close]);

  const panelId = (id: TerminalPanel) => `${baseId}-panel-${id}`;

  return (
    <div ref={barRef} role="toolbar" aria-label="Terminal status bar" className="relative flex min-h-7 w-full shrink-0 flex-wrap items-center gap-2 bg-surface-2 px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <ConnectionPill poolAddress={pool} />
        <SettingsMenu barRef={barRef} />
        {edges.start ? (
          <button type="button" aria-label="Show earlier terminal tools" title="Show earlier terminal tools" onClick={() => scrollTools(stripRef.current, -1)} className={toolClass}>
            <ChevronLeft aria-hidden="true" />
          </button>
        ) : null}
        <div ref={stripRef} data-terminal-tools className="scrollbar-none min-w-0 flex-1 overflow-x-auto">
          <div className="flex w-max items-center gap-0.5">
          {tools.map(tool => {
            const Icon = tool.icon;
            if (tool.kind === 'link') {
              return <Link prefetch={false} key={tool.href} href={tool.href} className={toolClass}><Icon aria-hidden="true" />{tool.label}</Link>;
            }
            const pressed = open === tool.id;
            return (
              <button key={tool.id} type="button" ref={node => { if (node) triggers.current.set(tool.id, node); else triggers.current.delete(tool.id); }}
                aria-haspopup="dialog" aria-expanded={pressed} aria-controls={pressed ? panelId(tool.id) : undefined}
                onClick={() => (pressed ? close(false) : show(tool.id))}
                className={cn(toolClass, pressed && 'bg-surface-3 text-text hover:bg-surface-3')}>
                <Icon aria-hidden="true" />{tool.label}
              </button>
            );
          })}
          </div>
        </div>
        {edges.end ? (
          <button type="button" aria-label="Show more terminal tools" title="Show more terminal tools" onClick={() => scrollTools(stripRef.current, 1)} className={toolClass}>
            <ChevronRight aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="hidden min-w-0 max-w-full flex-wrap items-center gap-3 lg:flex">
        <BalancesCluster />
        <div className="flex items-center gap-0.5">
          <CommunityLinks />
        </div>
        <span className="inline-flex items-center gap-1 text-xs text-text-muted" title="Only English is available">
          <Globe aria-hidden="true" className="size-icon-sm" />English
        </span>
      </div>
      {open ? (
        <div ref={panelRef} id={panelId(open)} role="dialog" aria-modal="false" aria-labelledby={`${panelId(open)}-title`} tabIndex={-1}
          style={{ left, width: `min(${PANEL_WIDTH}px, calc(100% - var(--sl-space-2)))` }}
          className="sl-floating absolute bottom-full z-[var(--sl-z-dropdown)] mb-1 flex max-h-[var(--sl-page-min-height)] flex-col rounded-md focus-visible:outline-2 focus-visible:outline-focus">
          <header className="flex min-h-9 shrink-0 items-center gap-2 pl-3 pr-1">
            <h2 id={`${panelId(open)}-title`} className="min-w-0 flex-1 truncate text-sm font-semibold text-text">{panelTitles[open]}</h2>
            <IconButton label={`Close ${panelTitles[open]}`} icon={<X />} size="sm" onClick={() => close(true)} />
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">{panelBody(open, pool)}</div>
        </div>
      ) : null}
    </div>
  );
}
