'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ethers } from 'ethers';
import { NameBuildStaleError, type NameBuild } from '@/lib/pns-build';
import type { NameRegister } from './approval-adapter';
import { PNS_CHAIN_ID } from '@/lib/pns';
import { isNameCancellation, registrationError } from './outcomes';
import type { PnsSearchResult } from './usePnsSearch';
import {
  PnsRegistrationJournal,
  PnsRegistrationSession,
  type PnsController,
  type PnsRegistrationIntent,
} from './pnsRegistration';

export interface PnsRegistrationContext {
  register?: NameRegister;
  account: string | null;
  chainId: number | null;
  client: PnsController;
  getSigner: () => Promise<ethers.Signer>;
  isCurrent: () => boolean;
}

export function usePnsRegistration(context: PnsRegistrationContext) {
  const [build, setBuild] = useState<NameBuild | null>(null);
  const [building, setBuilding] = useState(false);
  const buildSequence = useRef(0);
  const latest = useRef(context);
  latest.current = context;
  const { account, chainId, client } = context;
  const scope =
    account && chainId ? `${account.toLowerCase()}:${chainId}:${client.deployment.controller}` : '';
  const [state, setState] = useState<{
    scope: string;
    intent: PnsRegistrationIntent | null;
    error: string;
    busy: boolean;
    reviewing: boolean;
    attempt: { label: string; duration: number } | null;
  }>({ scope: '', intent: null, error: '', busy: false, reviewing: false, attempt: null });
  const owner = useRef<{
    session: PnsRegistrationSession;
    journal: PnsRegistrationJournal;
    busy: boolean;
    automatic: boolean;
  } | null>(null);

  useEffect(() => {
    setState({ scope, intent: null, error: '', busy: false, reviewing: false, attempt: null });
    if (!account || chainId !== PNS_CHAIN_ID) return;
    const journal = new PnsRegistrationJournal(account, chainId, client.deployment.controller);
    const session = new PnsRegistrationSession(
      journal,
      client,
      (intent) => {
        if (owner.current?.session === session) setState((previous) => ({ ...previous, intent }));
      },
      () =>
        latest.current.account?.toLowerCase() === account.toLowerCase() &&
        latest.current.chainId === chainId &&
        latest.current.client === client &&
        latest.current.isCurrent(),
      context.register
    );
    const active = { session, journal, busy: false, automatic: false };
    owner.current = active;
    const report = (reason: unknown) => {
      if (owner.current === active)
        setState((previous) => ({
          ...previous,
          error:
            reason instanceof NameBuildStaleError
              ? 'The name transaction changed. Review it again before confirming.'
              : registrationError(reason),
          reviewing: isNameCancellation(reason) || reason instanceof NameBuildStaleError,
        }));
    };
    try {
      const intent = journal.current();
      setState({
        scope,
        intent,
        error: '',
        busy: !!intent,
        reviewing: !!intent && !['done', 'expired', 'reverted'].includes(intent.status),
        attempt: null,
      });
      if (intent) {
        active.busy = true;
        void context
          .getSigner()
          .then((signer) => session.resume(signer, false))
          .catch(report)
          .finally(() => {
            active.busy = false;
            if (owner.current === active) setState((previous) => ({ ...previous, busy: false }));
          });
      }
    } catch (reason) {
      report(reason);
    }
    const timer = setInterval(() => {
      if (active.busy) return;
      let intent: PnsRegistrationIntent | null;
      try {
        intent = journal.current();
      } catch (reason) {
        active.automatic = false;
        report(reason);
        return;
      }
      if (!intent || ['done', 'expired', 'reverted'].includes(intent.status)) {
        active.automatic = false;
        return;
      }
      active.busy = true;
      void latest.current
        .getSigner()
        .then((signer) => session.resume(signer, active.automatic))
        .catch((reason) => {
          active.automatic = false;
          report(reason);
        })
        .finally(() => {
          active.busy = false;
        });
    }, 1000);
    return () => {
      buildSequence.current++;
      setBuild(null);
      clearInterval(timer);
      session.close();
      if (owner.current === active) owner.current = null;
    };
  }, [account, chainId, client, scope]);

  const prepareReview = useCallback(async (label?: string, duration?: number, fresh = false) => {
    const active = owner.current;
    if (!active) return;
    active.automatic = false;
    const sequence = ++buildSequence.current;
    setBuild(null);
    setBuilding(true);
    try {
      let next: NameBuild | null;
      if (active.journal.current()) {
        try {
          next = await active.session.prepareReveal(fresh);
        } catch (reason) {
          if (!(reason instanceof NameBuildStaleError) || reason.cause !== 'price' || fresh)
            throw reason;
          next = await active.session.prepareReveal(true);
        }
      } else {
        next = label && duration ? await active.session.prepare(label, duration) : null;
      }
      if (owner.current === active && buildSequence.current === sequence) setBuild(next);
    } catch (reason) {
      if (owner.current === active && buildSequence.current === sequence)
        setState((previous) => ({ ...previous, error: registrationError(reason) }));
    } finally {
      if (buildSequence.current === sequence) setBuilding(false);
    }
  }, []);

  const run = useCallback(
    async (label?: string, duration?: number) => {
      const active = owner.current;
      if (!active || active.busy) return;
      if (!build) {
        setState((previous) => ({ ...previous, reviewing: true }));
        await prepareReview(label, duration);
        return;
      }
      active.busy = true;
      active.automatic = false;
      setState((previous) => ({
        ...previous,
        busy: true,
        error: '',
        reviewing: false,
        attempt:
          label !== undefined && duration !== undefined ? { label, duration } : previous.attempt,
      }));
      try {
        const signer = await latest.current.getSigner();
        if (label !== undefined && duration !== undefined) {
          if (build.operation !== 'commit') throw new NameBuildStaleError('commitment');
          await active.session.start(signer, label, duration, build);
        }
        await active.session.resume(signer, true, label === undefined ? build : undefined);
        active.automatic = true;
      } catch (reason) {
        if (owner.current === active)
          setState((previous) => ({
            ...previous,
            error:
              reason instanceof NameBuildStaleError
                ? 'The name transaction changed. Review it again before confirming.'
                : registrationError(reason),
            reviewing: isNameCancellation(reason) || reason instanceof NameBuildStaleError,
          }));
        if (reason instanceof NameBuildStaleError) await prepareReview(label, duration, true);
      } finally {
        active.busy = false;
        if (owner.current === active) setState((previous) => ({ ...previous, busy: false }));
      }
    },
    [build, prepareReview]
  );

  const acknowledge = useCallback(() => {
    const active = owner.current;
    if (!active || active.busy) return;
    try {
      active.journal.acknowledge();
      active.automatic = false;
      setState((previous) => ({
        ...previous,
        attempt: previous.intent
          ? { label: previous.intent.label, duration: previous.intent.duration }
          : previous.attempt,
        intent: null,
        error: '',
        reviewing: false,
      }));
    } catch (reason) {
      setState((previous) => ({
        ...previous,
        error:
          reason instanceof NameBuildStaleError
            ? 'The name transaction changed. Review it again before confirming.'
            : registrationError(reason),
        reviewing: isNameCancellation(reason) || reason instanceof NameBuildStaleError,
      }));
    }
  }, []);
  return {
    build,
    building,
    prepareReview,
    intent: state.scope === scope ? state.intent : null,
    attempt: state.scope === scope ? state.attempt : null,
    reviewing: state.scope === scope && state.reviewing,
    review: () => setState((previous) => ({ ...previous, reviewing: true, error: '' })),
    error: state.scope === scope ? state.error : '',
    busy: state.scope === scope && state.busy,
    enabled: !!owner.current && state.scope === scope,
    start: (validated: () => PnsSearchResult | null) => {
      const result = validated();
      return result?.available ? run(result.label, result.duration) : Promise.resolve();
    },
    resume: () => run(),
    acknowledge,
  };
}
