import { expect, test } from 'vitest';
import type { RequestArguments } from './ports.js';
import {
  getBytes,
  hexlify,
  keccak256,
  toUtf8Bytes,
  Transaction,
  TypedDataEncoder,
  verifyMessage,
  verifyTypedData,
} from 'ethers';
import { withDerivedKey } from './account.js';
import { phraseToEntropy } from './phrase.js';
import { createLocalProvider, type FeeQuote, type LocalProviderOptions } from './provider.js';

const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const RECIPIENT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const CHAIN_ID = 125;
const MESSAGE = hexlify(toUtf8Bytes('Approve the device account'));
const DOMAIN = { name: 'Device account', version: '1', chainId: CHAIN_ID };
const TYPES = { Notice: [{ name: 'contents', type: 'string' }] };
const VALUE = { contents: 'Approve the device account' };

function typedRequest(chainId = CHAIN_ID): RequestArguments {
  return {
    method: 'eth_signTypedData_v4',
    params: [
      ADDRESS,
      JSON.stringify(TypedDataEncoder.getPayload({ ...DOMAIN, chainId }, TYPES, VALUE)),
    ],
  };
}

function signingRequests(): RequestArguments[] {
  return [
    { method: 'personal_sign', params: [MESSAGE, ADDRESS] },
    typedRequest(),
    {
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: RECIPIENT, value: '0x1' }],
    },
  ];
}

function harness(overrides: Partial<LocalProviderOptions> = {}) {
  const reads: RequestArguments[] = [];
  const approvals: {
    readonly method: string;
    readonly params: readonly unknown[];
  }[] = [];
  const keys: Uint8Array[] = [];
  const order: string[] = [];
  let accesses = 0;
  let locked = false;
  const provider = createLocalProvider({
    address: ADDRESS,
    chainId: CHAIN_ID,
    withKey: async (operation) => {
      accesses += 1;
      order.push('key');
      if (locked) throw new Error('locked');
      const entropy = phraseToEntropy(`${'test '.repeat(11)}junk`);
      try {
        return await withDerivedKey(entropy, (key) => {
          keys.push(key);
          return operation(key);
        });
      } finally {
        entropy.fill(0);
      }
    },
    read: async (args) => {
      reads.push(args);
      switch (args.method) {
        case 'eth_getTransactionCount':
          return '0x7';
        case 'eth_estimateGas':
          return '0x5208';
        case 'eth_sendRawTransaction': {
          const [raw] = args.params as readonly string[];
          return keccak256(raw);
        }
        case 'eth_getBalance':
          return '0x64';
        default:
          throw new Error('unsupported_read');
      }
    },
    confirm: (request) => {
      order.push('confirm');
      approvals.push(request);
      return true;
    },
    fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
    ...overrides,
  });
  return {
    provider,
    reads,
    approvals,
    keys,
    order,
    accesses: () => accesses,
    lock: () => {
      locked = true;
    },
    unlock: () => {
      locked = false;
    },
  };
}

async function local_provider_answers_account_and_chain_without_the_key() {
  const context = harness();
  context.lock();
  const { provider } = context;
  const accounts = (await provider.request({
    method: 'eth_accounts',
  })) as string[];
  expect(accounts).toEqual([ADDRESS]);
  accounts.pop();
  expect(await provider.request({ method: 'eth_requestAccounts' })).toEqual([ADDRESS]);
  expect(await provider.request({ method: 'eth_chainId' })).toBe('0x7d');
  const read: RequestArguments = {
    method: 'eth_getBalance',
    params: [ADDRESS, 'pending'],
  };
  expect(await provider.request(read)).toBe('0x64');
  expect(context.reads).toEqual([read]);
  expect(context.reads[0]).toBe(read);
  expect(context.accesses()).toBe(0);
  expect(context.approvals).toEqual([]);
  const events: unknown[][] = [];
  const listener = (...args: unknown[]) => {
    events.push(args);
  };
  for (const event of [
    'connect',
    'disconnect',
    'accountsChanged',
    'chainChanged',
    'message',
  ] as const) {
    expect(provider.on(event, listener)).toBe(provider);
    expect(provider.removeListener(event, listener)).toBe(provider);
  }
  expect(events).toEqual([]);
  expect(await provider.request({ method: 'eth_accounts' })).toEqual([ADDRESS]);
}

