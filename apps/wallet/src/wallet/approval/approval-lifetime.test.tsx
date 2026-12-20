// @vitest-environment jsdom
import { act, StrictMode, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ConfirmRequest, WalletTransaction } from '@sidioralabs/paxeer-wallet';
import { ApprovalHost, useReviewedRequest } from './ApprovalHost';
import { APPROVAL_REGISTRATION_MS, ApprovalRegistrationError, createApprovalHost } from './host';
import type { ReviewedRequest } from './request';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const START = 100000;
type Host = ReturnType<typeof createApprovalHost>;
type Recipient = NonNullable<WalletTransaction['to']>;
let root: Root;
let container: HTMLDivElement;
let confirm: Host['confirm'];
let run: number;
let releases: Array<() => void>;

function review(to: Recipient = TO): ReviewedRequest {
  return {
    kind: 'transaction',
    account: ACCOUNT,
    transaction: { to, value: 1n, data: '0x', chainId: 125 },
  };
}

function request(to = TO): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [{ from: ACCOUNT, to, value: '0x1', data: '0x', chainId: '0x7d' }],
  };
}

async function expectHostPrompt(host: Host, to = TO) {
  const transaction = request(to);
  const pending = host.confirm(transaction);
  expect(host.current()?.request).toBe(transaction);
  host.answer(host.current()!.id, false);
  await expect(pending).resolves.toBe(false);
}

async function expectHostApproval(host: Host) {
  const pending = host.confirm(request());
  expect(host.current()).toBeNull();
  await expect(pending).resolves.toBe(true);
}

function Review({ to }: { to: Recipient }) {
  const register = useReviewedRequest();
  const firstRegister = useRef(register);
  const [presses, setPresses] = useState(0);
  expect(register).toBe(firstRegister.current);
  return (
    <button
      data-review={to}
      onClick={() => {
        releases.push(register(review(to), { until: Date.now() + 30000 }));
        setPresses(presses + 1);
      }}
    >
      Review {presses}
    </button>
  );
}

function FlowReview() {
  const register = useReviewedRequest();
  return (
    <button
      data-review={TO}
      onClick={() => {
        register(review(), { until: Date.now() + 30000 });
        setTimeout(() => {
          register(review(OTHER), { until: Date.now() + 30000 });
        }, 90000);
      }}
    >
      Confirm flow
    </button>
  );
}

async function renderReviews(recipients: Recipient[], flow = false) {
  await act(async () => {
    root.render(
      <StrictMode>
        <ApprovalHost key={run}>
          {(handler) => {
            confirm = handler;
            return flow ? <FlowReview /> : recipients.map((to) => <Review key={to} to={to} />);
          }}
        </ApprovalHost>
      </StrictMode>
    );
  });
}

async function pressReview(to = TO) {
  const button = container.querySelector<HTMLButtonElement>(`[data-review="${to}"]`);
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}

async function expectComponentRequest(to: string, approved: boolean) {
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = confirm(request(to));
  });
  if (approved) {
    expect(document.querySelector('dialog')).toBeNull();
    await expect(pending).resolves.toBe(true);
    return;
  }
  const prompt = document.querySelector('dialog');
  expect(prompt?.querySelector('h2')?.textContent).toBe('Approve request');
  expect(prompt?.textContent).toContain(to);
  const reject = Array.from(prompt!.querySelectorAll('button')).find(
    (button) => button.textContent === 'Reject'
  );
  expect(reject).toBeDefined();
  await act(async () => reject!.click());
  await expect(pending).resolves.toBe(false);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.setSystemTime(START);
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  run = 0;
  releases = [];
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function registration_ends_at_the_end_that_the_flow_gives() {
  for (const elapsed of [29999, 30000, 40000]) {
    let time = START;
    const host = createApprovalHost(() => time);
    host.register(review(), { until: START + 30000 });
    time += elapsed;
    if (elapsed < 30000) await expectHostApproval(host);
    else await expectHostPrompt(host);
    host.close();
  }
}
test(
  registration_ends_at_the_end_that_the_flow_gives.name,
  registration_ends_at_the_end_that_the_flow_gives
);

async function end_beyond_the_bound_is_cut_to_the_bound() {
  for (const elapsed of [59999, 60000]) {
    let time = START;
    const host = createApprovalHost(() => time);
    host.register(review(), { until: START + 300000 });
    time += elapsed;
    if (elapsed < 60000) await expectHostApproval(host);
    else await expectHostPrompt(host);
    host.close();
  }
}
test(end_beyond_the_bound_is_cut_to_the_bound.name, end_beyond_the_bound_is_cut_to_the_bound);

