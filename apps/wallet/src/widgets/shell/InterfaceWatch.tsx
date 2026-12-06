'use client';

/**
 * When the interface query changes and holds for 400 ms, switch the shell in place.
 * The URL and session stay intact. While a flow holds the page (a hold or a dirty sheet),
 * defer the switch and check again when the hold ends.
 * The first-run frame's hold (`data-first-run-hold` on an element of the document) counts as a hold.
 */
import { useEffect, useRef } from 'react';
import {
  decideInterface,
  INTERFACE_QUERY,
  readInterface,
  writeInterfaceAttribute,
  type Interface,
} from '@/theme/interface';
import { useShellChrome, useShellCore } from './useShell';

export const SETTLE_MS = 400;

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
}

/** The interface decision after the window has settled. */
export function watchDecision(input: InterfaceWatchInput): 'stay' | 'wait-hold' | 'switch' {
  if (input.painted === null || input.painted === input.wanted) return 'stay';
  if (input.held) return 'wait-hold';
  return 'switch';
}

export type InterfaceWatchProps = Record<string, never>;

export function InterfaceWatch(_props: InterfaceWatchProps = {}): null {
  const { holds } = useShellCore();
  const { dirty } = useShellChrome();
  const held = holds.length > 0 || dirty.size > 0;
  const heldRef = useRef(held);
  heldRef.current = held;
  /** Set when a settled change is waiting for a hold to end. */
  const pendingRef = useRef(false);
  const checkRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(INTERFACE_QUERY);
    let settle: ReturnType<typeof setTimeout> | null = null;
    let done = false;

    const check = () => {
      if (done || settle !== null) return;
      const wanted = decideInterface(media.matches);
      const decision = watchDecision({
        painted: readInterface(),
        wanted,
        held: heldRef.current || firstRunHoldInDocument(document),
      });
      pendingRef.current = decision === 'wait-hold';
      if (decision === 'switch') writeInterfaceAttribute(wanted);
    };
    checkRef.current = check;

    const onChange = () => {
      pendingRef.current = false;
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