async function local_provider_signatures_recover_to_the_account() {
  const context = harness();
  const messageSignature = (await context.provider.request(signingRequests()[0])) as string;
  expect(verifyMessage(getBytes(MESSAGE), messageSignature)).toBe(ADDRESS);
  const typedSignature = (await context.provider.request(typedRequest())) as string;
  expect(verifyTypedData(DOMAIN, TYPES, VALUE, typedSignature)).toBe(ADDRESS);
  expect(context.accesses()).toBe(2);
  expect(context.approvals.map((request) => request.method)).toEqual([
    'personal_sign',
    'eth_signTypedData_v4',
  ]);
  expect(context.reads).toEqual([]);
  for (const key of context.keys) expect(key).toEqual(new Uint8Array(32));
}

async function local_provider_sends_a_signed_transaction_that_recovers_to_the_account() {
  const quotes: FeeQuote[] = [
    { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
    { gasPrice: 10n },
  ];
  for (const quote of quotes) {
    let feeCalls = 0;
    const context = harness({
      fee: () => {
        feeCalls += 1;
        return quote;
      },
    });
    const hash = await context.provider.request(signingRequests()[2]);
    expect(context.reads.map((read) => read.method)).toEqual([
      'eth_getTransactionCount',
      'eth_estimateGas',
      'eth_sendRawTransaction',
    ]);
    expect(context.reads[0].params).toEqual([ADDRESS, 'pending']);
    expect(context.reads[1].params).toEqual([
      {
        from: ADDRESS,
        to: RECIPIENT,
        value: '0x1',
        ...('gasPrice' in quote
          ? { gasPrice: '0xa' }
          : { maxFeePerGas: '0x1e', maxPriorityFeePerGas: '0x2' }),
      },
    ]);
    const [raw] = context.reads[2].params as readonly string[];
    const tx = Transaction.from(raw);
    expect(tx.from).toBe(ADDRESS);
    expect(tx.chainId).toBe(BigInt(CHAIN_ID));
    expect(tx.to).toBe(RECIPIENT);
    expect(tx.value).toBe(1n);
    expect(tx.nonce).toBe(7);
    expect(tx.gasLimit).toBe(21000n);
    expect(tx.hash).toBe(hash);
    expect(hash).toBe(keccak256(raw));
    expect(feeCalls).toBe(1);
    if ('gasPrice' in quote) {
      expect(tx.type).toBe(0);
      expect(tx.gasPrice).toBe(10n);
      expect(tx.signature!.networkV).toBe(BigInt(CHAIN_ID * 2 + 35 + tx.signature!.yParity));
    } else {
      expect(tx.type).toBe(2);
      expect(tx.maxFeePerGas).toBe(30n);
      expect(tx.maxPriorityFeePerGas).toBe(2n);
    }
    for (const key of context.keys) expect(key).toEqual(new Uint8Array(32));
  }
  let feeCalls = 0;
  const supplied = harness({
    fee: () => {
      feeCalls += 1;
      return { gasPrice: 10n };
    },
  });
  await supplied.provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: ADDRESS,
        to: RECIPIENT,
        chainId: '0x7d',
        data: '0x1234',
        value: '0x2',
        gasLimit: '0x6000',
        nonce: '0x3',
        maxFeePerGas: '0x20',
        maxPriorityFeePerGas: '0x3',
      },
    ],
  });
  expect(supplied.reads.map((read) => read.method)).toEqual(['eth_sendRawTransaction']);
  expect(feeCalls).toBe(0);
  const [raw] = supplied.reads[0].params as readonly string[];
  const parsed = Transaction.from(raw);
  expect(parsed.from).toBe(ADDRESS);
  expect(parsed.nonce).toBe(3);
  expect(parsed.data).toBe('0x1234');
  expect(parsed.value).toBe(2n);
  expect(parsed.gasLimit).toBe(24576n);
  expect(parsed.maxFeePerGas).toBe(32n);
  expect(parsed.maxPriorityFeePerGas).toBe(3n);
}

