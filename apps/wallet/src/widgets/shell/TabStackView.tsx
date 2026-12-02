'use client';

/**
 * The active tab's stack: every frame stays mounted. A push slides the new page in from the
 * trailing edge while the page beneath moves to −30 %; a pop is the reverse. A drag from the
 * left edge of a pushed page pops it. A tab switch is instant; under reduced motion nothing moves.
 */
import {
  AnimatePresence,
  motion,
  useReducedMotionConfig,
  useMotionValue,
  useTransform,
  type MotionValue,
  animate as animateValue,
} from 'framer-motion';
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TAB_ITEMS } from '@/components/nav/items';
import { ShellHeader, type ShellHeaderAccount } from '@/components/nav/ShellHeader';
import type { TabRoute } from '@/domains/shell';
import { usePlatform } from '@/theme/interface';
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
  return offsetX > 0 && (offsetX > width * SWIPE_FINISH_RATIO || velocityX > SWIPE_FINISH_VELOCITY);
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

export function stackPageTitle(
  tab: TabRoute,
  isRoot: boolean,
  header?: HeaderConfig
): string | undefined {
  return header?.title || (isRoot ? tabLabel(tab) : undefined);
}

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
  const core = useShellCore();
  if (config.hidden) return null;
  const back = () => {
    if (core.holds.length > 0 || config.backDisabled) return;
    if (config.onBack?.() === true) return;
    onBack();
  };
  const backDisabled = core.holds.length > 0 || Boolean(config.backDisabled);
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
  active,
  dragging,
  progress,
  onDragging,
}: {
  frame: ShellFrame;
  index: number;
  length: number;
  topSurface: boolean;
  header: HeaderConfig;
  heading: string;
  account: ShellHeaderAccount;
  active: boolean;
  dragging: boolean;
  progress: MotionValue<number>;
  onDragging(value: boolean): void;
}) {
  const core = useShellCore();
  const reduce = useReducedMotionConfig() ?? false;
  const x = useMotionValue(0);
  const dragCleanup = useRef<(() => void) | null>(null);
  const platform = usePlatform();
  const underX = useTransform(progress, (value) => `${-30 * (1 - value)}%`);
  const layer = useRef<HTMLDivElement | null>(null);
  const isRoot = index === 0;
  const isTop = index === length - 1;
  const swipeEnabled =
    core.interface === 'phone' &&
    platform === 'ios' &&
    active &&
    isTop &&
    !isRoot &&
    topSurface &&
    core.holds.length === 0 &&
    !header.backDisabled &&
    core.location.overlay === null;
  const startEdgeDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!swipeEnabled || event.button !== 0) return;
    dragCleanup.current?.();
    const startX = event.clientX;
    const startY = event.clientY;
    const width = layer.current?.getBoundingClientRect().width || window.innerWidth;
    let lastX = startX;
    let lastTime = event.timeStamp;
    let velocity = 0;
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', cancel);
      dragCleanup.current = null;
    };
    const settle = () => {
      cleanup();
      onDragging(false);
      progress.set(0);
      animateValue(x, 0, reduce ? shellMotion.none : shellMotion.pop);
    };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== event.pointerId) return;
      const offsetX = Math.max(0, pointer.clientX - startX);
      if (Math.abs(pointer.clientY - startY) > offsetX) {
        settle();
        return;
      }
      const elapsed = pointer.timeStamp - lastTime;
      if (elapsed > 0) velocity = ((pointer.clientX - lastX) * 1000) / elapsed;
      lastX = pointer.clientX;
      lastTime = pointer.timeStamp;
      pointer.preventDefault();
      x.set(offsetX);
      progress.set(Math.min(1, offsetX / width));
    };
    const end = (pointer: PointerEvent) => {
      if (pointer.pointerId !== event.pointerId) return;
      const offsetX = Math.max(0, pointer.clientX - startX);
      const speed = pointer.timeStamp - lastTime > 100 ? 0 : velocity;
      settle();
      if (swipeFinishes(offsetX, speed, width) && header.onBack?.() !== true) core.pop();
    };
    const cancel = () => settle();
    dragCleanup.current = settle;
    onDragging(true);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', cancel);
  };
  useLayoutEffect(() => {
    if (!swipeEnabled) dragCleanup.current?.();
  }, [swipeEnabled]);
  useLayoutEffect(() => () => dragCleanup.current?.(), []);
  const offset = layerOffset(index, length);
  const beneath = offset !== '0%';
  useLayoutEffect(() => {
    const element = layer.current;
    if (!element) return;
    const frameElement = element.querySelector<HTMLElement>('[data-frame-id]');
    frameElement?.style.removeProperty('visibility');
    frameElement?.style.removeProperty('transition');
    if (beneath || !active) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
  }, [active, beneath, topSurface]);
  // A page moving beneath follows the push; one coming back follows the pop.
  const transition = reduce
    ? shellMotion.none
    : offset === '0%'
      ? shellMotion.pop
      : shellMotion.push;
  return (
    <motion.div
      ref={layer}
      data-shell-layer={beneath ? 'beneath' : 'top'}
      aria-hidden={beneath || !active || undefined}
      className={cn(
        'absolute inset-0',
        // Hidden after the push has carried it to −30 %; shown at once when it comes back.
        beneath &&
          'invisible [transition:visibility_0s_linear_var(--motion-push)] in-data-[shell-dragging]:visible'
      )}
      style={{
        zIndex: index,
        backgroundColor: 'var(--color-surface-page)',
        x: dragging && index === length - 2 ? underX : x,
      }}
      initial={isRoot ? false : { x: '100%' }}
      animate={
        dragging && index === length - 2
          ? undefined
          : { x: offset, transition: isTop && !isRoot && !reduce ? shellMotion.push : transition }
      }
      exit={{ x: '100%', transition: reduce ? shellMotion.none : shellMotion.pop }}
    >
      <Frame
        frame={frame}
        kind={isRoot ? 'tab-root' : 'pushed'}
        isTop={isTop && active}
        topSurface={topSurface}
        sheetId={null}
        header={header}
        before={
          <FrameHeader
            config={header}
            frameId={frame.id}
            heading={heading}
            account={account}
            onBack={core.pop}
          />
        }
      />
      {swipeEnabled ? (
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

function TabStack({
  tab,
  active,
  account,
}: {
  tab: TabRoute;
  active: boolean;
  account: ShellHeaderAccount;
}) {
  const core = useShellCore();
  const chrome = useShellChrome();
  const stack = core.location.stacks[tab];
  const [dragging, setDragging] = useState(false);
  const progress = useMotionValue(0);
  const wrapper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (active) wrapper.current?.removeAttribute('inert');
    else wrapper.current?.setAttribute('inert', '');
  }, [active]);
  return (
    <div
      ref={wrapper}
      hidden={!active}
      aria-hidden={!active || undefined}
      className="absolute inset-0 overflow-hidden"
      data-shell-tab={tab}
      data-shell-dragging={dragging ? '' : undefined}
    >
      <AnimatePresence initial={false}>
        {stack.map((frame, index) => (
          <PushedLayer
            key={frame.id}
            frame={frame}
            index={index}
            length={stack.length}
            active={active}
            dragging={dragging}
            progress={progress}
            onDragging={setDragging}
            topSurface={active && index === stack.length - 1 && core.location.sheets.length === 0}
            header={chrome.headers[frame.id] ?? stackDefaultHeader(tab, index === 0)}
            heading={index === 0 ? tabLabel(tab) : ''}
            account={account}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

export function TabStackView({ account }: { account: ShellHeaderAccount }) {
  const { location } = useShellCore();
  const visited = useRef(new Set<TabRoute>());
  visited.current.add(location.tab);
  return [...visited.current].map((tab) => (
    <TabStack key={tab} tab={tab} active={tab === location.tab} account={account} />
  ));
}
