// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, test } from 'vitest';
import type { PlanIntentRequest, SubmitPlanRequest } from '@sidioralabs/paxeer-wallet';
import { AccountProvider } from './AccountProvider';
import { KernelPlan, legBindings } from './KernelPlan';
import {
  OWNER,
  OWNER_ACCOUNT,
  OWNER_DID,
  expectedPendingNonce,
  golden,
  startAccountEndpoint,
  type AccountEndpoint,
  type Scenario,
} from './test/endpoint';
import { mount, type Mounted } from './test/render';

const planRequest = golden('intent.plan.request').body as PlanIntentRequest;
const submitRequest = golden('intent.submit.request');
const IDEMPOTENCY_KEY = submitRequest.headers?.['Idempotency-Key'] ?? '';
const MINUTES = 15;
const DEADLINE_MS = Date.parse(planRequest.constraints.deadline);
const NOW_MS = DEADLINE_MS - MINUTES * 60 * 1000;
const TOKEN = 'account-session-token';

let endpoint: AccountEndpoint;
let view: Mounted | null = null;

beforeAll(async () => {
  endpoint = await startAccountEndpoint();
  endpoint.now = Math.floor(NOW_MS / 1000);
});

afterAll(async () => {
  await endpoint.close();
});

beforeEach(() => {
  endpoint.seen.length = 0;
  endpoint.unmatched.length = 0;
  endpoint.refusals.length = 0;
});

afterEach(async () => {
  await view?.unmount();
  view = null;
});

async function render(scenario: Scenario): Promise<Mounted> {
  view = await mount(
    <AccountProvider config={endpoint.config(scenario)} authorization={() => TOKEN}>
      <KernelPlan
        account={OWNER}
        address={OWNER}
        now={() => NOW_MS}
        idempotencyKey={() => IDEMPOTENCY_KEY}
      />
    </AccountProvider>
  );
  return view;
}

async function fill(mounted: Mounted, amount = planRequest.money.amount): Promise<void> {
  await mounted.type('input[name="destination"]', planRequest.destination.account ?? '');
  await mounted.type('input[name="asset"]', planRequest.asset_id);
  await mounted.type('input[name="amount"]', amount);
  await mounted.type('input[name="currency"]', planRequest.money.currency);
  await mounted.type('input[name="max-fee"]', planRequest.constraints.max_fee.amount);
  await mounted.type('input[name="minutes"]', String(MINUTES));
}

function button(mounted: Mounted, name: string): HTMLButtonElement {
  const found = mounted.query<HTMLButtonElement>(`button[name="${name}"]`);
  if (!found) throw new Error(`no ${name} button`);
  return found;
}

