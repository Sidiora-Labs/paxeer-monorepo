'use client';

import { useRef, useState } from 'react';
import type { OwnedAgent, AgentMode, AgentRuleInput } from '@sidioralabs/paxeer-wallet';
import { agentPlans, type AgentPolicyEdit } from '@sidioralabs/paxeer-wallet-core/agents';
import { Button, SelectField, TextField } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { getAgentWalletsMessages } from '@/lib/locale/agent-wallets-messages';
import type { AgentWalletRuntime } from './AgentWalletsWidget';

export function PolicyEditor({
  runtime,
  agent,
  disabled = false,
  onChanged,
}: {
  runtime: AgentWalletRuntime;
  agent: OwnedAgent;
  disabled?: boolean;
  onChanged(): Promise<void>;
}) {
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const [policy, setPolicy] = useState(agent.policy);
  const [budget, setBudget] = useState({ cap: '', seconds: '3600', token: '', target: '' });
  const [rule, setRule] = useState<AgentRuleInput>({
    effect: 'allow',
    subject: 'address',
    value: '',
    max_value_wei: '',
    note: '',
  });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'invalid' | 'failed' | 'saved' | null>(null);
  const running = useRef(false);
  async function apply(edit: AgentPolicyEdit) {
    if (running.current || disabled || !runtime.isCurrent()) return;
    let plan;
    try {
      plan = agentPlans.policy(agent.did, [edit]);
    } catch {
      setStatus('invalid');
      return;
    }
    running.current = true;
    setBusy(true);
    setStatus(null);
    try {
      await plan.run(runtime.owner);
      setStatus('saved');
      await onChanged();
    } catch {
      setStatus('failed');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="flex flex-col gap-4" aria-label={words.policy}>
      <h2 className="text-lg font-semibold">{words.policy}</h2>
      {status && <p role={status === 'saved' ? 'status' : 'alert'}>{words[status]}</p>}
      <fieldset disabled={disabled || busy} className="flex min-w-0 flex-col gap-4">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void apply({ kind: 'policy', patch: policy });
          }}
        >
          <SelectField
            label={words.mode}
            name="mode"
            value={policy.mode}
            onChange={(event) => setPolicy({ ...policy, mode: event.target.value as AgentMode })}
            options={(['read_only', 'trade_only', 'full'] as const).map((value) => ({
              value,
              label: words[value],
            }))}
          />
          {(
            [
              ['max_tx_value_wei', 'txCap'],
              ['max_daily_value_wei', 'dailyCap'],
              ['max_approve_wei', 'approveCap'],
            ] as const
          ).map(([field, label]) => (
            <TextField
              key={field}
              label={words[label]}
              name={field}
              inputMode="numeric"
              value={policy[field]}
              onChange={(event) => setPolicy({ ...policy, [field]: event.target.value })}
              required
            />
          ))}
          <TextField
            label={words.rate}
            name="rate"
            type="number"
            min="1"
            max="10000"
            value={policy.rate_limit_per_min}
            onChange={(event) =>
              setPolicy({ ...policy, rate_limit_per_min: Number(event.target.value) })
            }
            required
          />
          <TextField
            label={words.reset}
            name="reset"
            type="number"
            min="0"
            max="23"
            value={policy.daily_reset_utc_hour}
            onChange={(event) =>
              setPolicy({ ...policy, daily_reset_utc_hour: Number(event.target.value) })
            }
            required
          />
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={policy.allow_native_transfer}
              onChange={(event) =>
                setPolicy({ ...policy, allow_native_transfer: event.target.checked })
              }
            />
            {words.native}
          </label>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={policy.withdrawal_allowlist_only}
              onChange={(event) =>
                setPolicy({ ...policy, withdrawal_allowlist_only: event.target.checked })
              }
            />
            {words.allowlist}
          </label>
          <Button type="submit">{words.save}</Button>
        </form>
        <h3>{words.budgets}</h3>
        <ul className="flex flex-col gap-3">
          {agent.budgets.map((item) => (
            <li key={item.id} className="break-all rounded-xl bg-pax-raised-surface p-3">
              <p dir="ltr">
                {item.token ?? 'PAX'} {item.target_contract}
              </p>
              <p>
                {words.cap}: {item.cap_wei} · {words.spent}: {item.spent_wei} · {words.remaining}:{' '}
                {item.remaining_wei}
              </p>
              <time>{item.expires_at}</time>
              <Button
                variant="text"
                aria-label={`${words.removeBudget} ${item.id}`}
                onClick={() => void apply({ kind: 'removeBudget', budgetId: item.id })}
              >
                {words.remove}
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void apply({
              kind: 'addBudget',
              budget: {
                cap_wei: budget.cap,
                expires_in_seconds: Number(budget.seconds),
                token: (budget.token || null) as `0x${string}` | null,
                target_contract: (budget.target || null) as `0x${string}` | null,
              },
            });
          }}
        >
          <TextField
            label={words.cap}
            name="budgetCap"
            value={budget.cap}
            onChange={(event) => setBudget({ ...budget, cap: event.target.value })}
            required
          />
          <TextField
            label={words.expires}
            name="budgetSeconds"
            type="number"
            min="60"
            value={budget.seconds}
            onChange={(event) => setBudget({ ...budget, seconds: event.target.value })}
            required
          />
          <TextField
            label={words.token}
            name="budgetToken"
            value={budget.token}
            onChange={(event) => setBudget({ ...budget, token: event.target.value })}
          />
          <TextField
            label={words.target}
            name="budgetTarget"
            value={budget.target}
            onChange={(event) => setBudget({ ...budget, target: event.target.value })}
          />
          <Button type="submit">{words.addBudget}</Button>
        </form>
        <h3>{words.rules}</h3>
        <ul className="flex flex-col gap-3">
          {agent.rules.map((item) => (
            <li key={item.id} className="break-all rounded-xl bg-pax-raised-surface p-3">
              <p>
                {words[item.effect]} ·{' '}
                {words[item.subject === 'token' ? 'tokenSubject' : item.subject]} ·{' '}
                <span dir="ltr">{item.value}</span>
              </p>
              {item.max_value_wei !== null && (
                <p>
                  {words.cap}: {item.max_value_wei}
                </p>
              )}
              <p>{item.note}</p>
              <Button
                variant="text"
                aria-label={`${words.removeRule} ${item.id}`}
                onClick={() => void apply({ kind: 'removeRule', ruleId: item.id })}
              >
                {words.remove}
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void apply({
              kind: 'addRule',
              rule: { ...rule, max_value_wei: rule.max_value_wei || null, note: rule.note || null },
            });
          }}
        >
          <SelectField
            label={words.effect}
            name="ruleEffect"
            value={rule.effect}
            onChange={(event) =>
              setRule({ ...rule, effect: event.target.value as AgentRuleInput['effect'] })
            }
            options={(['allow', 'deny'] as const).map((value) => ({ value, label: words[value] }))}
          />
          <SelectField
            label={words.rules}
            name="ruleSubject"
            value={rule.subject}
            onChange={(event) =>
              setRule({ ...rule, subject: event.target.value as AgentRuleInput['subject'] })
            }
            options={(['contract', 'selector', 'token', 'address', 'withdrawal'] as const).map(
              (value) => ({ value, label: words[value === 'token' ? 'tokenSubject' : value] })
            )}
          />
          <TextField
            label={words.value}
            name="ruleValue"
            value={rule.value}
            onChange={(event) => setRule({ ...rule, value: event.target.value })}
            required
          />
          <TextField
            label={words.cap}
            name="ruleCap"
            value={rule.max_value_wei ?? ''}
            onChange={(event) => setRule({ ...rule, max_value_wei: event.target.value })}
          />
          <TextField
            label={words.note}
            name="ruleNote"
            value={rule.note ?? ''}
            onChange={(event) => setRule({ ...rule, note: event.target.value })}
          />
          <Button type="submit">{words.addRule}</Button>
        </form>
      </fieldset>
    </section>
  );
}
