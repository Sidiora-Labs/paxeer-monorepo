'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ethers } from 'ethers';
import { QueryClientContext, type QueryClient } from '@tanstack/react-query';
import type { fetchPortfolio } from '@/lib/api';
import { queryKeys } from '@/lib/queries/keys';
import { getWalletQueryScope } from '@/lib/queries/scope';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { Button, Dialog, ApprovalSummary } from '@/components/ui/primitives';
import { networkForChainId } from '@/lib/networks';
import { shortenAddress } from '@/lib/format';
import { captureError } from '@/lib/observability';
import { preferencesRepository } from '@/platform/storage/repositories';
import { WalletProvider, useWallet, type WalletProviderProps } from '@/wallet/WalletProvider';
import {
  APPROVAL_INERT_MS,
  ApprovalRejectedError,
  confirmEmbeddedRequest,
  createApprovalHost,
  type ApprovalAccounts,
  type WaitingApproval,
} from './host';
import type { ApprovalFacts } from './request';
import { callFacts } from './call-facts';
import { approvalFacts, registrationCovers } from './request';
import { ConnectApprovalContext, ConnectProvider } from '../connect/useConnect';
import { DappApprovalDialog } from '../connect/ConnectProposal';
import type { ConnectApprovalPort, ConnectPrompt } from '../connect/runtime';

type Host = ReturnType<typeof createApprovalHost>;
const ReviewedContext = createContext<Host['register'] | null>(null);
const AccountsContext = createContext<Host['setAccounts'] | null>(null);
const ApprovalOpenContext = createContext(false);

export function useApprovalOpen(): boolean {
  return useContext(ApprovalOpenContext);
}

interface DappWaiting {
  id: number;
  prompt: ConnectPrompt;
  finish(answer: boolean | readonly string[]): void;
}
const registerOutsideHost: Host['register'] = () => () => {};
let missingHostReported = false;

export class ApprovalHostMissingError extends Error {
  readonly code = 'approval_host_missing';

  constructor() {
    super('useReviewedRequest: the component is rendered outside the approval host.');
    this.name = 'ApprovalHostMissingError';
  }
}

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

