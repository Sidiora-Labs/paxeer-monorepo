'use client';

import { createContext, type ReactNode, type RefObject } from 'react';
import type {
  ShellRoute,
  ShellRouteName,
  SheetRoute,
  PushedRoute,
  TabRoute,
} from '@/domains/shell';
import type { Interface } from '@/theme/interface';
import type { RouteInput, ShellFrame, ShellLocation } from './navigator';

export type HeaderVariant =
  | 'root-account'
  | 'root-search'
  | 'pushed'
  | 'sheet-root'
  | 'sheet-pushed'
  | 'sheet-root-search';

export interface HeaderAction {
  /** An icon name of the wallet icon set, or a node. */
  icon: string | ReactNode;
  label: string;
  onPress(): void;
  disabled?: boolean;
}

export interface HeaderSearch {
  value: string;
  placeholder: string;
  onChange(value: string): void;
  onFocusChange?(focused: boolean): void;
}

export interface HeaderConfig {
  variant: HeaderVariant;
  /** nav-title; ignored by root-account. */
  title?: string;
  /** root: up to 2 actions or one node; other variants: at most 1 action. */
  trailing?: HeaderAction[] | ReactNode;
  search?: HeaderSearch;
  /** Return true when handled (for example leaving an in-page step). */
  onBack?(): boolean | void;
  /**
   * Shell extension for views hosted unchanged that still draw their own header:
   * the shell header is not drawn for the frame (a drag band stays in sheets).
   */
  hidden?: boolean;
  /** root and sheet-root variants: the large title row that collapses into the bar. */
  largeTitle?: boolean;
  /** pushed and sheet-pushed variants: the Back control shows but is disabled (a step is running). */
  backDisabled?: boolean;
}

export interface ToastInput {
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'destructive';
  icon?: string;
  action?: { label: string; onPress(): void };
  /** Default 2000 ms. */
  duration?: number;
}

export type FrameKind = 'tab-root' | 'pushed' | 'sheet-root' | 'sheet-page';

/** The location as views read it: the active tab's stack is also given as `stack`. */
export interface ShellLocationView extends ShellLocation {
  readonly stack: readonly ShellRoute[];
}

export interface ShellApi {
  location: ShellLocationView;
  /** In-session history entries below the current one (0 on a cold load). */
  depth: number;
  switchTab(tab: TabRoute): void;
  push(route: RouteInput<PushedRoute>): void;
  pop(): void;
  replace(route: RouteInput): void;
  popToRoot(): void;
  openSheet(route: RouteInput<SheetRoute>, opts?: { page?: string; standalone?: boolean }): void;
  pushSheetPage(page: string | RouteInput<SheetRoute>): void;
  closeSheet(opts?: { all?: boolean }): void;
  setHeader(config: HeaderConfig): void;
  setTabBarHidden(reason: string, hidden: boolean): void;
  setDirty(dirty: boolean): void;
  openOverlay(id: string): () => void;
  toast(input: ToastInput): { id: string; dismiss(): void };
  openExplorer(path: string): void;
  openTrade(pool: string): void;
  /** Widget-style navigation (the adapters of hosted views): tab, push or sheet by route kind. */
  navigate(route: RouteInput): void;
  /** The interface the shell is presented in; inside a layout it is never null. */
  interface: Interface;
  /** Current flow reasons; useShellHolds subscribes to changes without changing the shell API. */
  holds: readonly string[];
  /**
   * Says a flow is in progress (typed amount, send, swap, sign-in, signing, a dirty form).
   * Counted per reason; returns release(), which is harmless when called again. While any
   * hold exists the size-change watch does not reload and a sheet cannot be dragged away.
   */
  hold(reason: string): () => void;
  /**
   * Opens a page outside the shell (an origin-relative path inside the app, such as
   * `/surfaces/bridge/`) through the router, under the rules of a tab switch: a dirty sheet
   * asks to discard first; while any hold exists nothing happens.
   */
  openPage(path: string): void;
}

/** Provider-level API: frame-bound calls take the frame id explicitly. */
export interface ShellCore extends Omit<ShellApi, 'setHeader' | 'setDirty'> {
  setHeaderFor(frameId: string, config: HeaderConfig | null): void;
  setDirtyFor(sheetId: string, dirty: boolean): void;
  setPinnedFor(frameId: string, heightPt: number): void;
  setScrolledFor(frameId: string, scrolled: boolean): void;
  registerFrame(frameId: string, element: HTMLDivElement | null): void;
  /** Re-tap of the active tab (tab bar). */
  retap(tab: TabRoute): void;
  /** The discard prompt answer. */
  resolveDiscard(discard: boolean): void;
}

/** Presentation state the chrome reads (header configs, tab bar, pinned heights). */
export interface ShellChromeState {
  headers: Readonly<Record<string, HeaderConfig>>;
  scrolled: Readonly<Record<string, boolean>>;
  pinned: Readonly<Record<string, number>>;
  tabBarHidden: boolean;
  keyboardOpen: boolean;
  dirty: ReadonlySet<string>;
}

export interface FrameInfo {
  id: string;
  kind: FrameKind;
  isTop: boolean;
  /** The sheet this frame belongs to (its first frame id), or null on a tab stack. */
  sheetId: string | null;
  route: ShellRoute;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The containing sheet already stands above the keyboard. */
  keyboardLifted?: boolean;
}

export const ShellCoreContext = createContext<ShellCore | null>(null);
export const ShellChromeContext = createContext<ShellChromeState | null>(null);
export const FrameContext = createContext<FrameInfo | null>(null);

export type { ShellFrame, ShellLocation, ShellRouteName };
