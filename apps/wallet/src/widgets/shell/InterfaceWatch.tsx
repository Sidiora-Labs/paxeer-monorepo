'use client';

/**
 * Coarse-pointer devices keep their initial interface for the lifetime of the page.
 * On a fine-pointer window, when the interface query answers differently from the interface the
 * page was painted in, and the answer has held for 400 ms, the page reloads into the other
 * interface (the URL is kept: the shell writes every location into it). It does not reload
 * while a flow holds the page (a hold or a dirty sheet), nor when the page itself came from
 * a reload less than 30 s ago; it checks again when the hold ends or the 30 s have passed.
 * The first-run frame's hold (`data-first-run-hold` on an element of the document) counts as a hold.
 */
import { useEffect, useRef } from 'react';
import { decideInterface, INTERFACE_QUERY, readInterface, type Interface } from '@/theme/interface';
import { useShellChrome, useShellCore } from './useShell';

export const COARSE_POINTER_QUERY = '(pointer: coarse)';
export const FINE_POINTER_QUERY = '(pointer: fine)';
export const SETTLE_MS = 400;
export const RELOAD_GUARD_MS = 30_000;

/** Whether the page was loaded by a reload less than 30 s ago; then the wait left, else 0. */
export function reloadGuardLeft(
  perf: Pick<Performance, 'now' | 'getEntriesByType'> | undefined
): number {
  if (!perf || typeof perf.getEntriesByType !== 'function') return 0;
  const entry = perf.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (!entry || entry.type !== 'reload') return 0;
  return Math.max(0, RELOAD_GUARD_MS - perf.now());
}

/** Attribute an element carries while the first-run frame holds (typed e-mail or code, a request on its way). */
export const FIRST_RUN_HOLD_ATTRIBUTE = 'data-first-run-hold';

/** Whether the first-run frame holds the page (read from the document; no provider needed). */
export function firstRunHoldInDocument(doc: Document | undefined): boolean {
  return Boolean(doc?.querySelector(`[${FIRST_RUN_HOLD_ATTRIBUTE}]`));
}

export interface InterfaceWatchInput {
  painted: Interface | null;
  wanted: Interface;
  held: boolean;
  guardLeft: number;
}

/** The interface decision after the window has settled. */
export function watchDecision(
  input: InterfaceWatchInput
): 'stay' | 'wait-hold' | 'wait-guard' | 'reload' {
  if (input.painted === null || input.painted === input.wanted) return 'stay';
  if (input.held) return 'wait-hold';
  if (input.guardLeft > 0) return 'wait-guard';
  return 'reload';
}

export interface InterfaceWatchProps {
  /** Reload of the page (cases replace it). */
  reload?: () => void;
}

function defaultReload() {
  window.location.reload();
}

export function InterfaceWatch({ reload = defaultReload }: InterfaceWatchProps = {}): null {
  const { holds } = useShellCore();
  const { dirty } = useShellChrome();
  const held = holds.length > 0 || dirty.size > 0;
  const heldRef = useRef(held);
  heldRef.current = held;
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  /** Set when a change was seen and not yet acted on (waits for the hold or the guard). */
  const pendingRef = useRef(false);
  const checkRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    if (
      window.matchMedia(COARSE_POINTER_QUERY).matches ||
      !window.matchMedia(FINE_POINTER_QUERY).matches
    )
      return;
    const media = window.matchMedia(INTERFACE_QUERY);
    let settle: ReturnType<typeof setTimeout> | null = null;
    let guard: ReturnType<typeof setTimeout> | null = null;
    let done = false;

    const check = () => {
      if (done || settle !== null) return;
      const decision = watchDecision({
        painted: readInterface(),
        wanted: decideInterface(media.matches),
        held: heldRef.current || firstRunHoldInDocument(document),
        guardLeft: reloadGuardLeft(typeof performance === 'undefined' ? undefined : performance),
      });
      pendingRef.current = decision === 'wait-hold' || decision === 'wait-guard';
      if (decision === 'wait-guard' && guard === null) {
        const left = reloadGuardLeft(performance);
        guard = setTimeout(() => {
          guard = null;
          check();
        }, left + 1);
      }
      if (decision === 'reload') {
        done = true;
        reloadRef.current();
      }
    };
    checkRef.current = check;

    const onChange = () => {
      pendingRef.current = false;
      if (guard !== null) {
        clearTimeout(guard);
        guard = null;
      }
      if (settle !== null) clearTimeout(settle);
      settle = setTimeout(() => {
        settle = null;
        check();
      }, SETTLE_MS);
    };
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
    else media.addListener(onChange);
    // The first-run hold ended: check again.
    const firstRun =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            if (pendingRef.current && !firstRunHoldInDocument(document)) check();
          })
        : null;
    firstRun?.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [FIRST_RUN_HOLD_ATTRIBUTE],
    });
    return () => {
      done = true;
      firstRun?.disconnect();
      checkRef.current = () => undefined;
      if (settle !== null) clearTimeout(settle);
      if (guard !== null) clearTimeout(guard);
      if (typeof media.removeEventListener === 'function')
        media.removeEventListener('change', onChange);
      else media.removeListener(onChange);
    };
  }, []);

  // The hold ended: check again.
  useEffect(() => {
    if (!held && pendingRef.current) checkRef.current();
  }, [held]);

  return null;
}
