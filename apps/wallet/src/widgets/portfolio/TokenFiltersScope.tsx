'use client';

/**
 * Keeps every mounted `useTokenFilters()` instance in step. The Wallet tab stays
 * mounted under the manage sheet; each scope reads the filters through the
 * unchanged hook and, when one scope changes them, the other scopes re-read the
 * persisted state.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTokenFilters, type TokenFiltersState } from './useTokenFilters';

type Listener = (source: string) => void;
const listeners = new Set<Listener>();

function announce(source: string) {
  listeners.forEach((listener) => listener(source));
}

function sameSet(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

function Reader({ id, children }: { id: string; children: (filters: TokenFiltersState) => ReactNode }) {
  const filters = useTokenFilters();
  const seen = useRef({ hideDust: filters.hideDust, hiddenTokens: filters.hiddenTokens });
  useEffect(() => {
    const before = seen.current;
    if (before.hideDust === filters.hideDust && sameSet(before.hiddenTokens, filters.hiddenTokens)) return;
    seen.current = { hideDust: filters.hideDust, hiddenTokens: filters.hiddenTokens };
    announce(id);
  }, [filters.hideDust, filters.hiddenTokens, id]);
  return <>{children(filters)}</>;
}

export function TokenFiltersScope({ children }: { children: (filters: TokenFiltersState) => ReactNode }) {
  const id = useId();
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const listener: Listener = (source) => {
      if (source !== id) setEpoch((value) => value + 1);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [id]);
  return (
    <Reader key={epoch} id={id}>
      {children}
    </Reader>
  );
}