async function registration_without_a_given_end_lives_60_seconds() {
  expect(APPROVAL_REGISTRATION_MS).toBe(60000);
  for (const elapsed of [59999, 60000]) {
    let time = START;
    const host = createApprovalHost(() => time);
    host.register(review());
    time += elapsed;
    if (elapsed < 60000) await expectHostApproval(host);
    else await expectHostPrompt(host);
    host.close();
  }
}
test(
  registration_without_a_given_end_lives_60_seconds.name,
  registration_without_a_given_end_lives_60_seconds
);

async function registration_is_used_once_also_before_its_end() {
  let time = START;
  const host = createApprovalHost(() => time);
  host.register(review(), { until: START + 30000 });
  await expectHostApproval(host);
  time += 1000;
  await expectHostPrompt(host);
  host.close();
}
test(
  registration_is_used_once_also_before_its_end.name,
  registration_is_used_once_also_before_its_end
);

async function release_ends_a_registration_before_its_end() {
  const host = createApprovalHost(() => START);
  const release = host.register(review(), { until: START + 30000 });
  release();
  await expectHostPrompt(host);
  expect(() => release()).not.toThrow();
  host.close();
}
test(release_ends_a_registration_before_its_end.name, release_ends_a_registration_before_its_end);

async function registrations_of_a_component_end_when_the_component_unmounts() {
  await renderReviews([TO]);
  await pressReview();
  await pressReview();
  await renderReviews([]);
  await expectComponentRequest(TO, false);
  await expectComponentRequest(TO, false);
  for (const release of releases) expect(() => release()).not.toThrow();

  run += 1;
  await renderReviews([TO]);
  await pressReview();
  await expectComponentRequest(TO, true);

  await pressReview();
  await act(async () => vi.advanceTimersByTime(30000));
  await expectComponentRequest(TO, false);

  await pressReview();
  const release = releases[releases.length - 1];
  release();
  expect(() => release()).not.toThrow();
  await expectComponentRequest(TO, false);
}
test(
  registrations_of_a_component_end_when_the_component_unmounts.name,
  registrations_of_a_component_end_when_the_component_unmounts
);

async function registrations_of_another_component_outlive_the_unmount() {
  await renderReviews([TO, OTHER]);
  await pressReview(TO);
  await pressReview(OTHER);
  await renderReviews([OTHER]);
  await expectComponentRequest(TO, false);
  await expectComponentRequest(OTHER, true);
}
test(
  registrations_of_another_component_outlive_the_unmount.name,
  registrations_of_another_component_outlive_the_unmount
);

async function second_transaction_of_a_flow_is_registered_when_it_is_due() {
  for (const unmount of [false, true]) {
    run += 1;
    await renderReviews([], true);
    await pressReview();
    await expectComponentRequest(TO, true);
    if (unmount) await renderReviews([]);
    await act(async () => vi.advanceTimersByTime(90000));
    await expectComponentRequest(OTHER, !unmount);
  }
}
test(
  second_transaction_of_a_flow_is_registered_when_it_is_due.name,
  second_transaction_of_a_flow_is_registered_when_it_is_due
);

async function lock_ends_every_registration_whatever_its_end() {
  const host = createApprovalHost(() => START);
  host.register(review());
  host.register(review(OTHER), { until: START + 30000 });
  host.cancelAll();
  await expectHostPrompt(host);
  await expectHostPrompt(host, OTHER);
  host.register(review(), { until: START + 30000 });
  host.close();
  await expect(host.confirm(request())).resolves.toBe(false);
  expect(host.current()).toBeNull();
}
test(
  lock_ends_every_registration_whatever_its_end.name,
  lock_ends_every_registration_whatever_its_end
);

async function end_that_is_not_a_number_is_refused_and_a_past_end_registers_nothing() {
  const host = createApprovalHost(() => START);
  for (const until of [NaN, Infinity, -Infinity, '130000', null, undefined, {}, true]) {
    const register = () => {
      // @ts-expect-error Invalid end types are rejected at the registration boundary.
      host.register(review(), { until });
    };
    expect(register).toThrow(ApprovalRegistrationError);
    expect(register).toThrowError(
      expect.objectContaining({
        name: 'ApprovalRegistrationError',
        code: 'registration_end_invalid',
      })
    );
    await expectHostPrompt(host);
  }
  for (const until of [START, START - 1]) {
    let release!: () => void;
    expect(() => {
      release = host.register(review(), { until });
    }).not.toThrow();
    expect(release).toBeTypeOf('function');
    expect(() => release()).not.toThrow();
    expect(() => release()).not.toThrow();
    await expectHostPrompt(host);
  }
  host.close();
}
test(
  end_that_is_not_a_number_is_refused_and_a_past_end_registers_nothing.name,
  end_that_is_not_a_number_is_refused_and_a_past_end_registers_nothing
);
