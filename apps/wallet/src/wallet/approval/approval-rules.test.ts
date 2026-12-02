import { expect, test } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest, WalletTransaction } from '@paxeer/wallet';
import { createApprovalHost } from './host';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const transaction: WalletTransaction = { to: TO, value: 1n, chainId: 125 };
function request(fields: Record<string, unknown> = {}): ConfirmRequest {
  return {
    method: 'eth_sendTransaction',
    params: [{ from: ACCOUNT, to: TO, value: '0x1', chainId: '0x7d', ...fields }],
  };
}

async function second_answer_does_not_reach_the_request_that_waits_behind() {
  let time = 0;
  const host = createApprovalHost(() => time);
  const first = host.confirm(request());
  const firstId = host.current()!.id;
  let answered = false;
  const second = host.confirm(request({ value: '0x2' })).then((answer) => {
    answered = true;
    return answer;
  });
  host.answer(firstId + 100, true);
  expect(host.current()!.id).toBe(firstId);
  time += 600;
  host.answer(firstId, true);
  await expect(first).resolves.toBe(true);
  const shown = host.current()!;
  expect(shown.id).not.toBe(firstId);
  host.answer(firstId, true);
  host.answer(firstId + 100, false);
  await Promise.resolve();
  expect(answered).toBe(false);
  expect(host.current()).toBe(shown);
  host.answer(shown.id, true);
  await expect(second).resolves.toBe(true);
  expect(host.current()).toBeNull();
  host.register({ kind: 'transaction', account: ACCOUNT, transaction });
  host.cancelAll();
  const afterLock = host.confirm(request());
  expect(host.current()).not.toBeNull();
  host.answer(shown.id, true);
  expect(host.current()).not.toBeNull();
  host.answer(host.current()!.id, false);
  await expect(afterLock).resolves.toBe(false);
  host.close();
}
test(
  second_answer_does_not_reach_the_request_that_waits_behind.name,
  second_answer_does_not_reach_the_request_that_waits_behind
);

async function request_with_fee_gas_or_nonce_matches_only_a_registration_that_carries_them() {
  const host = createApprovalHost(() => 0);
  async function prompts(fields: Record<string, unknown>, reviewed: WalletTransaction) {
    const release = host.register({ kind: 'transaction', account: ACCOUNT, transaction: reviewed });
    const asked = request(fields);
    const pending = host.confirm(asked);
    expect(host.current()?.request).toBe(asked);
    host.answer(host.current()!.id, false);
    await expect(pending).resolves.toBe(false);
    release();
  }
  for (const field of ['gas', 'gasLimit', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce']) {
    await prompts({ [field]: '0x1' }, transaction);
  }
  const specified = {
    gas: 21000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    nonce: 2,
  };
  const fields = Object.fromEntries(
    Object.entries(specified).map(([field, value]) => [field, ethers.toQuantity(value)])
  );
  for (const gasName of ['gas', 'gasLimit']) {
    host.register({
      kind: 'transaction',
      account: ACCOUNT,
      transaction: { ...transaction, ...specified },
    });
    const { gas, ...rest } = fields;
    await expect(host.confirm(request({ ...rest, [gasName]: gas }))).resolves.toBe(true);
    expect(host.current()).toBeNull();
  }
  for (const field of Object.keys(fields)) {
    await prompts({ ...fields, [field]: '0x3' }, { ...transaction, ...specified });
    const omitted = { ...fields };
    delete omitted[field];
    await prompts(omitted, { ...transaction, ...specified });
  }
  for (const field of ['gas', 'gasLimit', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce']) {
    for (const invalid of ['1', '-0x1', '0x', null, 1, 1n]) {
      await expect(host.confirm(request({ [field]: invalid }))).resolves.toBe(false);
      expect(host.current()).toBeNull();
    }
  }
  await expect(host.confirm(request({ gas: '0x1', gasLimit: '0x1' }))).resolves.toBe(false);
  host.register({ kind: 'transaction', account: ACCOUNT, transaction });
  await expect(host.confirm(request())).resolves.toBe(true);
  host.close();
}
test(
  request_with_fee_gas_or_nonce_matches_only_a_registration_that_carries_them.name,
  request_with_fee_gas_or_nonce_matches_only_a_registration_that_carries_them
);
