'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Every step name the onboarding frame knows. History carries these names and nothing else:
 * no phrase, key, PIN, email or code is ever written to `history.state`.
 *
 * Part A draws: welcome, embedded-signin, embedded-code, embedded-setup, self-custody.
 * The other names are reserved for the lock, PIN and self-custody flow pages built on this frame.
 */
export const ONBOARDING_STEPS = [
  'welcome',
  'embedded-signin',
  'embedded-code',
  'embedded-setup',
  'self-custody',
  'set-pin',
  'passkey',
  'create-phrase',
  'create-confirm',
  'restore-phrase',
  'import-key',
  'all-done',
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return typeof value === 'string' && (ONBOARDING_STEPS as readonly string[]).includes(value);
}

/** The step held by a history entry, or null when the entry is not an onboarding entry. */
export function readOnboardingStep(state: unknown): OnboardingStep | null {
  if (typeof state !== 'object' || state === null) return null;
  const step = (state as { onboarding?: unknown }).onboarding;
  return isOnboardingStep(step) ? step : null;
}

/** The entry's state with its step replaced; other keys of the entry (if any) are kept as they are. */
function withStep(step: OnboardingStep): Record<string, unknown> {
  const current = typeof window === 'undefined' ? null : window.history.state;
  const base = typeof current === 'object' && current !== null ? (current as Record<string, unknown>) : {};
  return { ...base, onboarding: step };
}

export type StepMode = 'push' | 'replace';

export interface OnboardingStepApi {
  readonly step: OnboardingStep;
  /** Moves to a step: `push` adds a history entry (a pushed page), `replace` rewrites the current one. */
  readonly go: (step: OnboardingStep, mode?: StepMode) => void;
  /** Header back: one history entry back; a step entered without an entry of its own falls back to `fallback`. */
  readonly back: (fallback?: OnboardingStep) => void;
}

/**
 * The onboarding step host. The first render writes the initial step into the current history
 * entry (replaceState); later steps push or replace; `popstate` restores the step of the entry.
 */
export function useOnboardingStep(initial: OnboardingStep = 'welcome'): OnboardingStepApi {
  const [step, setStep] = useState<OnboardingStep>(initial);
  /** Entries this host pushed and that are still below the current one. */
  const pushed = useRef(0);

  useEffect(() => {
    window.history.replaceState(withStep(initial), '');
    pushed.current = 0;
    const onPop = (event: PopStateEvent) => {
      const restored = readOnboardingStep(event.state);
      pushed.current = Math.max(0, pushed.current - 1);
      setStep(restored ?? 'welcome');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // The initial step is written once per mount of the host.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = useCallback((next: OnboardingStep, mode: StepMode = 'push') => {
    if (mode === 'push') {
      window.history.pushState(withStep(next), '');
      pushed.current += 1;
    } else {
      window.history.replaceState(withStep(next), '');
    }
    setStep(next);
  }, []);

  const back = useCallback((fallback: OnboardingStep = 'welcome') => {
    if (pushed.current > 0) {
      window.history.back();
      return;
    }
    window.history.replaceState(withStep(fallback), '');
    setStep(fallback);
  }, []);

  return { step, go, back };
}