function transferCall(data: string) {
  try {
    return tokenCalls.parseTransaction({ data });
  } catch {
    return null;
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

function approvalRows(
  facts: ApprovalFacts,
  client: QueryClient | undefined
): Array<{ label: string; value: ReactNode }> {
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
    const preferences = preferencesRepository.read();
    const network = networkForChainId(facts.chainId, preferences.networks);
    rows.push({ label: 'To', value: facts.to ?? 'Contract creation' });
    if (facts.data.length === 2 || facts.value > 0n) {
      rows.push({
        label: facts.data.length === 2 ? 'Amount' : 'Amount in PAX',
        value: `${ethers.formatEther(facts.value)} PAX`,
      });
    }
    const scope = getWalletQueryScope();
    const portfolio =
      networkForChainId(preferences.activeChainId, preferences.networks).chainId === facts.chainId
        ? client?.getQueryData<Awaited<ReturnType<typeof fetchPortfolio>>>(
            queryKeys.portfolio(facts.account, scope)
          )
        : undefined;
    const token = portfolio?.token_holdings?.find(
      (entry) => entry.contract_address.toLowerCase() === facts.to?.toLowerCase()
    );
    if (facts.to && facts.data.length >= 138) {
      const call = transferCall(facts.data);
      if (call?.name === 'transfer') {
        const known =
          token &&
          token.decimals_known &&
          token.symbol &&
          typeof token.decimals === 'number' &&
          Number.isInteger(token.decimals) &&
          token.decimals >= 0 &&
          token.decimals <= 36;
        const amount = call.args[1] as bigint;
        rows.push(
          { label: 'Recipient', value: call.args[0] as string },
          {
            label: 'Token amount',
            value: known
              ? `${ethers.formatUnits(amount, token.decimals!)} ${token.symbol}`
              : `${amount} raw units`,
          },
          { label: 'Token contract', value: facts.to }
        );
      }
    }
    const call = callFacts(facts, token);
    if (call) {
      if (call.request) rows[0] = { label: 'Request', value: call.request };
      rows.push(...call.rows);
    }
    const gasPrice = facts.maxFeePerGas ?? facts.gasPrice;
    const fee =
      facts.gasLimit !== undefined && gasPrice !== undefined
        ? `${ethers.formatEther(facts.gasLimit * gasPrice)} PAX`
        : [
            facts.gasLimit === undefined ? '' : `Gas limit: ${facts.gasLimit}`,
            facts.maxFeePerGas === undefined
              ? ''
              : `Max fee per gas: ${ethers.formatUnits(facts.maxFeePerGas, 'gwei')} gwei`,
            facts.maxPriorityFeePerGas === undefined
              ? ''
              : `Max priority fee per gas: ${ethers.formatUnits(facts.maxPriorityFeePerGas, 'gwei')} gwei`,
          ]
            .filter(Boolean)
            .join(' · ') || 'Paid in PAX';
    rows.push(
      {
        label: 'Network',
        value: `${network.chainId === facts.chainId ? network.name : 'Unknown network'} (${facts.chainId})`,
      },
      { label: 'Network fee', value: fee },
      {
        label: 'Call data',
        value:
          preferences.developerMode && preferences.showHexData ? (
            <code className="whitespace-pre-wrap break-all font-mono">{facts.data}</code>
          ) : (
            callDescription(facts.data)
          ),
      }
    );
    for (const [label, value] of [
      ['Gas limit', facts.gasLimit?.toString()],
      [
        'Gas price',
        facts.gasPrice === undefined
          ? undefined
          : `${ethers.formatUnits(facts.gasPrice, 'gwei')} gwei`,
      ],
      [
        'Max fee per gas',
        facts.maxFeePerGas === undefined
          ? undefined
          : `${ethers.formatUnits(facts.maxFeePerGas, 'gwei')} gwei`,
      ],
      [
        'Max priority fee per gas',
        facts.maxPriorityFeePerGas === undefined
          ? undefined
          : `${ethers.formatUnits(facts.maxPriorityFeePerGas, 'gwei')} gwei`,
      ],
      ['Nonce', facts.nonce?.toString()],
    ]) {
      if (value !== undefined) rows.push({ label: label!, value });
    }
  } else {
    if (facts.kind === 'typed-data' && facts.payload && typeof facts.payload === 'object') {
      const domain = (facts.payload as Record<string, unknown>).domain;
      if (domain && typeof domain === 'object') {
        const labels = new Map([
          ['name', 'Domain name'],
          ['version', 'Domain version'],
          ['chainId', 'Domain chain'],
          ['verifyingContract', 'Verifying contract'],
          ['salt', 'Domain salt'],
        ]);
        for (const [key, value] of Object.entries(domain)) {
          rows.push({
            label: labels.get(key) ?? `Domain ${key}`,
            value:
              typeof value === 'string' || typeof value === 'number'
                ? String(value)
                : JSON.stringify(value),
          });
        }
      }
    }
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

function ApprovalPrompt({ current, answer }: { current: WaitingApproval; answer: Host['answer'] }) {
  const client = useContext(QueryClientContext);
  const controls = useRef<HTMLDivElement>(null);
  const [appeared] = useState(Date.now);
  const [inert, setInert] = useState(true);
  useEffect(() => {
    controls.current?.querySelector<HTMLButtonElement>('[data-approval-reject]')?.focus();
    const timer = setTimeout(
      () => setInert(false),
      Math.max(0, APPROVAL_INERT_MS - (Date.now() - appeared))
    );
    const panel = controls.current?.closest('dialog');
    const backdrop = panel?.parentElement;
    const dismiss = (event: MouseEvent) => {
      if (event.target === backdrop) answer(current.id, false);
    };
    backdrop?.addEventListener('click', dismiss);
    return () => {
      clearTimeout(timer);
      backdrop?.removeEventListener('click', dismiss);
    };
  }, [answer, appeared, current.id]);
  return (
    <div ref={controls} className="wallet-space-y-4">
      {current.account && (
        <div
          role="group"
          aria-label="Signing account"
          className="flex items-center justify-between gap-3 text-footnote"
        >
          <span className="text-pax-secondary">Signing account</span>
          <span className="min-w-0 break-words text-right" title={current.facts.account}>
            {current.account.name} · {shortenAddress(current.facts.account)}
          </span>
        </div>
      )}
      <ApprovalSummary rows={approvalRows(current.facts, client)} />
      <div className="grid grid-cols-2 gap-3">
        <Button data-approval-reject variant="secondary" onClick={() => answer(current.id, false)}>
          Reject
        </Button>
        <Button
          disabled={inert}
          onClick={() => {
            if (Date.now() - appeared >= APPROVAL_INERT_MS) answer(current.id, true);
          }}
        >
          Approve
        </Button>
      </div>
    </div>
  );
}

function assertSigningAccount(facts: ApprovalFacts | null, accounts: ApprovalAccounts | undefined) {
  if (!facts || !accounts) return;
  const address = facts.account.toLowerCase();
  if (accounts.activeAccount?.address.toLowerCase() === address) return;
  const requested = accounts.accounts.find((account) => account.address.toLowerCase() === address);
  throw new ApprovalRejectedError(
    `Request for ${requested?.name ?? facts.account} refused: this account is not active.`
  );
}

export function ApprovalHost({
  children,
}: {
  children: (confirm: Host['confirm'], cancelAll: Host['cancelAll']) => ReactNode;
}) {
  const [host, setHost] = useState(createApprovalHost);
  const active = useRef(host);
  const accounts = useRef<ApprovalAccounts>();
  const closed = useRef(false);
  const [dapps, setDapps] = useState<readonly DappWaiting[]>([]);
  const dappQueue = useRef<DappWaiting[]>([]);
  const nextDappId = useRef(0);
  const grant = useRef<ApprovalFacts | null>(null);
  const confirm = useCallback(async (request: ConfirmRequest) => {
    const facts = approvalFacts(request);
    assertSigningAccount(facts, accounts.current);
    const allowed = grant.current;
    if (
      allowed &&
      facts &&
      (registrationCovers(allowed, facts) ||
        (allowed.kind === 'typed-data' &&
          facts.kind === 'typed-data' &&
          allowed.account.toLowerCase() === facts.account.toLowerCase() &&
          JSON.stringify(allowed.payload) === JSON.stringify(facts.payload)))
    ) {
      grant.current = null;
      return Promise.resolve(true);
    }
    return active.current.confirm(request);
  }, []);
  const cancelAll = useCallback(() => {
    grant.current = null;
    dappQueue.current.slice().forEach((entry) => entry.finish(false));
    active.current.cancelAll();
  }, []);
  const connectApproval = useMemo<ConnectApprovalPort>(
    () => ({
      ask(prompt, signal) {
        if (closed.current || signal.aborted) return Promise.resolve(false);
        return new Promise((resolve) => {
          const abort = () => entry.finish(false);
          const entry: DappWaiting = {
            id: ++nextDappId.current,
            prompt,
            finish(answer) {
              if (!dappQueue.current.includes(entry)) return;
              signal.removeEventListener('abort', abort);
              dappQueue.current = dappQueue.current.filter((item) => item !== entry);
              if (!closed.current) setDapps([...dappQueue.current]);
              resolve(answer);
            },
          };
          dappQueue.current.push(entry);
          signal.addEventListener('abort', abort, { once: true });
          setDapps([...dappQueue.current]);
        });
      },
      async execute(request, action) {
        if (closed.current || grant.current) throw new Error('Another approval is being signed.');
        const facts = approvalFacts(request);
        assertSigningAccount(facts, accounts.current);
        grant.current = facts;
        try {
          return await action();
        } finally {
          if (grant.current === facts) grant.current = null;
        }
      },
    }),
    []
  );
  const setAccounts = useCallback<Host['setAccounts']>(
    (next) => {
      if (
        accounts.current?.activeAccount?.id !== next.activeAccount?.id ||
        accounts.current?.activeAccount?.address !== next.activeAccount?.address
      )
        cancelAll();
      accounts.current = next;
      active.current.setAccounts(next);
    },
    [cancelAll]
  );
  const register = useCallback<Host['register']>(
    (review, options) => active.current.register(review, options),
    []
  );
  const current = useSyncExternalStore(host.subscribe, host.current, host.current);

  useEffect(() => {
    if (closed.current) {
      active.current = createApprovalHost();
      if (accounts.current) active.current.setAccounts(accounts.current);
      closed.current = false;
      setHost(active.current);
    }
    return () => {
      closed.current = true;
      cancelAll();
      active.current.close();
    };
  }, [cancelAll]);

  return (
    <ApprovalOpenContext.Provider value={Boolean(current || dapps.length)}>
      <ConnectApprovalContext.Provider value={connectApproval}>
        <ReviewedContext.Provider value={register}>
          <AccountsContext.Provider value={setAccounts}>
            {children(confirm, cancelAll)}
          </AccountsContext.Provider>
          {current && (
            <Dialog
              key={current.id}
              open
              variant="sheet"
              title="Approve request"
              onClose={() => host.answer(current.id, false)}
            >
              <ApprovalPrompt current={current} answer={host.answer} />
            </Dialog>
          )}
          {!current && dapps[0] && (
            <DappApprovalDialog
              key={dapps[0].id}
              prompt={dapps[0].prompt}
              answer={dapps[0].finish}
            />
          )}
        </ReviewedContext.Provider>
      </ConnectApprovalContext.Provider>
    </ApprovalOpenContext.Provider>
  );
}

export function useReviewedRequest(): Host['register'] {
  const register = useContext(ReviewedContext);
  const releases = useRef(new Set<() => void>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const pending = releases.current;
    return () => {
      mounted.current = false;
      pending.forEach((release) => release());
    };
  }, [register]);
  const registerReview = useCallback<Host['register']>(
    (review, options) => {
      if (!mounted.current || register === null) return () => {};
      const release = register(review, options);
      const releaseReview = () => {
        if (releases.current.delete(releaseReview)) release();
      };
      releases.current.add(releaseReview);
      return releaseReview;
    },
    [register]
  );
  if (register !== null) return registerReview;
  if (process.env.NODE_ENV !== 'production') throw new ApprovalHostMissingError();
  if (!missingHostReported) {
    missingHostReported = true;
    captureError(new ApprovalHostMissingError(), 'approval_host_missing');
  }
  return registerOutsideHost;
}

type ApprovedWalletProps = Omit<WalletProviderProps, 'localConfirm' | 'localOnLock'>;

function WalletApprovalAccounts() {
  const { accounts, activeAccount } = useWallet();
  const setAccounts = useContext(AccountsContext);
  useLayoutEffect(() => {
    setAccounts?.({ accounts, activeAccount });
  }, [accounts, activeAccount, setAccounts]);
  return null;
}

function WalletWithApproval({
  props,
  confirm,
  cancelAll,
}: {
  props: ApprovedWalletProps;
  confirm: Host['confirm'];
  cancelAll: Host['cancelAll'];
}) {
  const delegate = props.confirm;
  const embeddedConfirm = useCallback(
    (request: ConfirmRequest) => confirmEmbeddedRequest(request, confirm, delegate),
    [confirm, delegate]
  );
  return (
    <WalletProvider
      {...props}
      confirm={embeddedConfirm}
      localConfirm={confirm}
      localOnLock={cancelAll}
    >
      <WalletApprovalAccounts />
      <ConnectProvider>{props.children}</ConnectProvider>
    </WalletProvider>
  );
}

export function ApprovedWalletProvider(props: ApprovedWalletProps) {
  return (
    <ApprovalHost>
      {(confirm, cancelAll) => (
        <WalletWithApproval props={props} confirm={confirm} cancelAll={cancelAll} />
      )}
    </ApprovalHost>
  );
}
