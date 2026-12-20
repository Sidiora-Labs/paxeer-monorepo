'use client';

import { useId, useRef, useState } from 'react';
import { agentPlans, type AgentKeyFile } from '@sidioralabs/paxeer-wallet-core/agents';
import { Button, TextField } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { getAgentWalletsMessages } from '@/lib/locale/agent-wallets-messages';
import { AGENT_VALIDATION_MESSAGES } from '@/lib/locale/agent-validation-messages';
import type { AgentWalletRuntime } from './AgentWalletsWidget';

export async function downloadAgentKey(file: AgentKeyFile): Promise<void> {
  let url: string | undefined;
  const link = document.createElement('a');
  try {
    url = URL.createObjectURL(new Blob([new Uint8Array(file.bytes)], { type: file.mediaType }));
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  } finally {
    try {
      link.remove();
      if (url) URL.revokeObjectURL(url);
    } finally {
      file.bytes.fill(0);
    }
  }
}

export function CreateAgent({
  runtime,
  deliverKeyFile = downloadAgentKey,
}: {
  runtime: AgentWalletRuntime;
  deliverKeyFile?: (file: AgentKeyFile) => void | Promise<void>;
}) {
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const validation = AGENT_VALIDATION_MESSAGES[locale];
  const [label, setLabel] = useState('');
  const nameErrorId = useId();
  const validName = /^[A-Za-z0-9_-]{1,128}$/.test(label);
  const nameError = label.length > 0 && !validName;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const used = useRef(false);
  async function create() {
    if (!validName || used.current || !runtime.isCurrent()) return;
    let plan;
    try {
      plan = agentPlans.create({
        owner: runtime.owner,
        agent: runtime.agent,
        ownerUserId: runtime.ownerUserId,
        label,
      });
    } catch {
      setFailed(true);
      return;
    }
    used.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const created = await plan.run(deliverKeyFile);
      setResult(created.did);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <p>{words.keyNotice}</p>
      <TextField
        label={words.label}
        name="agentName"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        required
        pattern="[A-Za-z0-9_-]{1,128}"
        maxLength={128}
        disabled={used.current}
        aria-invalid={nameError || undefined}
        aria-describedby={nameError ? nameErrorId : undefined}
      />
      {nameError && (
        <p id={nameErrorId} role="alert" className="text-sm text-pax-danger">
          {validation.nameRule}
        </p>
      )}
      <Button type="submit" disabled={busy || used.current || !validName}>
        {words.create}
      </Button>
      {busy && <p role="status">{words.loading}</p>}
      {failed && <p role="alert">{used.current ? words.createFailed : words.invalid}</p>}
      {result && (
        <p role="status" className="break-all">
          {words.created} <span dir="ltr">{result}</span>
        </p>
      )}
    </form>
  );
}
