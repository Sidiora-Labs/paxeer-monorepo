'use client';

/**
 * The active tab's stack: every frame stays mounted. A push slides the new page in from the
 * trailing edge while the page beneath moves to −30 %; a pop is the reverse. A drag from the
 * left edge of a pushed page pops it. A tab switch is instant; under reduced motion nothing moves.
 */
import { AnimatePresence, motion, useDragControls, useReducedMotion, type PanInfo } from 'framer-motion';
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { TAB_ITEMS } from '@/components/nav/items';
import { ShellHeader, type ShellHeaderAccount } from '@/components/nav/ShellHeader';
import type { TabRoute } from '@/domains/shell';
import type { HeaderConfig } from './context';
import { defaultHeader, Frame } from './ShellFrame';
import { CHROME, cn, shellMotion } from './kit';
import { PHONE_WORDING } from './phoneWording';
import type { ShellFrame } from './navigator';
import { useShellChrome, useShellCore } from './useShell';

/** Edge zone and finish thresholds of the back swipe. */
export const EDGE_ZONE = 20;
export const SWIPE_FINISH_RATIO = 0.35;
export const SWIPE_FINISH_VELOCITY = 500;

export function swipeFinishes(offsetX: number, velocityX: number, width: number): boolean {
  return offsetX > width * SWIPE_FINISH_RATIO || velocityX > SWIPE_FINISH_VELOCITY;
}

/** The label of a tab, as the tab bar shows it. */
export function tabLabel(tab: TabRoute): string {
  const item = TAB_ITEMS.find((entry) => entry.route === tab);
  return item ? PHONE_WORDING.tab(item.labelKey) : '';
}

/**
 * The header of a frame the view has not configured. Tab roots other than Wallet carry the large
 * title of their tab (the Wallet tab is headed by the account switcher and its total).
 */
export function stackDefaultHeader(tab: TabRoute, isRoot: boolean): HeaderConfig {
  if (!isRoot) return defaultHeader('pushed');
  if (tab === 'portfolio') return defaultHeader('tab-root');
  return { variant: 'root-account', title: tabLabel(tab), largeTitle: true };
}

/** Set on the tab's stack while a back swipe runs, so the page beneath shows. */
const DRAGGING_ATTR = 'data-shell-dragging';

/** Where a layer of the stack stands: entering/leaving at the trailing edge, beneath at −30 %. */
export function layerOffset(index: number, length: number): '0%' | '-30%' {
  return index < length - 1 ? (shellMotion.under as '-30%') : '0%';
}

function FrameHeader({
  config,
  frameId,
  heading,
  account,
  onBack,
}: {
  config: HeaderConfig;
  frameId: string;
  heading: string;
  account: ShellHeaderAccount;
  onBack(): void;
}) {
  if (config.hidden) return null;
  const back = () => {
    if (config.onBack?.() === true) return;
    onBack();
  };
  const backDisabled = 'backDisabled' in config ? Boolean((config as { backDisabled?: boolean }).backDisabled) : false;
  return (
    <ShellHeader
      variant={config.variant}
      title={config.title}
      trailing={config.trailing}
      search={config.search}
      largeTitle={config.largeTitle}
      backDisabled={backDisabled}
      account={account}
      onBack={back}
      titleId={`shell-title-${frameId}`}
      heading={heading}
    />
  );
}