async function local_provider_asks_for_confirmation_before_every_signature() {
  const approved = harness();
  const requests = signingRequests();
  for (const request of requests) await approved.provider.request(request);
  expect(approved.order).toEqual(['confirm', 'key', 'confirm', 'key', 'confirm', 'key']);
  expect(approved.approvals).toEqual(requests);
  for (const approval of approved.approvals) {
    expect(Object.isFrozen(approval.params)).toBe(true);
  }
  for (const confirm of [
    undefined,
    () => false,
    () => {
      throw new Error('confirmation_refused');
    },
  ]) {
    const refused = harness({ confirm });
    for (const request of signingRequests()) {
      await expect(refused.provider.request(request)).rejects.toMatchObject({
        code: 4001,
        message: '4001',
      });
    }
    expect(refused.accesses()).toBe(0);
    expect(refused.reads).toEqual([]);
  }
  const mutable = { from: ADDRESS, to: RECIPIENT, value: '0x1' };
  const snapshot = harness({
    confirm: (request) => {
      mutable.to = ADDRESS;
      const transaction = request.params[0] as Record<string, unknown>;
      expect(Object.isFrozen(transaction)).toBe(true);
      expect(Reflect.set(transaction, 'to', ADDRESS)).toBe(false);
      return true;
    },
  });
  await snapshot.provider.request({
    method: 'eth_sendTransaction',
    params: [mutable],
  });
  const [raw] = snapshot.reads[snapshot.reads.length - 1].params as readonly string[];
  expect(Transaction.from(raw).to).toBe(RECIPIENT);
}

async function local_provider_uses_the_requested_legacy_fee_for_estimation_and_signing() {
  let quotes = 0;
  const context = harness({
    fee: () => {
      quotes += 1;
      return { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n };
    },
  });
  const transaction = {
    from: ADDRESS,
    to: RECIPIENT,
    value: '0x1',
    gasPrice: '0x12',
  };
  const hash = await context.provider.request({
    method: 'eth_sendTransaction',
    params: [transaction],
  });
  expect(context.approvals).toEqual([{ method: 'eth_sendTransaction', params: [transaction] }]);
  expect(context.reads.map((read) => read.method)).toEqual([
    'eth_getTransactionCount',
    'eth_estimateGas',
    'eth_sendRawTransaction',
  ]);
  expect(context.reads[1].params).toEqual([transaction]);
  const [raw] = context.reads[2].params as readonly string[];
  const signed = Transaction.from(raw);
  expect(signed.from).toBe(ADDRESS);
  expect(signed.to).toBe(RECIPIENT);
  expect(signed.chainId).toBe(BigInt(CHAIN_ID));
  expect(signed.type).toBe(0);
  expect(signed.gasPrice).toBe(18n);
  expect(signed.gasLimit).toBe(21000n);
  expect(signed.value).toBe(1n);
  expect(signed.hash).toBe(hash);
  expect(quotes).toBe(0);
  expect(context.accesses()).toBe(1);
  for (const key of context.keys) expect(key).toEqual(new Uint8Array(32));
}

async function local_provider_signs_nothing_while_the_key_is_locked() {
  const context = harness();
  context.lock();
  for (const request of signingRequests()) {
    await expect(context.provider.request(request)).rejects.toMatchObject({
      code: 4100,
      message: '4100',
    });
  }
  expect(context.keys).toEqual([]);
  expect(context.reads.some((read) => read.method === 'eth_sendRawTransaction')).toBe(false);
  expect(context.accesses()).toBe(3);
  context.unlock();
  const signature = (await context.provider.request(signingRequests()[0])) as string;
  expect(verifyMessage(getBytes(MESSAGE), signature)).toBe(ADDRESS);
}