describe('KernelPlan', () => {
  async function kernel_plan_presents_and_submits_the_merged_chain_plan() {
    const mounted = await render('chain');
    await mounted.until(() => mounted.query('[data-kernel="available"]') !== null, 'kernel state');
    expect(button(mounted, 'plan').disabled).toBe(true);
    await fill(mounted);
    expect(button(mounted, 'plan').disabled).toBe(false);
    await mounted.click('button[name="plan"]');
    await mounted.until(() => mounted.query('[data-plan]') !== null, 'plan');

    const planBody = endpoint.seen.find(
      (entry) => entry.scope === 'human' && entry.path === '/v1/intents/plan'
    );
    expect(planBody?.body).toEqual(planRequest);
    expect(planBody?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(mounted.query('[data-plan]')?.getAttribute('data-plan')).toBe('4b'.repeat(32));
    expect(mounted.all('[data-leg]')).toHaveLength(1);
    expect(mounted.query('[data-domain]')).toBeNull();
    expect(mounted.text('[data-leg="0"]')).toContain('send on Paxeer');
    expect(mounted.text('[data-leg="0"]')).toContain(
      `agent:${OWNER_DID}:main to ${planRequest.destination.account}`
    );
    expect(mounted.text('[data-leg="0"]')).not.toMatch(/custody|on LayerX/);
    expect(mounted.text('[data-fee="0"]')).toBe('Fee 8 LXP');
    expect(mounted.text('[data-signer="0"]')).toBe('Signer account-owner');
    expect(mounted.text('[data-total-fee]')).toBe('Total fee 8 LXP');

    await mounted.until(() => !button(mounted, 'submit').disabled, 'submit enabled');
    await mounted.click('button[name="submit"]');
    await mounted.until(
      () =>
        mounted.query('[data-journey]') !== null || mounted.query('[data-plan-refused]') !== null,
      'journey'
    );
    expect(endpoint.refusals).toEqual([]);
    expect(mounted.query('[data-plan-refused]')).toBeNull();

    const submit = endpoint.seen.find(
      (entry) => entry.scope === 'human' && entry.path === '/v1/intents/submit'
    );
    expect(submit?.idempotencyKey).toBe(IDEMPOTENCY_KEY);
    const body = submit?.body as SubmitPlanRequest;
    expect(body.plan_digest).toBe('4b'.repeat(32));
    expect(body.signed_digest).toBe(body.plan_digest);
    expect(body.bindings.map((binding) => binding.account_sequence)).toEqual([
      expectedPendingNonce(),
    ]);
    expect(body.bindings.every((binding) => binding.actor === OWNER)).toBe(true);
    expect(
      body.bindings.every((binding) => binding.not_after === Math.floor(DEADLINE_MS / 1000))
    ).toBe(true);
    expect(endpoint.methods('chain')).not.toContain('lx_getSequence');
    const nonceReads = endpoint.seen.filter(
      (entry) => entry.scope === 'chain' && entry.methods.includes('eth_getTransactionCount')
    );
    expect(nonceReads).toHaveLength(1);
    expect(nonceReads[0].body).toMatchObject({
      method: 'eth_getTransactionCount',
      params: [OWNER, 'pending'],
    });

    const journey = mounted.query('[data-journey]');
    expect(journey?.getAttribute('data-journey')).toBe('jrn_01j2gx3fam9kq4vte8n5w6y7z8');
    expect(journey?.getAttribute('data-state')).toBe('processing');
    expect(
      mounted
        .all('[data-rung]')
        .map((rung) => [rung.getAttribute('data-rung'), rung.getAttribute('data-reached')])
    ).toEqual([
      ['submitted', 'true'],
      ['receipted', 'true'],
      ['committed', 'false'],
    ]);
    expect(mounted.all('[data-stage]').map((stage) => stage.getAttribute('data-state'))).toEqual([
      'processing',
    ]);
    expect(endpoint.unmatched).toEqual([]);
  }

  it(
    kernel_plan_presents_and_submits_the_merged_chain_plan.name,
    kernel_plan_presents_and_submits_the_merged_chain_plan
  );

  it('shows the service refusal when the plan does not match', async () => {
    const mounted = await render('chain');
    await mounted.until(() => mounted.query('[data-kernel="available"]') !== null, 'kernel state');
    await fill(mounted, '400000');
    await mounted.click('button[name="plan"]');
    await mounted.until(() => mounted.query('[data-plan-refused]') !== null, 'refusal');
    expect(mounted.query('[data-plan]')).toBeNull();
    expect(mounted.query('button[name="submit"]')).toBeNull();
  });

  it.each([
    ['kernel-unreachable', 'The chain node is catching up or unreachable.'],
    ['no-finalised-checkpoint', 'The chain node is catching up or unreachable.'],
    ['kernel-not-configured', 'The chain node is catching up or unreachable.'],
    ['consensus-unavailable', 'The chain node is catching up or unreachable.'],
    ['consensus-catching-up', 'The chain node is catching up or unreachable.'],
  ] as const)(
    'disables planning with the reason when the kernel is %s',
    async (scenario, reason) => {
      const mounted = await render(scenario);
      await mounted.until(
        () => mounted.query('[data-kernel="unavailable"]') !== null,
        'kernel notice'
      );
      await fill(mounted);
      expect(mounted.text('[data-kernel="unavailable"]')).toBe(reason);
      expect(button(mounted, 'plan').disabled).toBe(true);
      await mounted.click('button[name="plan"]');
      expect(endpoint.seen.filter((entry) => entry.scope === 'human')).toEqual([]);
    }
  );
});

describe('legBindings', () => {
  const plan = (
    golden('intent.plan.response').body as { result: Parameters<typeof legBindings>[0] }
  ).result;
  const document = {
    evm_address: OWNER,
    pax_address: null,
    layerx_did: OWNER_DID,
    layerx_account: OWNER_ACCOUNT,
    bound: true,
  } as Parameters<typeof legBindings>[1];
  const window = { notBefore: 10, notAfter: 20 };

  async function kernel_plan_binds_legs_with_the_pending_nonce_of_the_wallet_address() {
    const mounted = await render('chain');
    await mounted.until(() => mounted.query('[data-kernel="available"]') !== null, 'kernel state');
    await fill(mounted);
    await mounted.click('button[name="plan"]');
    await mounted.until(() => mounted.query('[data-plan]') !== null, 'plan');
    await mounted.until(() => !button(mounted, 'submit').disabled, 'submit enabled');
    await mounted.click('button[name="submit"]');
    await mounted.until(
      () =>
        endpoint.seen.some(
          (entry) => entry.scope === 'human' && entry.path === '/v1/intents/submit'
        ),
      'submitted bindings'
    );

    const nonceReads = endpoint.seen.filter(
      (entry) => entry.scope === 'chain' && entry.methods.includes('eth_getTransactionCount')
    );
    expect(nonceReads).toHaveLength(1);
    expect(nonceReads[0].body).toMatchObject({
      method: 'eth_getTransactionCount',
      params: [OWNER, 'pending'],
    });
    expect(endpoint.methods('chain')).not.toContain('lx_getSequence');
    const submit = endpoint.seen.find(
      (entry) => entry.scope === 'human' && entry.path === '/v1/intents/submit'
    );
    const body = submit?.body as SubmitPlanRequest;
    expect(body.plan_digest).toBe(plan.plan_digest);
    expect(body.signed_digest).toBe(plan.plan_digest);
    expect(body.bindings).toHaveLength(plan.legs.length);
    expect(
      body.bindings.map((binding) => ({
        leg_index: binding.leg_index,
        actor: binding.actor,
        account_sequence: binding.account_sequence,
      }))
    ).toEqual([{ leg_index: 0, actor: OWNER, account_sequence: 4 }]);
    expect(endpoint.unmatched).toEqual([]);
  }

  test(
    kernel_plan_binds_legs_with_the_pending_nonce_of_the_wallet_address.name,
    kernel_plan_binds_legs_with_the_pending_nonce_of_the_wallet_address
  );

  it('consumes one pending nonce for every chain transaction independent of the retained domain label', () => {
    const transactions = {
      ...plan,
      legs: [
        { ...plan.legs[0], index: 0, domain: 'paxeer' as const },
        { ...plan.legs[0], index: 1, domain: 'layerx' as const },
      ],
      signing_requirements: [
        { ...plan.signing_requirements[0], leg_index: 0 },
        { ...plan.signing_requirements[0], leg_index: 1 },
      ],
    };
    expect(
      legBindings(transactions, document, 8, window, { amount: '250', currency: 'LXP' }).map(
        (binding) => binding.account_sequence
      )
    ).toEqual([8, 9]);
    const reversed = {
      ...transactions,
      legs: transactions.legs.map((leg) => ({
        ...leg,
        domain: leg.domain === 'paxeer' ? ('layerx' as const) : ('paxeer' as const),
      })),
    };
    expect(
      legBindings(reversed, document, 8, window, { amount: '250', currency: 'LXP' }).map(
        (binding) => binding.account_sequence
      )
    ).toEqual([8, 9]);
    expect(() =>
      legBindings(transactions, document, Number.MAX_SAFE_INTEGER, window, {
        amount: '250',
        currency: 'LXP',
      })
    ).toThrow(/sequence/);
  });

  it('refuses an unbound account and a leg fee above the maximum fee', () => {
    expect(() =>
      legBindings(plan, { ...document, bound: false }, 8, window, {
        amount: '250',
        currency: 'LXP',
      })
    ).toThrow(/not bound/);
    expect(() => legBindings(plan, document, 8, window, { amount: '7', currency: 'LXP' })).toThrow(
      /leg 0 exceeds the maximum fee/
    );
    expect(() =>
      legBindings(plan, document, 8, window, { amount: '250', currency: 'SID' })
    ).toThrow(/leg 0 exceeds the maximum fee/);
  });
});
