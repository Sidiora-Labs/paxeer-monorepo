'use client';

import { useContext, useEffect, useMemo, useRef, type DependencyList, type RefObject } from 'react';
import {
  FrameContext,
  ShellChromeContext,
  ShellCoreContext,
  type FrameInfo,
  type FrameKind,
  type HeaderConfig,
  type ShellApi,
  type ShellChromeState,
  type ShellCore,
} from './context';
import { CHROME } from './kit';
import { KEYBOARD_INSET, useKeyboardInset } from './useKeyboardInset';

export function useShellCore(): ShellCore {
  const core = useContext(ShellCoreContext);
  if (!core) throw new Error('useShell must be used inside ShellProvider');
  return core;
}

export function useShellChrome(): ShellChromeState {
  const chrome = useContext(ShellChromeContext);
  if (!chrome) throw new Error('useShellChrome must be used inside ShellProvider');
  return chrome;
}

/** Reactive holds of the flows currently running in the shell. */
export function useShellHolds(): readonly string[] {
  return useShellCore().holds;
}

/** The shell API; `setHeader` and `setDirty` act on the frame (and sheet) the caller renders in. */
export function useShell(): ShellApi {
  const core = useShellCore();
  const frame = useContext(FrameContext);
  const frameId = frame?.id ?? null;
  const sheetId = frame?.sheetId ?? null;
  const { setHeaderFor, setDirtyFor } = core;
  const setHeader = useMemo(
    () => (config: HeaderConfig) => {
      if (frameId) setHeaderFor(frameId, config);
    },
    [frameId, setHeaderFor]
  );
  const setDirty = useMemo(
    () => (dirty: boolean) => {
      if (sheetId) setDirtyFor(sheetId, dirty);
    },
    [setDirtyFor, sheetId]
  );
  const latest = useRef(core);
  latest.current = core;
  const {
    location,
    depth,
    interface: shellInterface,
    switchTab,
    push,
    pop,
    replace,
    popToRoot,
    openSheet,
    pushSheetPage,
    closeSheet,
    setTabBarHidden,
    openOverlay,
    toast,
    openExplorer,
    openTrade,
    navigate,
    hold,
    openPage,
  } = core;
  return useMemo(
    () => ({
      location,
      depth,
      interface: shellInterface,
      switchTab,
      push,
      pop,
      replace,
      popToRoot,
      openSheet,
      pushSheetPage,
      closeSheet,
      setTabBarHidden,
      openOverlay,
      toast,
      openExplorer,
      openTrade,
      navigate,
      hold,
      openPage,
      setHeader,
      setDirty,
      get holds() {
        return latest.current.holds;
      },
    }),
    [
      location,
      depth,
      shellInterface,
      switchTab,
      push,
      pop,
      replace,
      popToRoot,
      openSheet,
      pushSheetPage,
      closeSheet,
      setTabBarHidden,
      openOverlay,
      toast,
      openExplorer,
      openTrade,
      navigate,
      hold,
      openPage,
      setHeader,
      setDirty,
    ]
  );
}

/** Sets the header of the frame the caller renders in; recomputed when `deps` change. */
export function useShellHeader(config: HeaderConfig, deps: DependencyList): void {
  const core = useShellCore();
  const frame = useContext(FrameContext);
  const frameId = frame?.id;
  const latest = useRef(config);
  latest.current = config;
  const { setHeaderFor } = core;
  useEffect(() => {
    if (!frameId) return;
    setHeaderFor(frameId, latest.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameId, setHeaderFor, ...deps]);
  useEffect(() => {
    if (!frameId) return;
    return () => setHeaderFor(frameId, null);
  }, [frameId, setHeaderFor]);
}

export function useFrame(): {
  id: string;
  kind: FrameKind;
  isTop: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
} {
  const frame = useContext(FrameContext);
  if (!frame) throw new Error('useFrame must be used inside a shell frame');
  return { id: frame.id, kind: frame.kind, isTop: frame.isTop, scrollRef: frame.scrollRef };
}

export function useFrameInfo(): FrameInfo | null {
  return useContext(FrameContext);
}

/**
 * Reports the height of the pinned action area of the caller's frame; the shell
 * reserves the bottom pad and moves the toast above it.
 */
export function usePinnedArea(heightPt: number): void {
  const core = useShellCore();
  const frame = useContext(FrameContext);
  const frameId = frame?.id;
  const { setPinnedFor } = core;
  useEffect(() => {
    if (!frameId) return;
    setPinnedFor(frameId, heightPt);
  }, [frameId, heightPt, setPinnedFor]);
  useEffect(() => {
    if (!frameId) return;
    return () => setPinnedFor(frameId, 0);
  }, [frameId, setPinnedFor]);
}

/**
 * Where the pinned area of the caller's frame sits (for the kit's `PinnedActions`):
 * 16 above the tab bar over a tab root or pushed page, 16 above inset B in a sheet,
 * 8 above the keyboard; not rendered while a sheet covers the frame.
 */
export function usePinnedPlacement(): {
  bottom: string;
  hidden: boolean;
  zIndex: number;
  position: 'absolute' | 'fixed';
} {
  const chrome = useShellChrome();
  const core = useShellCore();
  const frame = useContext(FrameContext);
  const inSheet = Boolean(frame?.sheetId);
  const keyboard = useKeyboardInset();
  const covered = inSheet
    ? Boolean(frame && core.location.sheets.at(-1)?.[0]?.id !== frame.sheetId)
    : core.location.sheets.length > 0;
  let bottom: string;
  if (chrome.keyboardOpen || keyboard > 0) {
    bottom = frame?.keyboardLifted ? CHROME.gap : `calc(${KEYBOARD_INSET} + ${CHROME.gap})`;
  } else if (inSheet || chrome.tabBarHidden)
    bottom = `calc(${CHROME.safeBottom} + ${CHROME.gutter})`;
  else bottom = `calc(var(--shell-tabbar-h) + ${CHROME.gutter})`;
  return {
    bottom,
    hidden: covered || !frame?.isTop,
    zIndex: 30,
    position: inSheet ? 'absolute' : 'fixed',
  };
}
