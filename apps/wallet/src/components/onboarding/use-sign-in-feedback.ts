'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { ShellCoreContext } from '@/widgets/shell/context';
import { signInReturnRepository } from '@/app/auth/return-address';
import { signInDraftRepository } from './sign-in-state';
import type { IdentityProvider } from '@/wallet/identity';
import { resendSeconds } from './sign-in-state';

export type SignInPending = 'send' | 'verify' | IdentityProvider | null;

export function useSocialReturn(setPending: Dispatch<SetStateAction<SignInPending>>): void {
  useEffect(() => {
    const restore = () =>
      setPending((value) => (value && value !== 'send' && value !== 'verify' ? null : value));
    const pageShow = (event: PageTransitionEvent) => {
      if (event.persisted) restore();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') restore();
    };
    window.addEventListener('pageshow', pageShow);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('pageshow', pageShow);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [setPending]);
}

export function useResendCountdown(resendAt: number): number {
  const [remaining, setRemaining] = useState(() => resendSeconds(resendAt));
  useEffect(() => {
    setRemaining(resendSeconds(resendAt));
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => setRemaining(resendSeconds(resendAt)), 250);
    return () => clearInterval(timer);
  }, [resendAt]);
  return remaining;
}

export function useSignInCompletion(title: string, onDone?: () => void): () => void {
  const shell = useContext(ShellCoreContext);
  const completed = useRef(false);
  return useCallback(() => {
    if (completed.current) return;
    completed.current = true;
    signInDraftRepository.remove();
    signInReturnRepository.remove();
    if (onDone) onDone();
    else if (shell) {
      shell.closeSheet({ all: true });
      shell.toast({ title, variant: 'success' });
    }
  }, [onDone, shell, title]);
}
