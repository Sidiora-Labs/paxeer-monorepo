import { expect, test } from 'vitest';
import type { ConfirmRequest, WalletTransaction } from '@sidioralabs/paxeer-wallet';
import { createApprovalHost } from './host';
import * as requestExports from './request';
import { approvalFacts, registrationCovers, reviewedFacts } from './request';

const ACCOUNT = '0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa';
const TO = '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB';
const OTHER = '0x1111111111111111111111111111111111111111';
const transaction: WalletTransaction = { to: TO, value: 1n, data: '0xaabb', chainId: 125 };
const additionalFields = {
  gas: '0x5208',
  maxFeePerGas: '0x77359400',
  maxPriorityFeePerGas: '0x3b9aca00',
  nonce: '0x2',
};

function request(fields: Record<string, unknown> = {}): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [{ from: ACCOUNT, to: TO, value: '0x1', data: '0xaabb', chainId: '0x7d', ...fields }],
  };
}

async function prompts(host: ReturnType<typeof createApprovalHost>, asked: ConfirmRequest) {
  const pending = host.confirm(asked);
  expect(host.current()?.request).toBe(asked);
  host.answer(host.current()!.id, false);
  await expect(pending).resolves.toBe(false);
  expect(host.current()).toBeNull();
}

async function approves(host: ReturnType<typeof createApprovalHost>, asked: ConfirmRequest) {
  const answer = host.confirm(asked);
  expect(host.current()).toBeNull();
  await expect(answer).resolves.toBe(true);
}

async function request_that_adds_a_gas_limit_to_a_reviewed_transaction_is_approved_unseen() {
  for (const gasName of ['gas', 'gasLimit']) {
    const host = createApprovalHost(() => 0);
    host.register({ kind: 'transaction', account: ACCOUNT, transaction });
    const asked = request({ [gasName]: additionalFields.gas });
    await approves(host, asked);
    await prompts(host, asked);
    host.close();
  }
}
test(
  request_that_adds_a_gas_limit_to_a_reviewed_transaction_is_approved_unseen.name,
  request_that_adds_a_gas_limit_to_a_reviewed_transaction_is_approved_unseen
);

async function request_that_adds_a_fee_limit_to_a_reviewed_transaction_is_approved_unseen() {
  const host = createApprovalHost(() => 0);
  host.register({ kind: 'transaction', account: ACCOUNT, transaction });
  const asked = request({ maxFeePerGas: additionalFields.maxFeePerGas });
  await approves(host, asked);
  await prompts(host, asked);
  host.close();
}
test(
  request_that_adds_a_fee_limit_to_a_reviewed_transaction_is_approved_unseen.name,
  request_that_adds_a_fee_limit_to_a_reviewed_transaction_is_approved_unseen
);

async function request_that_adds_a_priority_fee_to_a_reviewed_transaction_is_approved_unseen() {
  const host = createApprovalHost(() => 0);
  host.register({ kind: 'transaction', account: ACCOUNT, transaction });
  const asked = request({ maxPriorityFeePerGas: additionalFields.maxPriorityFeePerGas });
  await approves(host, asked);
  await prompts(host, asked);
  host.close();
}
test(
  request_that_adds_a_priority_fee_to_a_reviewed_transaction_is_approved_unseen.name,
  request_that_adds_a_priority_fee_to_a_reviewed_transaction_is_approved_unseen
);

async function request_that_adds_a_nonce_to_a_reviewed_transaction_is_approved_unseen() {
  const host = createApprovalHost(() => 0);
  host.register({ kind: 'transaction', account: ACCOUNT, transaction });
  const asked = request({ nonce: additionalFields.nonce });
  await approves(host, asked);
  await prompts(host, asked);
  host.close();
}
test(
  request_that_adds_a_nonce_to_a_reviewed_transaction_is_approved_unseen.name,
  request_that_adds_a_nonce_to_a_reviewed_transaction_is_approved_unseen
);

async function registration_with_a_nonce_binds_the_request_to_that_nonce() {
  const host = createApprovalHost(() => 0);
  host.register({
    kind: 'transaction',
    account: ACCOUNT,
    transaction: { ...transaction, nonce: 2 },
  });
  await prompts(host, request({ nonce: '0x3' }));
  await prompts(host, request());
  await approves(host, request({ nonce: '0x2' }));
  host.close();
}
test(
  registration_with_a_nonce_binds_the_request_to_that_nonce.name,
  registration_with_a_nonce_binds_the_request_to_that_nonce
);