function PushedLayer({
  frame,
  index,
  length,
  topSurface,
  header,
  heading,
  account,
}: {
  frame: ShellFrame;
  index: number;
  length: number;
  topSurface: boolean;
  header: HeaderConfig;
  heading: string;
  account: ShellHeaderAccount;
}) {
  const core = useShellCore();
  const reduce = useReducedMotion() ?? false;
  const controls = useDragControls();
  const layer = useRef<HTMLDivElement | null>(null);
  const isRoot = index === 0;
  const isTop = index === length - 1;
  const startEdgeDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isTop || isRoot || reduce) return;
    // The page beneath is hidden once it settles; a back swipe shows it while the finger moves.
    const stack = layer.current?.closest('[data-shell-tab]');
    stack?.setAttribute(DRAGGING_ATTR, '');
    window.addEventListener('pointerup', () => stack?.removeAttribute(DRAGGING_ATTR), { once: true });
    window.addEventListener('pointercancel', () => stack?.removeAttribute(DRAGGING_ATTR), { once: true });
    controls.start(event);
  };
  const onDragEnd = (_event: unknown, info: PanInfo) => {
    const width = layer.current?.getBoundingClientRect().width ?? window.innerWidth;
    if (swipeFinishes(info.offset.x, info.velocity.x, width)) core.pop();
  };
  const offset = layerOffset(index, length);
  const beneath = offset !== '0%';
  useLayoutEffect(() => {
    const element = layer.current;
    if (!element) return;
    if (beneath) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
  }, [beneath]);
  // A page moving beneath follows the push; one coming back follows the pop.
  const transition = reduce ? shellMotion.none : offset === '0%' ? shellMotion.pop : shellMotion.push;
  return (
    <motion.div
      ref={layer}
      data-shell-layer={beneath ? 'beneath' : 'top'}
      aria-hidden={beneath || undefined}
      className={cn(
        'absolute inset-0',
        // Hidden after the push has carried it to −30 %; shown at once when it comes back.
        beneath && 'invisible [transition:visibility_0s_linear_var(--motion-push)] in-data-[shell-dragging]:visible'
      )}
      style={{ zIndex: index, backgroundColor: 'var(--color-surface-page)' }}
      drag={!isRoot && isTop && !reduce ? 'x' : false}
      dragControls={controls}
      dragListener={false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={{ left: 0, right: 1 }}
      dragSnapToOrigin
      onDragEnd={onDragEnd}
      initial={isRoot ? false : { x: '100%' }}
      animate={{ x: offset, transition: isTop && !isRoot && !reduce ? shellMotion.push : transition }}
      exit={{ x: '100%', transition: reduce ? shellMotion.none : shellMotion.pop }}
    >
      <Frame
        frame={frame}
        kind={isRoot ? 'tab-root' : 'pushed'}
        isTop={isTop}
        topSurface={topSurface}
        sheetId={null}
        header={header}
        before={
          <FrameHeader config={header} frameId={frame.id} heading={heading} account={account} onBack={core.pop} />
        }
      />
      {!isRoot && isTop ? (
        <div
          aria-hidden="true"
          data-shell-edge=""
          onPointerDown={startEdgeDrag}
          className="absolute inset-y-0 left-0"
          style={{ width: EDGE_ZONE, zIndex: CHROME.zHeader, touchAction: 'pan-y' }}
        />
      ) : null}
    </motion.div>
  );
}

export function TabStackView({ account }: { account: ShellHeaderAccount }) {
  const core = useShellCore();
  const chrome = useShellChrome();
  const { location } = core;
  const stack = location.stacks[location.tab];
  const sheetsOpen = location.sheets.length > 0;
  const heading = tabLabel(location.tab);
  return (
    // Keyed by tab: a switch replaces the stack at once (no transition).
    <div key={location.tab} className="absolute inset-0 overflow-hidden" data-shell-tab={location.tab}>
      <AnimatePresence initial={false}>
        {stack.map((frame, index) => {
          const isTop = index === stack.length - 1;
          const header = chrome.headers[frame.id] ?? stackDefaultHeader(location.tab, index === 0);
          return (
            <PushedLayer
              key={frame.id}
              frame={frame}
              index={index}
              length={stack.length}
              topSurface={isTop && !sheetsOpen}
              header={header}
              heading={index === 0 ? heading : ''}
              account={account}
            />
          );
        })}
      </AnimatePresence>
    </div>
  );
}
