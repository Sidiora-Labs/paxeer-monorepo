'use client';

/**
 * Popover anchors of the desktop interface. A control that opens a popover-form route (the
 * account control for `accounts`, a list header's button for `manage-tokens`) registers its
 * element here; while one is mounted the route opens as a popover at it, else as a dialog.
 */
import { useEffect, useMemo, useSyncExternalStore, type RefObject } from 'react';
import type { ShellRouteName } from '@/domains/shell';

const anchors = new Map<ShellRouteName, RefObject<HTMLElement | null>[]>();
const listeners = new Set<() => void>();
let snapshot: ReadonlySet<ShellRouteName> = new Set();
const EMPTY: ReadonlySet<ShellRouteName> = new Set();

function mountedAnchors(): ReadonlySet<ShellRouteName> {
  const next = new Set([...anchors.keys()].filter((name) => desktopAnchor(name) !== null));
  if (next.size !== snapshot.size || [...next].some((name) => !snapshot.has(name))) snapshot = next;
  return snapshot;
}

function publish() {
  mountedAnchors();
  listeners.forEach((listener) => listener());
}

/** Registers an anchor; returns its removal. The latest registration of a route wins. */
export function registerDesktopAnchor(
  route: ShellRouteName,
  ref: RefObject<HTMLElement | null>
): () => void {
  anchors.set(route, [...(anchors.get(route) ?? []), ref]);
  publish();
  return () => {
    const remaining = (anchors.get(route) ?? []).filter((each) => each !== ref);
    if (remaining.length) anchors.set(route, remaining);
    else anchors.delete(route);
    publish();
  };
}

/** The anchor element of a route, or null. */
export function desktopAnchor(route: ShellRouteName): RefObject<HTMLElement | null> | null {
  const refs = anchors.get(route);
  const ref = refs?.[refs.length - 1];
  return ref?.current?.isConnected ? ref : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Route names that have a mounted anchor. */
export function useDesktopAnchors(): ReadonlySet<ShellRouteName> {
  return useSyncExternalStore(subscribe, mountedAnchors, () => EMPTY);
}

/** Registers `ref` as the anchor of `route` while the calling component is mounted. */
export function useDesktopAnchor(route: ShellRouteName, ref: RefObject<HTMLElement | null>): void {
  const stable = useMemo(() => ref, [ref]);
  useEffect(() => registerDesktopAnchor(route, stable), [route, stable]);
}
