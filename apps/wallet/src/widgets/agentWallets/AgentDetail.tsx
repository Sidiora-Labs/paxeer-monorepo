'use client';

import { useEffect, useRef, useState } from 'react';
import { Interface } from 'ethers';
import { GatewayClientError, type OwnedAgent, type AgentSweepInput } from '@sidioralabs/paxeer-wallet';
import {
  agentPlans,
  assertAgentAddress,
  assertAgentAmount,
  AgentRevokeError,
  type AgentRevokeCheckpoint,
  type AgentRevokeBalances,
  type FormattedAgentActivity,
} from '@sidioralabs/paxeer-wallet-core/agents';
import { Button, TextField } from '@/components/ui';
import { Dialog } from '@/components/ui/overlay';
import { useLocale } from '@/providers/LocaleProvider';
import { getAgentWalletsMessages } from '@/lib/locale/agent-wallets-messages';
import { defineStorageRepository } from '@/platform/storage/registry';
import { localRpcProvider, resolveWalletConfig } from '@/wallet/config';
import type { Locale } from '@/lib/locale';
import type { AgentWalletRuntime } from './AgentWalletsWidget';
import { PolicyEditor } from './PolicyEditor';

const feeReserveMessages: Record<Locale, string> = {
  en: 'Gas reserve (wei; unused funds remain)',
  es: 'Reserva para gas (wei; el sobrante permanece)',
  fr: 'Réserve de frais (wei ; le solde inutilisé reste)',
  de: 'Gasreserve (wei; ungenutztes Guthaben bleibt)',
  pt: 'Reserva de gás (wei; o saldo não usado permanece)',
  it: 'Riserva gas (wei; i fondi inutilizzati rimangono)',
  ar: 'احتياطي رسوم الغاز (wei؛ يبقى الرصيد غير المستخدم)',
  hi: 'गैस आरक्षित राशि (wei; अप्रयुक्त धन बचा रहेगा)',
  ja: 'ガス予備額（wei・未使用分は残ります）',
  ko: '가스 예비금 (wei; 미사용 잔액은 남습니다)',
};

export async function quoteAgentRevokeSweep(
  input: {
    from: `0x${string}`;
    to: `0x${string}`;
    token: `0x${string}` | null;
    amount: string;
    previousTxHashes: readonly string[];
  },
  isCurrent: () => boolean
): Promise<{ amount: string; feeWei: string }> {
  if (!isCurrent()) throw new Error('Session changed');
  assertAgentAddress(input.from);
  assertAgentAddress(input.to);
  const config = resolveWalletConfig();
  if (!config.ok) throw new Error('Withdrawal fee estimate unavailable');
  const rpc = localRpcProvider(config.config.rpcUrl, 125);
  const quantity = (value: unknown): bigint => {
    if (typeof value !== 'string' || !/^0x[0-9a-f]+$/i.test(value))
      throw new Error('Invalid chain quantity');
    return BigInt(value);
  };
  try {
    if (quantity(await rpc.send('eth_chainId', [])) !== 125n) throw new Error('Wrong chain');
    // Earlier token withdrawals must settle before reading the native balance they pay fees from.
    for (const hash of input.previousTxHashes) {
      const receipt = await rpc.send('eth_getTransactionReceipt', [hash]);
      if (
        !receipt ||
        receipt.status !== '0x1' ||
        receipt.from?.toLowerCase() !== input.from.toLowerCase()
      )
        throw new Error('Previous withdrawal has not settled');
    }
    const [balanceHex, block, priorityHex] = await Promise.all([
      rpc.send('eth_getBalance', [input.from, 'latest']),
      rpc.send('eth_getBlockByNumber', ['latest', false]),
      rpc.send('eth_maxPriorityFeePerGas', []),
    ]);
    const balance = quantity(balanceHex);
    // The owner route pads gas by 20%; reserve twice the base fee plus the current tip.
    const feePerGas = 2n * quantity(block?.baseFeePerGas) + quantity(priorityHex);
    const transfer = new Interface(['function transfer(address to, uint256 amount)']);
    const tx = {
      from: input.from,
      to: input.token ?? input.to,
      value: '0x0',
      data: input.token ? transfer.encodeFunctionData('transfer', [input.to, input.amount]) : '0x',
    };
    const gas = quantity(await rpc.send('eth_estimateGas', [tx]));
    if (gas === 0n) throw new Error('Invalid gas estimate');
    let fee = ((gas * 120n) / 100n) * feePerGas;
    let amount = input.token ? BigInt(input.amount) : balance - fee;
    if (amount <= 0n || balance < fee) throw new Error('Insufficient balance for fees');
    if (!input.token) {
      // A receiving contract may use more gas for a nonzero transfer.
      const valueGas = quantity(
        await rpc.send('eth_estimateGas', [
          {
            ...tx,
            value: `0x${amount.toString(16)}`,
          },
        ])
      );
      const valueFee = ((valueGas * 120n) / 100n) * feePerGas;
      if (valueFee > fee) fee = valueFee;
      amount = balance - fee;
      if (amount <= 0n) throw new Error('Insufficient balance for fees');
      if (valueFee > 0n && valueFee !== ((gas * 120n) / 100n) * feePerGas) {
        const finalGas = quantity(
          await rpc.send('eth_estimateGas', [
            {
              ...tx,
              value: `0x${amount.toString(16)}`,
            },
          ])
        );
        if (((finalGas * 120n) / 100n) * feePerGas > fee)
          throw new Error('Withdrawal fee estimate changed');
      }
    }
    if (!isCurrent()) throw new Error('Session changed');
    return { amount: amount.toString(), feeWei: fee.toString() };
  } finally {
    rpc.destroy();
  }
}