async function registration_with_a_gas_limit_or_a_fee_binds_the_request_to_each_of_them() {
  for (const field of ['gas', 'maxFeePerGas', 'maxPriorityFeePerGas'] as const) {
    for (const requestField of field === 'gas' ? ['gas', 'gasLimit'] : [field]) {
      const host = createApprovalHost(() => 0);
      const reviewed: WalletTransaction = {
        ...transaction,
        [field]: BigInt(additionalFields[field]),
      };
      host.register({ kind: 'transaction', account: ACCOUNT, transaction: reviewed });
      await prompts(host, request({ [requestField]: '0x3' }));
      await prompts(host, request());
      await approves(host, request({ [requestField]: additionalFields[field] }));
      for (const added of ['gas', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce'] as const) {
        if (added === field) continue;
        host.register({ kind: 'transaction', account: ACCOUNT, transaction: reviewed });
        await approves(
          host,
          request({ [requestField]: additionalFields[field], [added]: additionalFields[added] })
        );
      }
      host.close();
    }
  }
}
test(
  registration_with_a_gas_limit_or_a_fee_binds_the_request_to_each_of_them.name,
  registration_with_a_gas_limit_or_a_fee_binds_the_request_to_each_of_them
);

async function request_that_changes_account_recipient_value_data_or_chain_raises_the_prompt() {
  for (const changed of [
    { from: OTHER },
    { to: OTHER },
    { value: '0x2' },
    { data: '0xaabc' },
    { chainId: '0x7e' },
    { to: undefined },
  ]) {
    const host = createApprovalHost(() => 0);
    host.register({ kind: 'transaction', account: ACCOUNT, transaction });
    await prompts(host, request({ ...additionalFields, ...changed }));
    await approves(host, request(additionalFields));
    host.close();
  }
  const host = createApprovalHost(() => 0);
  host.register({
    kind: 'transaction',
    account: ACCOUNT,
    transaction: { ...transaction, to: undefined },
  });
  await prompts(host, request(additionalFields));
  await approves(host, request({ ...additionalFields, to: undefined }));
  host.register({
    kind: 'transaction',
    account: ACCOUNT,
    transaction: { ...transaction, value: 0n },
  });
  await approves(host, request({ ...additionalFields, value: undefined }));
  host.register({ kind: 'transaction', account: ACCOUNT, transaction });
  await approves(
    host,
    request({
      ...additionalFields,
      from: ACCOUNT.toLowerCase(),
      to: TO.toLowerCase(),
      data: '0xAABB',
    })
  );
  host.close();
}
test(
  request_that_changes_account_recipient_value_data_or_chain_raises_the_prompt.name,
  request_that_changes_account_recipient_value_data_or_chain_raises_the_prompt
);

async function request_that_lacks_a_field_of_its_registration_raises_the_prompt() {
  const host = createApprovalHost(() => 0);
  host.register({
    kind: 'transaction',
    account: ACCOUNT,
    transaction: {
      ...transaction,
      gas: 21000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      nonce: 2,
    },
  });
  for (const field of Object.keys(additionalFields)) {
    const fields: Record<string, unknown> = { ...additionalFields };
    delete fields[field];
    await prompts(host, request(fields));
  }
  await approves(host, request(additionalFields));
  host.close();
}
test(
  request_that_lacks_a_field_of_its_registration_raises_the_prompt.name,
  request_that_lacks_a_field_of_its_registration_raises_the_prompt
);

async function request_with_both_names_of_the_gas_limit_stays_unreadable() {
  for (const registered of [true, false]) {
    const host = createApprovalHost(() => 0);
    if (registered) host.register({ kind: 'transaction', account: ACCOUNT, transaction });
    const unreadable = request({ gas: '0x5208', gasLimit: '0x5208' });
    expect(approvalFacts(unreadable)).toBeNull();
    const answer = host.confirm(unreadable);
    expect(host.current()).toBeNull();
    await expect(answer).resolves.toBe(false);
    if (registered) await approves(host, request());
    else await prompts(host, request());
    host.close();
  }
}
test(
  request_with_both_names_of_the_gas_limit_stays_unreadable.name,
  request_with_both_names_of_the_gas_limit_stays_unreadable
);

async function comparison_names_the_registration_and_the_request_and_is_not_symmetric() {
  const host = createApprovalHost(() => 0);
  const review = { kind: 'transaction', account: ACCOUNT, transaction } as const;
  host.register(review);
  const registration = reviewedFacts(review)!;
  const asked = request({ nonce: '0x2' });
  const facts = approvalFacts(asked)!;
  expect(registrationCovers(registration, facts)).toBe(true);
  expect(registrationCovers(facts, registration)).toBe(false);
  await approves(host, asked);
  await prompts(host, asked);
  host.close();

  const message = reviewedFacts({ kind: 'message', account: ACCOUNT, message: 'Hello' })!;
  const equalMessage = approvalFacts({
    method: 'personal_sign',
    params: ['0x48656C6C6F', ACCOUNT.toLowerCase()],
  })!;
  const otherMessage = reviewedFacts({ kind: 'message', account: ACCOUNT, message: 'Other' })!;
  const otherAccount = reviewedFacts({ kind: 'message', account: OTHER, message: 'Hello' })!;
  const typed = approvalFacts({
    method: 'eth_signTypedData_v4',
    params: [ACCOUNT, JSON.stringify({ primaryType: 'Note', message: { text: 'Hello' } })],
  })!;
  expect(message).not.toBeNull();
  expect(equalMessage).not.toBeNull();
  expect(typed).not.toBeNull();
  expect(registrationCovers(message, message)).toBe(true);
  expect(registrationCovers(message, equalMessage)).toBe(true);
  expect(registrationCovers(equalMessage, message)).toBe(true);
  for (const other of [otherMessage, otherAccount, registration, facts, typed]) {
    expect(registrationCovers(message, other)).toBe(false);
    expect(registrationCovers(other, message)).toBe(false);
  }
  for (const other of [
    message,
    equalMessage,
    otherMessage,
    otherAccount,
    registration,
    facts,
    typed,
  ]) {
    expect(registrationCovers(typed, other)).toBe(false);
    expect(registrationCovers(other, typed)).toBe(false);
  }
  expect(requestExports).toHaveProperty('registrationCovers', registrationCovers);
  expect(requestExports).not.toHaveProperty('sameApproval');
}
test(
  comparison_names_the_registration_and_the_request_and_is_not_symmetric.name,
  comparison_names_the_registration_and_the_request_and_is_not_symmetric
);
