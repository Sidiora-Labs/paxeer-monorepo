'use client';

import { useEffect, useState } from 'react';
import type { OwnedAgentSummary } from '@sidioralabs/paxeer-wallet';
import { Button } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { getAgentWalletsMessages } from '@/lib/locale/agent-wallets-messages';
import type { AgentWalletRuntime } from './AgentWalletsWidget';

export function AgentList({
  runtime,
  onSelect,
}: {
  runtime: AgentWalletRuntime;
  onSelect(did: string): void;
}) {
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const [agents, setAgents] = useState<OwnedAgentSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setAgents(null);
    void runtime.owner
      .list()
      .then((result) => {
        if (live && runtime.isCurrent()) setAgents(result.agents);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [runtime, revision]);
  return (
    <div className="flex flex-col gap-3">
      <Button variant="secondary" onClick={() => setRevision((value) => value + 1)}>
        {words.refresh}
      </Button>
      {failed ? (
        <p role="alert">{words.failed}</p>
      ) : !agents ? (
        <p role="status">{words.loading}</p>
      ) : agents.length === 0 ? (
        <p>{words.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {agents.map((agent) => (
            <li key={agent.did} className="rounded-xl bg-pax-raised-surface p-4">
              <Button variant="text" onClick={() => onSelect(agent.did)}>
                {agent.label || agent.did}
              </Button>
              <p className="break-all" dir="ltr">
                {agent.address ?? agent.did}
              </p>
              <p>
                {words[agent.mode]} · {agent.is_frozen ? words.paused : words.active}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
