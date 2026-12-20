import { expect, test } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { APPROVAL_REGISTRATION_MS, confirmEmbeddedRequest, createApprovalHost } from './host';
import { approvalFacts, reviewedFacts, registrationCovers, type ReviewedRequest } from './request';

const ACCOUNT = '0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa';
const TO = '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB';
const OTHER = '0x1111111111111111111111111111111111111111';
const review: ReviewedRequest = {
  kind: 'transaction',
  account: ACCOUNT,
  transaction: { to: TO, value: ethers.parseEther('1.5'), chainId: 125 },
};
function request(changes: Record<string, unknown> = {}): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [
      {
        from: ACCOUNT,
        to: TO,
        value: ethers.toQuantity(ethers.parseEther('1.5')),
        chainId: '0x7d',
        ...changes,
      },
    ],
  };
}
function message(text: string): ConfirmRequest {
  return { method: 'personal_sign', params: [ethers.hexlify(ethers.toUtf8Bytes(text)), ACCOUNT] };
}

async function registered_request_is_approved_once_without_a_prompt() {
  const host = createApprovalHost(() => 0);
  host.register(review);
  const specified = request({ value: '0x1' });
  const pending = host.confirm(specified);
  expect(host.current()?.request).toBe(specified);
  host.answer(host.current()!.id, false);
  await expect(pending).resolves.toBe(false);
  await expect(host.confirm(request())).resolves.toBe(true);
  expect(host.current()).toBeNull();
  host.close();
}
test(
  registered_request_is_approved_once_without_a_prompt.name,
  registered_request_is_approved_once_without_a_prompt
);

async function identical_request_without_a_new_registration_raises_the_prompt() {
  const host = createApprovalHost(() => 0);
  host.register(review);
  await expect(host.confirm(request())).resolves.toBe(true);
  const again = request();
  const rejected = host.confirm(again);
  expect(host.current()?.request).toBe(again);
  host.answer(host.current()?.id ?? -1, false);
  await expect(rejected).resolves.toBe(false);
  const approved = host.confirm(request());
  expect(host.current()).not.toBeNull();
  host.answer(host.current()?.id ?? -1, true);
  await expect(approved).resolves.toBe(true);
  expect(host.current()).toBeNull();
}
test(
  identical_request_without_a_new_registration_raises_the_prompt.name,
  identical_request_without_a_new_registration_raises_the_prompt
);

async function request_that_differs_in_one_fact_raises_the_prompt() {
  for (const changes of [
    { to: OTHER },
    { value: '0x1' },
    { data: '0x12345678' },
    { chainId: '0x7e' },
    { from: OTHER },
  ]) {
    const host = createApprovalHost(() => 0);
    host.register(review);
    const different = request(changes);
    const pending = host.confirm(different);
    expect(host.current()?.request).toBe(different);
    host.answer(host.current()?.id ?? -1, false);
    await expect(pending).resolves.toBe(false);
    await expect(host.confirm(request())).resolves.toBe(true);
    host.close();
  }
  const host = createApprovalHost(() => 0);
  host.register({ kind: 'message', account: ACCOUNT, message: 'Shown text' });
  const pending = host.confirm(message('Different text'));
  expect(host.current()?.facts.kind).toBe('message');
  host.answer(host.current()?.id ?? -1, false);
  await expect(pending).resolves.toBe(false);
  await expect(host.confirm(message('Shown text'))).resolves.toBe(true);
  host.register(review);
  await expect(
    host.confirm(request({ from: ACCOUNT.toLowerCase(), to: TO.toLowerCase(), data: '0x' }))
  ).resolves.toBe(true);
  host.register({
    kind: 'transaction',
    account: ACCOUNT,
    transaction: { to: TO, data: '0xaabb', chainId: 125 },
  });
  await expect(host.confirm(request({ value: '0x0', data: '0xAABB' }))).resolves.toBe(true);
  host.register({ kind: 'message', account: ACCOUNT, message: 'Hello' });
  await expect(
    host.confirm({ method: 'personal_sign', params: ['0x48656C6C6F', ACCOUNT.toLowerCase()] })
  ).resolves.toBe(true);
}
test(
  request_that_differs_in_one_fact_raises_the_prompt.name,
  request_that_differs_in_one_fact_raises_the_prompt
);

async function registration_ends_at_its_release_and_after_its_time() {
  let time = 0;
  const host = createApprovalHost(() => time);
  const release = host.register(review);
  release();
  release();
  const released = host.confirm(request());
  expect(host.current()).not.toBeNull();
  host.answer(host.current()?.id ?? -1, false);
  await expect(released).resolves.toBe(false);
  host.register(review);
  time = APPROVAL_REGISTRATION_MS;
  const expired = host.confirm(request());
  expect(host.current()).not.toBeNull();
  host.answer(host.current()?.id ?? -1, false);
  await expect(expired).resolves.toBe(false);
  host.register(review);
  time += APPROVAL_REGISTRATION_MS - 1;
  await expect(host.confirm(request())).resolves.toBe(true);
  expect(host.current()).toBeNull();
  const first = host.register(review);
  const second = host.register(review);
  await expect(host.confirm(request())).resolves.toBe(true);
  first();
  await expect(host.confirm(request())).resolves.toBe(true);
  second();
  host.close();
}
test(
  registration_ends_at_its_release_and_after_its_time.name,
  registration_ends_at_its_release_and_after_its_time
);