const checkpoints = defineStorageRepository<Record<string, AgentRevokeCheckpoint>>({
  id: 'agent-revocations',
  key: 'paxport:v1:agent-revocations',
  owner: 'agent-wallets',
  schema: 'AgentRevokeCheckpoint map',
  version: 1,
  area: 'local',
  accountScoped: true,
  sensitivity: 'security-relevant',
  retention: 'Until revocation completes or account removal',
  quotaBytes: 262144,
  migration: 'No previous version',
  resetOn: ['reset', 'logout', 'account-removal', 'uninstall'],
  corruption: 'fail-closed',
  prohibitedData: ['private keys', 'access tokens', 'claim signatures'],
  fallback: () => ({}),
  parse(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid revocations');
    const result: Record<string, AgentRevokeCheckpoint> = {};
    for (const [key, checkpoint] of Object.entries(value))
      result[key] = agentPlans.resumeRevoke(checkpoint as AgentRevokeCheckpoint).checkpoint;
    return result;
  },
});

type Transfer = {
  kind: 'fund' | 'withdraw' | 'sweep';
  amount: string;
  token: `0x${string}` | null;
  from: string;
  to: `0x${string}`;
  feeWei?: string;
};

export function AgentDetail({ runtime, did }: { runtime: AgentWalletRuntime; did: string }) {
  const [scope, setScope] = useState({ runtime, did, revision: 0 });
  if (scope.runtime !== runtime || scope.did !== did)
    setScope({ runtime, did, revision: scope.revision + 1 });
  return <AgentDetailScreen key={scope.revision} runtime={runtime} did={did} />;
}

