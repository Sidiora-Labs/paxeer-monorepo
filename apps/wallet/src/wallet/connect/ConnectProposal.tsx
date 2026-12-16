'use client';

import { useEffect, useRef, useState } from 'react';
import { ethers } from 'ethers';
import { Button, Dialog, ApprovalSummary } from '@/components/ui/primitives';
import { useLocale } from '@/providers/LocaleProvider';
import {
  dappApprovalMessages,
  type DappApprovalMessages,
} from '@/lib/locale/dapp-approval-messages';
import { APPROVAL_INERT_MS } from '../approval/host';
import { DappRequestFacts } from './DappRequestFacts';
import type { ConnectAccount, ConnectPrompt, DappProposal, DappRequest } from './runtime';

function methodName(method: string, wording: DappApprovalMessages) {
  const labels: Record<string, string> = {
    eth_sendTransaction: wording.send,
    personal_sign: wording.message,
    eth_signTypedData_v4: wording.typedData,
    wallet_switchEthereumChain: wording.switchChain,
    eth_accounts: wording.readAccounts,
    eth_chainId: wording.readChain,
  };
  return labels[method] ?? method;
}

export function ConnectProposal({
  proposal,
  accounts,
  selected,
  onSelect,
}: {
  proposal: DappProposal;
  accounts: readonly ConnectAccount[];
  selected: readonly string[];
  onSelect: (ids: string[]) => void;
}) {
  const { locale } = useLocale();
  const wording = dappApprovalMessages(locale);
  return (
    <div className="wallet-space-y-4">
      <ApprovalSummary
        rows={[
          { label: wording.dapp, value: proposal.peer.name },
          { label: wording.network, value: 'Paxeer (125)' },
          {
            label: wording.methods,
            value: proposal.methods.map((method) => methodName(method, wording)).join(', '),
          },
        ]}
      />
      <DappRequestFacts facts={proposal} />
      <fieldset className="wallet-space-y-4">
        <legend>{wording.accounts}</legend>
        {accounts.map((account) => (
          <label key={account.id} className="flex items-start gap-3 text-footnote">
            <input
              type="checkbox"
              checked={selected.includes(account.id)}
              onChange={(event) =>
                onSelect(
                  event.target.checked
                    ? [...selected, account.id]
                    : selected.filter((id) => id !== account.id)
                )
              }
            />
            <span className="min-w-0 break-all">
              {account.name}
              <br />
              <bdi>{account.address}</bdi>
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function RequestDetails({ request, account }: { request: DappRequest; account: ConnectAccount }) {
  const { locale } = useLocale();
  const wording = dappApprovalMessages(locale);
  let details = JSON.stringify(request.params, null, 2);
  if (request.method === 'personal_sign' && typeof request.params[0] === 'string') {
    details = request.params[0];
    try {
      const text = ethers.toUtf8String(details);
      if (!/[\p{Cc}\p{Cf}]/u.test(text.replace(/\n/g, ''))) details = text;
    } catch {
      /* Preserve non-text data. */
    }
  } else if (request.method === 'eth_signTypedData_v4' && typeof request.params[1] === 'string') {
    try {
      details = JSON.stringify(JSON.parse(request.params[1]), null, 2);
    } catch {
      /* Preserve the original request. */
    }
  }
  return (
    <div className="wallet-space-y-4">
      <DappRequestFacts facts={request} />
      <ApprovalSummary
        rows={[
          { label: wording.request, value: methodName(request.method, wording) },
          {
            label: wording.account,
            value: (
              <span>
                {account.name}
                <br />
                <bdi>{account.address}</bdi>
              </span>
            ),
          },
          { label: wording.network, value: 'Paxeer (125)' },
          {
            label: wording.details,
            value: (
              <pre className="max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-words text-left">
                {details}
              </pre>
            ),
          },
        ]}
      />
    </div>
  );
}

export function DappApprovalDialog({
  prompt,
  answer,
}: {
  prompt: ConnectPrompt;
  answer: (answer: boolean | readonly string[]) => void;
}) {
  const { locale } = useLocale();
  const wording = dappApprovalMessages(locale);
  const [selected, setSelected] = useState<string[]>(
    prompt.kind === 'proposal' ? prompt.accounts.map((account) => account.id) : []
  );
  const [appeared] = useState(Date.now);
  const [inert, setInert] = useState(true);
  const reject = useRef<HTMLDivElement>(null);
  useEffect(() => {
    reject.current?.querySelector<HTMLButtonElement>('[data-dapp-reject]')?.focus();
    const timer = setTimeout(() => setInert(false), APPROVAL_INERT_MS);
    return () => clearTimeout(timer);
  }, []);
  const blocked = (prompt.kind === 'proposal' ? prompt.proposal : prompt.request).risk.includes(
    'blocklisted'
  );
  return (
    <Dialog
      open
      variant="sheet"
      title={prompt.kind === 'proposal' ? wording.proposal : wording.request}
      closeLabel={wording.reject}
      onClose={() => answer(false)}
    >
      <div ref={reject} className="wallet-space-y-4">
        {prompt.kind === 'proposal' ? (
          <ConnectProposal
            proposal={prompt.proposal}
            accounts={prompt.accounts}
            selected={selected}
            onSelect={setSelected}
          />
        ) : (
          <RequestDetails request={prompt.request} account={prompt.account} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <Button data-dapp-reject variant="secondary" onClick={() => answer(false)}>
            {wording.reject}
          </Button>
          <Button
            disabled={inert || blocked || (prompt.kind === 'proposal' && !selected.length)}
            onClick={() => {
              if (!blocked && Date.now() - appeared >= APPROVAL_INERT_MS)
                answer(prompt.kind === 'proposal' ? selected : true);
            }}
          >
            {wording.approve}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
