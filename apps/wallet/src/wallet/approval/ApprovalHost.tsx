'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@paxeer/wallet';
import { Button, Dialog, ApprovalSummary } from '@/components/ui/primitives';
import { networkForChainId } from '@/lib/networks';
import { preferencesRepository } from '@/platform/storage/repositories';
import { WalletProvider, type WalletProviderProps } from '@/wallet/WalletProvider';
import { createApprovalHost } from './host';
import type { ApprovalFacts } from './request';

type Host = ReturnType<typeof createApprovalHost>;
const ReviewedContext = createContext<Host['register']>(() => () => {});
const tokenCalls = new ethers.Interface([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

function callDescription(data: string): string {
  if (data === '0x' || data === '0X') return 'No call data';
  const count = (data.length - 2) / 2;
  const summary = `${data.slice(0, 10)} · ${count} bytes`;
  if (count !== 68) return summary;
  try {
    const decoded = tokenCalls.parseTransaction({ data });
    if (!decoded) return summary;
    const amount = decoded.args[1] as bigint;
    return `${summary} · ${decoded.name} · ${decoded.args[0]} · ${amount === ethers.MaxUint256 ? 'Unlimited' : amount.toString()}`;
  } catch {
    return summary;
  }
}

function messageText(bytes: string): string {
  try {
    const text = ethers.toUtf8String(bytes);
    return /[\p{Cc}\p{Cf}]/u.test(text.replace(/\n/g, '')) ? bytes : text;
  } catch {
    return bytes;
  }
}

function typedText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return JSON.stringify(payload, null, 2);
  const value = payload as Record<string, unknown>;
  const domain =
    value.domain && typeof value.domain === 'object'
      ? (value.domain as Record<string, unknown>)
      : null;
  return [
    typeof value.primaryType === 'string' ? value.primaryType : '',
    typeof domain?.name === 'string' ? domain.name : '',
    JSON.stringify(value.message ?? payload, null, 2),
  ]
    .filter(Boolean)
    .join('\n');
}

function approvalRows(facts: ApprovalFacts): Array<{ label: string; value: ReactNode }> {
  const rows: Array<{ label: string; value: ReactNode }> = [
    {
      label: 'Request',
      value:
        facts.kind === 'transaction'
          ? facts.data.length === 2
            ? 'Send'
            : 'Contract call'
          : facts.kind === 'message'
            ? 'Sign message'
            : 'Sign typed data',
    },
    { label: 'Account', value: facts.account },
  ];
  if (facts.kind === 'transaction') {
    const network = networkForChainId(facts.chainId, preferencesRepository.read().networks);
    rows.push(
      { label: 'To', value: facts.to ?? 'Contract creation' },
      { label: 'Amount', value: `${ethers.formatEther(facts.value)} PAX` },
      {
        label: 'Network',
        value: `${network.chainId === facts.chainId ? network.name : 'Unknown network'} (${facts.chainId})`,
      },
      { label: 'Network fee', value: 'Paid in PAX' },
      { label: 'Call data', value: callDescription(facts.data) }
    );
  } else {
    rows.push({
      label: 'Message',
      value: (
        <pre className="max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-words text-left">
          {facts.kind === 'message' ? messageText(facts.bytes) : typedText(facts.payload)}
        </pre>
      ),
    });
  }
  return rows;
}

export function ApprovalHost({ children }: { children: (confirm: Host['confirm']) => ReactNode }) {
  const [host, setHost] = useState(createApprovalHost);
  const active = useRef(host);
  const closed = useRef(false);
  const confirm = useCallback((request: ConfirmRequest) => active.current.confirm(request), []);
  const register = useCallback<Host['register']>((review) => active.current.register(review), []);
  const current = useSyncExternalStore(host.subscribe, host.current, host.current);

  useEffect(() => {
    if (closed.current) {
      active.current = createApprovalHost();
      closed.current = false;
      setHost(active.current);
    }
    return () => {
      closed.current = true;
      active.current.close();
    };
  }, []);

  return (
    <ReviewedContext.Provider value={register}>
      {children(confirm)}
      {current && (
        <Dialog open variant="sheet" title="Approve request" onClose={() => host.answer(false)}>
          <div className="wallet-space-y-4">
            <ApprovalSummary rows={approvalRows(current.facts)} />
            <div className="grid grid-cols-2 gap-3">
              <Button variant="secondary" onClick={() => host.answer(false)}>
                Reject
              </Button>
              <Button onClick={() => host.answer(true)}>Approve</Button>
            </div>
          </div>
        </Dialog>
      )}
    </ReviewedContext.Provider>
  );
}

export function useReviewedRequest(): Host['register'] {
  return useContext(ReviewedContext);
}

export function ApprovedWalletProvider(props: Omit<WalletProviderProps, 'localConfirm'>) {
  return (
    <ApprovalHost>{(confirm) => <WalletProvider {...props} localConfirm={confirm} />}</ApprovalHost>
  );
}
