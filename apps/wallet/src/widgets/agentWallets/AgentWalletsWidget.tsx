'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentClient,
  createOwnerClient,
  type OwnerClient,
  type GatewayOwnerOptions,
} from '@sidioralabs/paxeer-wallet';
import {
  assertAgentAddress,
  type AgentCreationClient,
  type AgentRevokeBalances,
} from '@sidioralabs/paxeer-wallet-core/agents';
import { Button, TextField } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { useWallet } from '@/providers/WalletProvider';
import { getAgentWalletsMessages } from '@/lib/locale/agent-wallets-messages';
import { getMessages } from '@/lib/locale/messages';
import { getWalletAddressTokenBalances } from '@/lib/data';
import { Interface } from 'ethers';
import { authRedirectUrl, localRpcProvider, resolveWalletConfig } from '@/wallet/config';
import { IdentitySession } from '@/wallet/identity';
import { PAXEER_CONFIG } from '@/lib/constants';
import { AgentList } from './AgentList';
import { AgentDetail } from './AgentDetail';
import { CreateAgent } from './CreateAgent';
import { ClaimAgent } from './ClaimAgent';

export interface AgentWalletRuntime {
  owner: Pick<
    OwnerClient,
    | 'list'
    | 'read'
    | 'claim'
    | 'fund'
    | 'sweep'
    | 'freeze'
    | 'unfreeze'
    | 'updatePolicy'
    | 'listRules'
    | 'addRule'
    | 'removeRule'
    | 'listBudgets'
    | 'addBudget'
    | 'removeBudget'
    | 'activity'
  >;
  agent: AgentCreationClient;
  ownerUserId: string;
  ownerAddress: `0x${string}`;
  balances(did: string): Promise<AgentRevokeBalances>;
  isCurrent(): boolean;
  verifyWithdrawal?(input: {
    from: string;
    to: string;
    token: string | null;
    amount: string;
    txHash: string;
  }): Promise<boolean>;
}

export function createAgentWalletRuntime(
  options: GatewayOwnerOptions & {
    ownerUserId: string;
    ownerAddress: `0x${string}`;
    isCurrent(): boolean;
  }
): AgentWalletRuntime {
  assertAgentAddress(options.ownerAddress);
  const owner = createOwnerClient({
    ...options,
    getAccessToken: async () => {
      if (!options.isCurrent()) return null;
      const token = await options.getAccessToken();
      return options.isCurrent() ? token : null;
    },
  });
  return {
    owner,
    agent: new AgentClient({ apiUrl: options.gatewayUrl, fetch: options.fetch }),
    ownerUserId: options.ownerUserId,
    ownerAddress: options.ownerAddress,
    isCurrent: options.isCurrent,
    async verifyWithdrawal(input) {
      const rpc = localRpcProvider(PAXEER_CONFIG.rpcUrl, 125);
      try {
        const [tx, receipt] = await Promise.all([
          rpc.getTransaction(input.txHash),
          rpc.getTransactionReceipt(input.txHash),
        ]);
        if (
          !tx ||
          !receipt ||
          receipt.status !== 1 ||
          tx.chainId !== 125n ||
          tx.from.toLowerCase() !== input.from.toLowerCase()
        )
          return false;
        if (!input.token)
          return (
            tx.to?.toLowerCase() === input.to.toLowerCase() &&
            tx.value === BigInt(input.amount) &&
            tx.data === '0x'
          );
        if (tx.to?.toLowerCase() !== input.token.toLowerCase() || tx.value !== 0n) return false;
        const token = new Interface([
          'function transfer(address to, uint256 amount)',
          'event Transfer(address indexed from, address indexed to, uint256 value)',
        ]);
        const call = token.decodeFunctionData('transfer', tx.data);
        if (
          String(call[0]).toLowerCase() !== input.to.toLowerCase() ||
          call[1] !== BigInt(input.amount)
        )
          return false;
        return receipt.logs.some((log) => {
          if (log.address.toLowerCase() !== input.token!.toLowerCase()) return false;
          try {
            const event = token.parseLog(log);
            return (
              event?.args[0].toLowerCase() === input.from.toLowerCase() &&
              event.args[1].toLowerCase() === input.to.toLowerCase() &&
              event.args[2] === BigInt(input.amount)
            );
          } catch {
            return false;
          }
        });
      } finally {
        rpc.destroy();
      }
    },
    async balances(did) {
      const detail = await owner.read(did);
      if (detail.did !== did || !detail.wallet) throw new Error('Agent wallet unavailable');
      const tokens = await getWalletAddressTokenBalances(detail.wallet.address, { chainId: 125 });
      if (tokens.some((item) => !item.token || !item.token.type))
        throw new Error('Incomplete token inventory');
      return {
        native_wei: detail.wallet.native_wei,
        tokens: tokens
          .filter((item) => item.token?.type === 'ERC-20')
          .map((item) => ({ token: item.token!.address_hash, balance: item.value })),
      };
    },
  };
}

