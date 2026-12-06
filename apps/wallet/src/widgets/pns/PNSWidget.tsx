'use client';

import { useEffect, useState } from 'react';
import { useWallet } from '@/providers/WalletProvider';
import { useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import type { NameRegister } from './approval-adapter';
import { EmptyState } from '@/components/ui';
import { pnsConfigured } from '@/lib/pns';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { takePnsQuery } from './handoff';
import { publishNames, useNamesController } from './namesController';
import { NamesMain } from './NamesMain';

/** The pushed page `pns`: the name service root (Register and My names). */
export function PNSWidget() {
  useShellHeader({ variant: 'pushed', title: 'Names' }, []);
  if (!pnsConfigured()) {
    return (
      <div data-view="pns">
        <EmptyState
          icon="search"
          title="Names are not available"
          subtitle="The name service is not set up for this wallet."
        />
      </div>
    );
  }
  return <NamesHost />;
}

/**
 * While a name transaction is submitted or signed, the shell holds its navigation. The effect depends on the
 * shell's `hold` (one identity), not on the shell API: that object changes with every hold, so depending on it
 * released and took the hold again on each render, an endless update loop (the desktop register page).
 */
export function useNamesHold(signing: boolean): void {
  const { hold } = useShell();
  useEffect(() => {
    if (!signing) return;
    return hold('names');
  }, [signing, hold]);
}

/** Runs the one controller of the flow and publishes it to the pages above. */
function NamesHost() {
  const { mode } = useWallet();
  return mode === 'local' ? <LocalNamesFlow /> : <NamesFlow />;
}

function LocalNamesFlow() {
  const register = useReviewedRequest();
  return <NamesFlow register={register} />;
}

function NamesFlow({ register }: { register?: NameRegister }) {
  const names = useNamesController(register);
  const [focusSearch, setFocusSearch] = useState(false);
  const signing = names.registration.busy || !!names.actionLoading;

  useNamesHold(signing);

  useEffect(() => {
    publishNames(names);
  });
  useEffect(() => () => publishNames(null), []);

  useEffect(() => {
    const handed = takePnsQuery();
    if (!handed) return;
    names.setTab(handed.tab ?? 'register');
    if (handed.query) names.setQuery(handed.query);
    setFocusSearch(handed.focus);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the flow opens
  }, []);

  return <NamesMain names={names} focusSearch={focusSearch} />;
}