function AgentDetailScreen({ runtime, did }: { runtime: AgentWalletRuntime; did: string }) {
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const [agent, setAgent] = useState<OwnedAgent | null>(null);
  const [balances, setBalances] = useState<AgentRevokeBalances | null>(null);
  const [activity, setActivity] = useState<FormattedAgentActivity[]>([]);
  const [error, setError] = useState<'failed' | 'invalid' | 'uncertain' | 'revokeFailed' | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const [token, setToken] = useState('');
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [checkpoint, setCheckpoint] = useState<AgentRevokeCheckpoint | null>(null);
  const [txHash, setTxHash] = useState('');
  const [transaction, setTransaction] = useState<string | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const live = useRef(true);
  const current = useRef({ runtime, did });
  current.current = { runtime, did };
  const running = useRef(false);
  const confirmation = useRef<((accepted: boolean) => void) | null>(null);
  const storageKey = `${runtime.ownerUserId}:${did}`;
  const isCurrent = () =>
    live.current &&
    current.current.runtime === runtime &&
    current.current.did === did &&
    runtime.isCurrent();
  async function refresh() {
    if (!isCurrent()) return;
    setStorageReady(false);
    const restored = checkpoints.read(runtime.ownerAddress)[storageKey] ?? null;
    if (restored && restored.did !== did) throw new Error('Revocation agent mismatch');
    setCheckpoint(restored);
    setStorageReady(true);
    const [detail, inventory, events] = await Promise.all([
      runtime.owner.read(did),
      runtime.balances(did),
      agentPlans.activity(runtime.owner, did),
    ]);
    if (!isCurrent()) return;
    if (detail.did !== did || detail.owner_user_id !== runtime.ownerUserId)
      throw new Error('Agent owner mismatch');
    if (detail.wallet) assertAgentAddress(detail.wallet.address);
    setAgent(detail);
    setBalances(inventory);
    setActivity(events);
  }
  useEffect(() => {
    live.current = true;
    void refresh().catch(() => {
      if (isCurrent()) setError('failed');
    });
    return () => {
      live.current = false;
      confirmation.current?.(false);
      confirmation.current = null;
    };
    // Each detail is mounted for a single owner and agent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, did]);
  async function action(work: () => Promise<void>, failure: 'failed' | 'revokeFailed' = 'failed') {
    if (running.current || !isCurrent()) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch {
      if (isCurrent()) setError(failure);
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  }
  function save(next: AgentRevokeCheckpoint) {
    if (next.did !== did) throw new Error('Revocation agent mismatch');
    checkpoints.write(
      { ...checkpoints.read(runtime.ownerAddress), [storageKey]: next },
      runtime.ownerAddress
    );
    if (isCurrent()) setCheckpoint(next);
  }
  function review(kind: 'fund' | 'withdraw') {
    try {
      if (!agent?.wallet || uncertain || !storageReady || !isCurrent()) return;
      if (
        checkpoint &&
        (kind !== 'fund' ||
          checkpoint.sweepPending ||
          checkpoint.steps[checkpoint.next]?.kind !== 'sweep')
      )
        return;
      if (checkpoint && token) throw new Error('Revocation funding must use PAX');
      assertAgentAmount(amount);
      if (BigInt(amount) === 0n) throw new Error('Amount must be positive');
      if (token) assertAgentAddress(token);
      assertAgentAddress(runtime.ownerAddress);
      setError(null);
      setTransfer({
        kind,
        amount,
        token: token ? (token as `0x${string}`) : null,
        from: kind === 'fund' ? runtime.ownerAddress : agent.wallet.address,
        to: kind === 'fund' ? agent.wallet.address : runtime.ownerAddress,
      });
    } catch {
      setError('invalid');
    }
  }
  function dismiss() {
    confirmation.current?.(false);
    confirmation.current = null;
    setTransfer(null);
  }
  async function send() {
    const reviewed = transfer;
    if (!reviewed || !isCurrent()) {
      dismiss();
      return;
    }
    if (confirmation.current) {
      const resolve = confirmation.current;
      confirmation.current = null;
      setTransfer(null);
      resolve(true);
      return;
    }
    await action(async () => {
      setTransfer(null);
      try {
        const input = { amount: reviewed.amount, token: reviewed.token };
        if (
          reviewed.kind === 'fund' &&
          checkpoint &&
          !checkpoint.steps.some((step) => step.kind === 'sweep' && step.token === null)
        ) {
          const steps = [...checkpoint.steps];
          steps.splice(
            steps.findIndex((step) => step.kind === 'freeze'),
            0,
            {
              kind: 'sweep',
              token: null,
              amount: reviewed.amount,
            }
          );
          save(agentPlans.resumeRevoke({ ...checkpoint, steps }).checkpoint);
        }
        const result =
          reviewed.kind === 'fund'
            ? await runtime.owner.fund(did, input)
            : await runtime.owner.sweep(did, { ...input, to: reviewed.to });
        setTransaction(result.tx_hash);
        setAmount('');
      } catch {
        setUncertain(true);
        setError('uncertain');
        return;
      }
      await refresh();
    });
  }
  async function runRevoke() {
    if (!checkpoint || checkpoint.did !== did || !storageReady || !agent?.wallet) return;
    await action(async () => {
      const plan = agentPlans.resumeRevoke(checkpoint);
      let cancelled = false;
      let durable = checkpoint;
      const amounts = new Map<number, string>();
      const persist = (next: AgentRevokeCheckpoint) => {
        const updated = {
          ...next,
          steps: next.steps.map((step, index) =>
            step.kind === 'sweep' && amounts.has(index)
              ? { ...step, amount: amounts.get(index)! }
              : step
          ),
        };
        save(updated);
        durable = updated;
      };
      const requireCurrent = (target: string) => {
        if (target !== did) throw new Error('Revocation agent mismatch');
        if (!isCurrent()) throw new Error('Session changed');
      };
      const owner = {
        ...runtime.owner,
        sweep: async (target: string, input: AgentSweepInput) => {
          if (target !== did) throw new Error('Revocation agent mismatch');
          if (!isCurrent()) {
            cancelled = true;
            throw new Error('Session changed');
          }
          const quoteInput = {
            from: agent.wallet!.address,
            to: runtime.ownerAddress,
            token: input.token ?? null,
            amount: input.amount,
            previousTxHashes: durable.transactions.map((entry) => entry.txHash),
          };
          const quote = await quoteAgentRevokeSweep(quoteInput, isCurrent);
          requireCurrent(target);
          assertAgentAmount(quote.amount);
          assertAgentAmount(quote.feeWei);
          if (BigInt(quote.amount) === 0n || (input.token && quote.amount !== input.amount))
            throw new Error('Invalid withdrawal quote');
          amounts.set(durable.next, quote.amount);
          persist(durable);
          const accepted = await new Promise<boolean>((resolve) => {
            confirmation.current = resolve;
            setTransfer({
              kind: 'sweep',
              amount: quote.amount,
              feeWei: quote.feeWei,
              token: input.token ?? null,
              from: agent.wallet!.address,
              to: runtime.ownerAddress,
            });
          });
          if (!accepted || !isCurrent()) {
            cancelled = true;
            throw new Error('Transfer cancelled');
          }
          const fresh = await quoteAgentRevokeSweep(quoteInput, isCurrent);
          requireCurrent(target);
          if (
            BigInt(fresh.amount) < BigInt(quote.amount) ||
            BigInt(fresh.feeWei) > BigInt(quote.feeWei)
          )
            throw new Error('Withdrawal quote changed');
          // Persist the reviewed amount and submission intent before entering the owner route.
          persist({ ...durable, sweepPending: true });
          try {
            return await runtime.owner.sweep(target, {
              ...input,
              amount: quote.amount,
              to: runtime.ownerAddress,
            });
          } catch (failure) {
            // These owner-route refusals occur before signing. send_failed is ambiguous.
            if (
              failure instanceof GatewayClientError &&
              [
                'unauthorized',
                'forbidden',
                'malformed_did',
                'invalid_body',
                'not_found',
                'agent_wallet_missing',
                'no_destination',
              ].includes(failure.code) &&
              [400, 401, 403, 404].includes(failure.status)
            )
              persist({ ...durable, sweepPending: false });
            throw failure;
          }
        },
        freeze: (target: string) => {
          requireCurrent(target);
          return runtime.owner.freeze(target);
        },
        updatePolicy: (...args: Parameters<typeof runtime.owner.updatePolicy>) => {
          requireCurrent(args[0]);
          return runtime.owner.updatePolicy(...args);
        },
        listRules: (target: string) => {
          requireCurrent(target);
          return runtime.owner.listRules(target);
        },
        removeRule: (target: string, ruleId: string) => {
          requireCurrent(target);
          return runtime.owner.removeRule(target, ruleId);
        },
        listBudgets: (target: string) => {
          requireCurrent(target);
          return runtime.owner.listBudgets(target);
        },
        removeBudget: (target: string, budgetId: string) => {
          requireCurrent(target);
          return runtime.owner.removeBudget(target, budgetId);
        },
      };
      try {
        // The core plan records intent before calling sweep; the screen must first quote and confirm it.
        await plan.run(owner, (next) => persist({ ...next, sweepPending: false }));
      } catch (failure) {
        if (failure instanceof AgentRevokeError) {
          if (!durable.sweepPending && plan.checkpoint.sweepPending)
            plan.resolveSweep({ status: 'not_submitted' });
          persist(plan.checkpoint);
        }
        if (!cancelled) throw failure;
        return;
      }
      await refresh();
    }, 'revokeFailed');
  }
  if (!agent)
    return (
      <div className="flex flex-col gap-3" aria-busy={busy}>
        <p role={error ? 'alert' : 'status'}>{error ? words[error] : words.loading}</p>
        {error && (
          <Button variant="secondary" disabled={busy} onClick={() => void action(refresh)}>
            {words.refresh}
          </Button>
        )}
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col gap-5" aria-busy={busy}>
      <h2 className="text-lg font-semibold">{agent.label}</h2>
      <p dir="ltr" className="break-all">
        {agent.did}
      </p>
      <p dir="ltr" className="break-all">
        {agent.wallet?.address}
      </p>
      <p>
        {words[agent.policy.mode]} · {agent.is_frozen ? words.paused : words.active}
      </p>
      {error && <p role="alert">{words[error]}</p>}
      {transaction && (
        <p role="status" dir="ltr" className="break-all">
          {transaction}
        </p>
      )}
      <Button variant="secondary" disabled={busy} onClick={() => void action(refresh)}>
        {words.refresh}
      </Button>
      <section aria-label={words.balance}>
        <h3>{words.balance}</h3>
        <p>{balances?.native_wei ?? words.noBalance} PAX (wei)</p>
        <ul>
          {balances?.tokens.map((item) => (
            <li key={item.token} className="break-all" dir="ltr">
              {item.balance ?? words.noBalance} · {item.token}
            </li>
          ))}
        </ul>
      </section>
      <fieldset
        disabled={
          busy ||
          uncertain ||
          !storageReady ||
          !agent.wallet ||
          (!!checkpoint &&
            (checkpoint.sweepPending || checkpoint.steps[checkpoint.next]?.kind !== 'sweep'))
        }
        className="flex min-w-0 flex-col gap-3"
      >
        <TextField
          label={words.amount}
          name="amount"
          inputMode="numeric"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextField
          label={words.token}
          name="token"
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => review('fund')}>{words.fund}</Button>
          <Button variant="secondary" disabled={!!checkpoint} onClick={() => review('withdraw')}>
            {words.withdraw}
          </Button>
          <Button
            variant="secondary"
            disabled={!!checkpoint}
            onClick={() =>
              void action(async () => {
                if (agent.is_frozen)
                  await agentPlans.policy(did, [{ kind: 'unfreeze' }]).run(runtime.owner);
                else await runtime.owner.freeze(did);
                await refresh();
              })
            }
          >
            {agent.is_frozen ? words.resume : words.pause}
          </Button>
        </div>
      </fieldset>
      <PolicyEditor
        key={JSON.stringify(agent.policy)}
        runtime={runtime}
        agent={agent}
        disabled={busy || !!checkpoint || !storageReady}
        onChanged={refresh}
      />
      <section className="flex flex-col gap-3" aria-label={words.revoke}>
        <h2>{words.revoke}</h2>
        <p>{words.revokeHelp}</p>
        {!checkpoint && (
          <Button
            variant="secondary"
            disabled={busy || uncertain || !storageReady || !agent.wallet}
            onClick={() =>
              void action(async () => {
                const inventory = await runtime.balances(did);
                if (!isCurrent()) return;
                const plan = await agentPlans.revoke(runtime.owner, did, inventory);
                save(plan.checkpoint);
              })
            }
          >
            {words.prepareRevoke}
          </Button>
        )}
        {checkpoint && (
          <>
            <ol className="flex flex-col gap-2">
              {checkpoint.steps.map((step, index) => (
                <li key={index} aria-current={index === checkpoint.next ? 'step' : undefined}>
                  {index + 1}. {words[step.kind]}:{' '}
                  {index < checkpoint.next ? words.complete : words.pending}
                  {step.kind === 'sweep' && (
                    <p className="break-all" dir="ltr">
                      {step.amount} · {step.token ?? 'PAX'} → {runtime.ownerAddress}
                    </p>
                  )}
                  {'id' in step && <span> {step.id}</span>}
                  {checkpoint.transactions.find((entry) => entry.step === index) && (
                    <p dir="ltr" className="break-all">
                      {checkpoint.transactions.find((entry) => entry.step === index)!.txHash}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {checkpoint.sweepPending ? (
              busy ? (
                <p role="status">{words.loading}</p>
              ) : (
                <>
                  <p role="alert">{words.reconcile}</p>
                  {runtime.verifyWithdrawal && (
                    <>
                      <TextField
                        label={words.txHash}
                        name="reconcileHash"
                        value={txHash}
                        onChange={(event) => setTxHash(event.target.value)}
                      />
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            const step = checkpoint.steps[checkpoint.next];
                            if (
                              step.kind !== 'sweep' ||
                              !agent.wallet ||
                              !/^0x[0-9a-f]{64}$/i.test(txHash)
                            )
                              throw new Error('Invalid withdrawal');
                            if (
                              !(await runtime.verifyWithdrawal!({
                                from: agent.wallet.address,
                                to: runtime.ownerAddress,
                                token: step.token,
                                amount: step.amount,
                                txHash,
                              }))
                            )
                              throw new Error('Withdrawal not verified');
                            const plan = agentPlans.resumeRevoke(checkpoint);
                            plan.resolveSweep({
                              status: 'submitted',
                              txHash: txHash as `0x${string}`,
                            });
                            save(plan.checkpoint);
                          })
                        }
                      >
                        {words.reconcileAction}
                      </Button>
                    </>
                  )}
                </>
              )
            ) : checkpoint.next === checkpoint.steps.length ? (
              <p role="status">{words.complete}</p>
            ) : (
              <Button disabled={busy} onClick={() => void runRevoke()}>
                {checkpoint.next ? words.resumeRevoke : words.startRevoke}
              </Button>
            )}
          </>
        )}
      </section>
      <section aria-label={words.activity}>
        <h2>{words.activity}</h2>
        {activity.length === 0 && <p>{words.noActivity}</p>}
        <ul className="flex flex-col gap-3">
          {activity.map((event, index) => (
            <li key={`${event.txHash}:${index}`} className="break-all">
              <p>
                {event.kind === 'transaction' ||
                event.kind === 'message' ||
                event.kind === 'typed_data'
                  ? words[event.kind]
                  : words.unknownActivity}{' '}
                · {event.valueWei}
              </p>
              <time>{new Date(event.createdAt).toLocaleString(locale)}</time>
              <p dir="ltr">{event.to}</p>
              <p dir="ltr">{event.txHash}</p>
            </li>
          ))}
        </ul>
      </section>
      <Dialog
        open={transfer !== null}
        onClose={dismiss}
        title={words.confirm}
        labels={{ close: words.cancel }}
        footer={
          <div className="flex gap-3">
            <Button variant="secondary" onClick={dismiss}>
              {words.cancel}
            </Button>
            <Button onClick={() => void send()}>{words.confirm}</Button>
          </div>
        }
      >
        {transfer && (
          <div className="flex flex-col gap-3">
            <p>{words.transferNotice}</p>
            <p>{words[transfer.kind]}</p>
            <dl className="break-all">
              <dt>{words.amount}</dt>
              <dd dir="ltr">{transfer.amount}</dd>
              <dt>{words.tokenSubject}</dt>
              <dd dir="ltr">{transfer.token ?? 'PAX'}</dd>
              {transfer.feeWei !== undefined && (
                <>
                  <dt>{feeReserveMessages[locale]}</dt>
                  <dd dir="ltr">{transfer.feeWei}</dd>
                </>
              )}
              <dt>{words.source}</dt>
              <dd dir="ltr">{transfer.from}</dd>
              <dt>{words.destination}</dt>
              <dd dir="ltr">{transfer.to}</dd>
            </dl>
          </div>
        )}
      </Dialog>
    </div>
  );
}