export const AgentWalletRuntimeContext = createContext<AgentWalletRuntime | null>(null);

export function AgentWalletsWidget({ runtime }: { runtime?: AgentWalletRuntime } = {}) {
  const supplied = useContext(AgentWalletRuntimeContext);
  const session = runtime ?? supplied;
  if (!session) return <OwnerAgentWallets />;
  return (
    <AgentWalletsScreen key={`${session.ownerUserId}:${session.ownerAddress}`} runtime={session} />
  );
}

function OwnerAgentWallets() {
  const wallet = useWallet();
  const config = useMemo(() => resolveWalletConfig(), []);
  const current = useRef(wallet);
  current.current = wallet;
  const [session, setSession] = useState<{
    identity: IdentitySession;
    runtime: AgentWalletRuntime;
    authenticated: boolean;
  } | null>(null);
  const { status, mode, address, chainId, writeEpoch, embeddedLock } = wallet;
  const ownerUserId = wallet.identity?.id;

  useEffect(() => {
    setSession(null);
    if (
      !config.ok ||
      status !== 'ready' ||
      mode !== 'embedded' ||
      chainId !== 125 ||
      !address ||
      !ownerUserId
    )
      return;

    let live = true;
    let authenticated = false;
    let generation = 0;
    // Protected wallet sessions stay in their vault. Any separate owner sign-in is memory only.
    const identity = IdentitySession.create(config.config, {
      persistSession: !embeddedLock,
      detectSessionInUrl: false,
    });
    const accountCurrent = () =>
      live &&
      current.current.identity?.id === ownerUserId &&
      current.current.isWriteCurrent(writeEpoch, address, 125);
    const publish = (userId: string | undefined) => {
      if (!accountCurrent()) return;
      const admitted = userId === ownerUserId;
      if (admitted === authenticated && generation > 0) return;
      authenticated = admitted;
      const epoch = ++generation;
      const runtime = createAgentWalletRuntime({
        gatewayUrl: config.config.gatewayUrl,
        ownerUserId,
        ownerAddress: address,
        isCurrent: () => accountCurrent() && authenticated && generation === epoch,
        getAccessToken: async () => {
          if (!accountCurrent() || !authenticated || generation !== epoch) return null;
          const next = await identity.session();
          if (next?.user.id !== ownerUserId) {
            publish(next?.user.id);
            return null;
          }
          return accountCurrent() && authenticated && generation === epoch
            ? next.access_token
            : null;
        },
      });
      setSession({ identity, runtime, authenticated });
    };
    const unsubscribe = identity.onChange((_event, next) => publish(next?.user.id));
    void identity
      .session()
      .then((next) => publish(next?.user.id))
      .catch(() => publish(undefined));
    return () => {
      live = false;
      authenticated = false;
      unsubscribe();
      identity.stop();
    };
  }, [config, status, mode, address, chainId, writeEpoch, ownerUserId, embeddedLock]);

  if (session?.authenticated && session.runtime.isCurrent())
    return <AgentWalletsScreen key={`${ownerUserId}:${writeEpoch}`} runtime={session.runtime} />;
  if (session && status === 'ready' && mode === 'embedded' && chainId === 125)
    return <OwnerSignIn identity={session.identity} />;
  return <OwnerSessionUnavailable />;
}