async function local_provider_refuses_digest_signing_key_export_and_unknown_methods() {
  const context = harness();
  for (const method of [
    'eth_sign',
    'eth_signDigest',
    'personal_signDigest',
    'eth_signTransaction',
    'eth_sendRawTransaction',
    'eth_getPrivateKey',
    'wallet_exportPrivateKey',
    'wallet_getRecoveryPhrase',
    'personal_exportRawKey',
    'eth_unknown',
    'unknown_method',
  ]) {
    await expect(
      context.provider.request({
        method,
        params: [ADDRESS, `0x${'00'.repeat(32)}`],
      })
    ).rejects.toMatchObject({ code: 4200, message: '4200' });
  }
  expect(context.accesses()).toBe(0);
  expect(context.approvals).toEqual([]);
  expect(context.reads).toEqual([]);
}

async function local_provider_refuses_another_sender_and_another_chain() {
  const context = harness();
  const requests: RequestArguments[] = [
    { method: 'personal_sign', params: [MESSAGE, RECIPIENT] },
    {
      ...typedRequest(),
      params: [RECIPIENT, (typedRequest().params as readonly unknown[])[1]],
    },
    typedRequest(CHAIN_ID + 1),
    {
      method: 'eth_sendTransaction',
      params: [{ from: RECIPIENT, to: ADDRESS }],
    },
    {
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: RECIPIENT, chainId: '0x1' }],
    },
    {
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: RECIPIENT, unexpected: true }],
    },
    {
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: RECIPIENT, nonce: -1 }],
    },
    {
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: RECIPIENT, gasPrice: -1 }],
    },
    {
      method: 'eth_sendTransaction',
      params: [{ from: ADDRESS, to: RECIPIENT, gasPrice: '0x1', maxFeePerGas: '0x2' }],
    },
    {
      method: 'eth_sendTransaction',
      params: [
        {
          from: ADDRESS,
          to: RECIPIENT,
          gasPrice: '0x1',
          maxPriorityFeePerGas: '0x1',
        },
      ],
    },
  ];
  for (const request of requests) {
    await expect(context.provider.request(request)).rejects.toMatchObject({
      code: -32602,
      message: '-32602',
    });
  }
  expect(context.accesses()).toBe(0);
  expect(context.approvals).toEqual([]);
  expect(context.reads).toEqual([]);
  expect(await context.provider.request({ method: 'eth_chainId' })).toBe('0x7d');
  expect(await context.provider.request({ method: 'eth_accounts' })).toEqual([ADDRESS]);
}

test(
  local_provider_answers_account_and_chain_without_the_key.name,
  local_provider_answers_account_and_chain_without_the_key
);
test(
  local_provider_signatures_recover_to_the_account.name,
  local_provider_signatures_recover_to_the_account
);
test(
  local_provider_sends_a_signed_transaction_that_recovers_to_the_account.name,
  local_provider_sends_a_signed_transaction_that_recovers_to_the_account
);
test(
  local_provider_asks_for_confirmation_before_every_signature.name,
  local_provider_asks_for_confirmation_before_every_signature
);
test(
  local_provider_uses_the_requested_legacy_fee_for_estimation_and_signing.name,
  local_provider_uses_the_requested_legacy_fee_for_estimation_and_signing
);
test(
  local_provider_signs_nothing_while_the_key_is_locked.name,
  local_provider_signs_nothing_while_the_key_is_locked
);
test(
  local_provider_refuses_digest_signing_key_export_and_unknown_methods.name,
  local_provider_refuses_digest_signing_key_export_and_unknown_methods
);
test(
  local_provider_refuses_another_sender_and_another_chain.name,
  local_provider_refuses_another_sender_and_another_chain
);