async function waiting_requests_are_shown_in_the_order_of_their_arrival() {
  const host = createApprovalHost(() => 0);
  const seen: Array<ConfirmRequest | null> = [];
  const unsubscribe = host.subscribe(() => seen.push(host.current()?.request ?? null));
  const requests = [request(), message('Second'), request({ to: OTHER })];
  const pending = requests.map((entry) => host.confirm(entry));
  expect(seen).toEqual([requests[0]]);
  expect(host.current()?.request).toBe(requests[0]);
  host.answer(host.current()?.id ?? -1, true);
  expect(host.current()?.request).toBe(requests[1]);
  host.answer(host.current()?.id ?? -1, false);
  expect(host.current()?.request).toBe(requests[2]);
  host.answer(host.current()?.id ?? -1, true);
  await expect(Promise.all(pending)).resolves.toEqual([true, false, true]);
  expect(seen).toEqual([...requests, null]);
  unsubscribe();
  host.answer(host.current()?.id ?? -1, true);
  expect(host.current()).toBeNull();
  const last = host.confirm(request());
  expect(seen).toHaveLength(4);
  host.close();
  await expect(last).resolves.toBe(false);
}
test(
  waiting_requests_are_shown_in_the_order_of_their_arrival.name,
  waiting_requests_are_shown_in_the_order_of_their_arrival
);

async function closed_approval_host_refuses_every_request() {
  const host = createApprovalHost(() => 0);
  const waiting = host.confirm(message('Waiting'));
  const another = host.confirm(message('Also waiting'));
  host.register(review);
  host.close();
  host.close();
  await expect(waiting).resolves.toBe(false);
  await expect(another).resolves.toBe(false);
  expect(host.current()).toBeNull();
  await expect(host.confirm(request())).resolves.toBe(false);
  host.register(review)();
  host.answer(host.current()?.id ?? -1, true);
  await expect(host.confirm(request())).resolves.toBe(false);
  expect(host.current()).toBeNull();
}
test(closed_approval_host_refuses_every_request.name, closed_approval_host_refuses_every_request);

async function typed_data_and_unreadable_requests_are_never_approved_unseen() {
  const host = createApprovalHost(() => 0);
  host.register(review);
  host.register({ kind: 'message', account: ACCOUNT, message: 'A note' });
  const typed: ConfirmRequest = {
    method: 'eth_signTypedData_v4',
    params: [
      ACCOUNT,
      JSON.stringify({
        primaryType: 'Note',
        domain: { name: 'Notes' },
        message: { text: 'A note' },
      }),
    ],
  };
  const pending = host.confirm(typed);
  expect(host.current()?.request).toBe(typed);
  const facts = approvalFacts(typed)!;
  expect(registrationCovers(facts, facts)).toBe(false);
  host.answer(host.current()?.id ?? -1, true);
  await expect(pending).resolves.toBe(true);
  const repeated = host.confirm(typed);
  expect(host.current()?.facts.kind).toBe('typed-data');
  host.answer(host.current()?.id ?? -1, false);
  await expect(repeated).resolves.toBe(false);
  for (const unreadable of [
    { method: 'unknown', params: [] },
    { method: 'eth_sendTransaction', params: ['transaction'] },
    request({ chainId: undefined }),
    request({ chainId: '125' }),
    request({ chainId: '0x20000000000000' }),
    request({ from: 'invalid' }),
    request({ to: 'invalid' }),
    request({ value: 1n }),
    request({ data: '0x1' }),
    { method: 'eth_signTypedData_v4', params: [ACCOUNT, '{'] },
    { method: 'personal_sign', params: ['text', ACCOUNT] },
  ]) {
    await expect(host.confirm(unreadable)).resolves.toBe(false);
    expect(host.current()).toBeNull();
  }
  expect(
    reviewedFacts({ kind: 'transaction', account: ACCOUNT, transaction: { to: TO } })
  ).toBeNull();
  host.register({ kind: 'transaction', account: ACCOUNT, transaction: { to: TO } });
  await expect(host.confirm(request())).resolves.toBe(true);
  host.close();
}
test(
  typed_data_and_unreadable_requests_are_never_approved_unseen.name,
  typed_data_and_unreadable_requests_are_never_approved_unseen
);

async function embedded_confirmation_requires_the_host_before_an_additional_policy() {
  const host = createApprovalHost();
  const delegated: ConfirmRequest[] = [];
  const policy = (entry: ConfirmRequest) => {
    delegated.push(entry);
    return false;
  };
  for (const method of ['eth_sendTransaction', 'paxeer_sendTransactionReceipted']) {
    const entry = { ...request(), method };
    const refused = confirmEmbeddedRequest(entry, host.confirm, policy);
    expect(host.current()?.facts).toEqual(approvalFacts(request()));
    expect(delegated).toEqual([]);
    host.answer(host.current()!.id, false);
    await expect(refused).resolves.toBe(false);
    expect(delegated).toEqual([]);
    const approved = confirmEmbeddedRequest(entry, host.confirm, policy);
    host.answer(host.current()!.id, true);
    await expect(approved).resolves.toBe(false);
    expect(delegated.splice(0)).toEqual([entry]);
  }
  const signing = message('Embedded message');
  await expect(confirmEmbeddedRequest(signing, host.confirm, policy)).resolves.toBe(false);
  expect(delegated).toEqual([signing]);
  expect(host.current()).toBeNull();
  host.close();
  await expect(confirmEmbeddedRequest(request(), host.confirm)).resolves.toBe(false);
}
test(
  embedded_confirmation_requires_the_host_before_an_additional_policy.name,
  embedded_confirmation_requires_the_host_before_an_additional_policy
);