function OwnerSignIn({ identity }: { identity: IdentitySession }) {
  const wallet = useWallet();
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const copy = getMessages(locale).onboarding;
  const [email, setEmail] = useState(wallet.identity?.email ?? '');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  async function submit() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (sent) {
        const user = await identity.verifyEmailCode(email.trim(), code.trim());
        if (user.id !== wallet.identity?.id) throw new Error('Owner identity mismatch');
      } else {
        const resolved = resolveWalletConfig();
        if (!resolved.ok) throw new Error('Owner session unavailable');
        await identity.sendEmailCode(
          email.trim(),
          authRedirectUrl(resolved.config, location.origin)
        );
        setSent(true);
      }
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setBusy(false);
      setCode('');
    }
  }
  return (
    <section className="mx-auto flex w-full max-w-column flex-col gap-4 p-4">
      <h1>{words.title}</h1>
      <p>{words.unavailable}</p>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextField
          name="ownerEmail"
          label={copy.emailLabel}
          type="email"
          required
          value={email}
          disabled={busy || sent}
          onChange={(event) => setEmail(event.target.value)}
        />
        {sent && (
          <TextField
            name="ownerCode"
            label={copy.codeLabel}
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={code}
            disabled={busy}
            onChange={(event) => setCode(event.target.value)}
          />
        )}
        <Button type="submit" disabled={busy}>
          {sent ? copy.verifyCode : copy.sendCode}
        </Button>
        {sent && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setSent(false);
              setCode('');
              setFailed(false);
            }}
          >
            {copy.back}
          </Button>
        )}
        {failed && <p role="alert">{copy.signInFailed}</p>}
      </form>
    </section>
  );
}

function OwnerSessionUnavailable() {
  const { locale } = useLocale();
  const { identity } = useWallet();
  const words = getAgentWalletsMessages(locale);
  return (
    <section className="mx-auto flex w-full max-w-column flex-col gap-4 p-4">
      <h1>{words.title}</h1>
      <p role="status">{identity ? words.connectionRequired : words.unavailable}</p>
    </section>
  );
}

export function AgentWalletsScreen({ runtime }: { runtime: AgentWalletRuntime }) {
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const [view, setView] = useState<'list' | 'create' | 'claim' | 'detail'>('list');
  const [did, setDid] = useState('');
  const [revision, setRevision] = useState(0);
  const current = useRef(runtime);
  current.current = runtime;
  const scoped = useMemo(
    () => ({ ...runtime, isCurrent: () => current.current === runtime && runtime.isCurrent() }),
    [runtime]
  );
  const back = () => {
    setView('list');
    setRevision((value) => value + 1);
  };
  return (
    <section
      className="mx-auto flex w-full max-w-column flex-col gap-4 p-4 text-pax-primary"
      aria-label={words.title}
    >
      <h1 className="text-xl font-semibold">{words.title}</h1>
      {view !== 'list' && (
        <Button variant="text" onClick={back}>
          {words.back}
        </Button>
      )}
      {view === 'list' && (
        <>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setView('create')}>{words.create}</Button>
            <Button variant="secondary" onClick={() => setView('claim')}>
              {words.claim}
            </Button>
          </div>
          <AgentList
            key={revision}
            runtime={scoped}
            onSelect={(next) => {
              setDid(next);
              setView('detail');
            }}
          />
        </>
      )}
      {view === 'create' && <CreateAgent runtime={scoped} />}
      {view === 'claim' && <ClaimAgent runtime={scoped} />}
      {view === 'detail' && <AgentDetail key={did} runtime={scoped} did={did} />}
    </section>
  );
}
export default AgentWalletsWidget;
