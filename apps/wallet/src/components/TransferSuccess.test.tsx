// @vitest-environment jsdom
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { webcrypto } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from 'viem';
import { verifySequencerReceipt } from '@sidioralabs/layerx-sdk/browser';
import {
  encodeKernelReceipt,
  readReceiptKeyPins,
  readSequencerReceipt,
  recoverTransferObservation,
  requireAuthenticatedReceipt,
  statusLadder,
  submittedTransfer,
  type TransferObservation,
} from '@sidioralabs/paxeer-wallet';
import { mount } from '@/account/test/render';
import { transferObservationsRepository } from '@/platform/storage/repositories';
import type { NodeReceiptVector } from '@/surfaces/test/chain';
import {
  createTransferObservationClient,
  TransferSuccess,
  TransferSuccessResult,
  transferReadFailed,
  transferReadSucceeded,
  type TransferReadState,
} from './TransferSuccess';
import { saveTransferObservation, transferStorageKey } from './transferOrigin';

async function transfer_observation_with_an_authenticated_receipt_is_saved() {
  const vectors = JSON.parse(
    readFileSync(
      resolve(__dirname, '../../../../sdk/platform/conformance/fixtures/sequencer-receipt-v1.json'),
      'utf8'
    )
  ) as { cases: NodeReceiptVector[] };
  const entry = vectors.cases.find(({ id }) => id === 'V1-pax-transfer');
  if (!entry) throw new Error('The node-produced PAX transfer receipt is missing');
  const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const previousRecords = transferObservationsRepository.read();
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  const server = createServer();
  try {
    const original = await verifySequencerReceipt(
      hexToBytes(entry.signedReceipt),
      hexToBytes(entry.rawTransaction),
      [
        {
          keyId: hexToBytes(entry.pinnedKey.keyId),
          publicKey: hexToBytes(entry.pinnedKey.publicKey),
          first_height: BigInt(entry.pinnedKey.firstHeight),
          last_height: BigInt(entry.pinnedKey.lastHeight),
        },
      ]
    );
    const height = 9223372036854775807n;
    const batchId = new Uint8Array(32);
    new DataView(batchId.buffer).setBigUint64(24, height, false);
    const receipt = { ...original.receipt, batchId };
    const domain = new TextEncoder().encode('LXP/v1/receipt\0');
    const encodedReceipt = encodeKernelReceipt(receipt);
    const signedEnd = encodedReceipt.length - (1 + 4 + 64);
    const signingBytes = concatBytes([domain, encodeKernelReceipt(receipt, false)]);
    const verificationBytes = concatBytes([
      domain,
      encodedReceipt.subarray(0, signedEnd),
      new Uint8Array([0]),
    ]);
    expect(signingBytes).toEqual(verificationBytes);
    const signingKey = new Uint8Array(32).fill(0x5e);
    expect(bytesToHex(ed25519.getPublicKey(signingKey))).toBe(entry.pinnedKey.publicKey);
    const digest = sha256(signingBytes);
    const signedReceipt = encodeKernelReceipt({
      ...receipt,
      sequencerSignature: ed25519.sign(digest, signingKey),
    });
    const answer = {
      ...entry.receiptJson,
      height: `0x${height.toString(16)}`,
      receipt: bytesToHex(signedReceipt),
    };
    const keys = [{ ...entry.pinnedKey, lastHeight: height.toString(10) }];
    server.on('request', async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body) as { id: number; method: string };
      const results: Record<string, unknown> = {
        pax_sequencerReceipt: answer,
        px_getReceiptKeys: { keys },
        eth_getRawTransactionByHash: entry.rawTransaction,
      };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: results[payload.method] })
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const rpc = createTransferObservationClient(`http://127.0.0.1:${port}`);
    const sequencer = await readSequencerReceipt(
      (method, params) => rpc.call(method, params),
      entry.receiptJson.txHash
    );
    requireAuthenticatedReceipt(sequencer);
    expect(sequencer.authentication.height).toBe(height);
    const identity = { hash: sequencer.txHash, chainId: 125 };
    const blockHash = `0x${'ab'.repeat(32)}`;
    const steps = [
      { rung: 'receipted', source: 'receipt', state: `receipted:${blockHash}` },
    ] as const;
    const evidence = { blockNumber: 42, blockHash, steps, sequencer };
    const observation: TransferObservation = {
      ...submittedTransfer(identity),
      ...evidence,
      truth: 'included',
      lastVerified: evidence,
    };
    const origin = {
      chainId: 125,
      rpcUrl: `http://127.0.0.1:${port}`,
      explorerUrl: 'https://explorer.example',
      statusUrl: 'https://explorer.example/api/status',
    };
    saveTransferObservation(observation, origin);
    const stored = transferObservationsRepository.read()[transferStorageKey(identity)];
    const storedSequencer = {
      ...sequencer,
      authentication: { ...sequencer.authentication, height: '9223372036854775807' },
    };
    expect(stored).toEqual({
      ...observation,
      sequencer: storedSequencer,
      lastVerified: { ...evidence, sequencer: storedSequencer },
      origin,
    });
    expect(sequencer.authentication.height).toBe(height);
    expect(recoverTransferObservation(identity, stored)).toEqual(submittedTransfer(identity));
  } finally {
    await new Promise<void>((resolve, reject) => {
      if (!server.listening) return resolve();
      server.close((error) => (error ? reject(error) : resolve()));
    });
    transferObservationsRepository.write(previousRecords);
    if (cryptoDescriptor) Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
  }
}

test(
  transfer_observation_with_an_authenticated_receipt_is_saved.name,
  transfer_observation_with_an_authenticated_receipt_is_saved
);

async function transfer_observation_keeps_the_full_range_heights_of_the_receipt_keys() {
  const keyId = `0x${'ab'.repeat(32)}`;
  const publicKey = `0x${'cd'.repeat(32)}`;
  const requests: unknown[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body) as { id: number };
    requests.push(JSON.parse(body));
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      `{"jsonrpc":"2.0","id":${payload.id},"result":{"keys":[{"keyId":"${keyId}","publicKey":"${publicKey}","firstHeight":7,"lastHeight":9223372036854775807}]}}`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const rpc = createTransferObservationClient(`http://127.0.0.1:${port}`);
    expect(rpc.timeoutMs).toBe(10_000);
    const answer = await rpc.call('px_getReceiptKeys', []);
    expect(answer).toEqual({
      keys: [{ keyId, publicKey, firstHeight: 7, lastHeight: '9223372036854775807' }],
    });
    const pins = await readReceiptKeyPins((method, params) => rpc.call(method, params));
    expect(pins).toEqual([{ keyId, publicKey, firstHeight: 7n, lastHeight: 9223372036854775807n }]);
    expect(requests).toEqual([
      { jsonrpc: '2.0', id: 1, method: 'px_getReceiptKeys', params: [] },
      { jsonrpc: '2.0', id: 2, method: 'px_getReceiptKeys', params: [] },
    ]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

test(
  transfer_observation_keeps_the_full_range_heights_of_the_receipt_keys.name,
  transfer_observation_keeps_the_full_range_heights_of_the_receipt_keys
);

async function transfer_success_completes_only_at_the_committed_rung() {
  const identity = { hash: `0x${'ab'.repeat(32)}`, chainId: 125 };
  const submitted = submittedTransfer(identity);
  const receipted = statusLadder.fromExplorer('receipted');
  const committed = statusLadder.fromExplorer('committed');
  const included: TransferObservation = {
    ...submitted,
    truth: 'included',
    blockNumber: 42,
    blockHash: `0x${'cd'.repeat(32)}`,
  };
  const cases: ReadonlyArray<{
    observation: TransferObservation;
    title: string;
    completed: boolean;
    terminal: boolean;
  }> = [
    { observation: submitted, title: 'Transfer submitted', completed: false, terminal: false },
    {
      observation: { ...submitted, truth: 'pending' },
      title: 'Transfer pending',
      completed: false,
      terminal: false,
    },
    {
      observation: { ...submitted, truth: 'pending', steps: [receipted] },
      title: 'Transfer pending',
      completed: false,
      terminal: false,
    },
    { observation: included, title: 'Transfer included', completed: false, terminal: false },
    {
      observation: { ...included, steps: [statusLadder.fromExplorer('submitted')] },
      title: 'Transfer included',
      completed: false,
      terminal: false,
    },
    {
      observation: { ...included, steps: [receipted] },
      title: 'Transfer included',
      completed: false,
      terminal: false,
    },
    {
      observation: { ...included, steps: [receipted, statusLadder.fromExplorer('submitted')] },
      title: 'Transfer included',
      completed: false,
      terminal: false,
    },
    {
      observation: { ...included, steps: [committed] },
      title: 'Transfer completed',
      completed: true,
      terminal: true,
    },
    {
      observation: { ...included, steps: [committed, receipted] },
      title: 'Transfer completed',
      completed: true,
      terminal: true,
    },
    {
      observation: { ...included, truth: 'unknown', steps: [committed] },
      title: 'Transfer status unknown',
      completed: false,
      terminal: false,
    },
    {
      observation: {
        ...submitted,
        truth: 'unknown',
        lastVerified: { blockNumber: 42, blockHash: `0x${'cd'.repeat(32)}`, steps: [committed] },
      },
      title: 'Transfer status unknown',
      completed: false,
      terminal: false,
    },
    {
      observation: { ...included, truth: 'reverted', steps: [] },
      title: 'Transfer reverted',
      completed: false,
      terminal: true,
    },
    {
      observation: { ...included, truth: 'replaced', steps: [] },
      title: 'Transfer replaced',
      completed: false,
      terminal: true,
    },
  ];

  for (const { observation, title, completed, terminal } of cases) {
    const dismissed: boolean[] = [];
    const view = await mount(
      <TransferSuccessResult
        fromLabel="Sender"
        fromAmount="1"
        fromSymbol="PAX"
        toLabel="Recipient"
        transfer={identity}
        observation={observation}
        error=""
        onDone={(value) => dismissed.push(value)}
      />
    );
    try {
      expect(view.text('h2')).toBe(title);
      expect(view.text('button')).toBe(completed ? 'Done' : 'Close');
      expect(
        view.all('svg title').some((element) => element.textContent === 'Transfer completed')
      ).toBe(completed);
      await view.click('button');
      expect(dismissed).toEqual([terminal]);
    } finally {
      await view.unmount();
    }
  }
}

test(
  transfer_success_completes_only_at_the_committed_rung.name,
  transfer_success_completes_only_at_the_committed_rung
);

async function transfer_success_offers_a_retry_on_a_failed_transfer_in_the_host_of_the_caller() {
  const identity = { hash: `0x${'ef'.repeat(32)}`, chainId: 125 };
  const reverted: TransferObservation = {
    ...submittedTransfer(identity),
    truth: 'reverted',
    blockNumber: 42,
    blockHash: `0x${'cd'.repeat(32)}`,
  };
  const dismissed: boolean[] = [];
  let retries = 0;
  const view = await mount(
    <TransferSuccessResult
      fromLabel="Sender"
      fromAmount="1"
      fromSymbol="PAX"
      toLabel="Recipient"
      transfer={identity}
      observation={reverted}
      error="Execution reverted"
      onDone={(value) => dismissed.push(value)}
      onRetry={() => {
        retries += 1;
      }}
      actionsHost={({ children }) => <section data-host="pinned">{children}</section>}
      labels={{ close: 'Close', retry: 'Try again' }}
    />
  );
  try {
    expect(view.text('h2')).toBe('Transfer reverted');
    expect(view.all('[data-host="pinned"] button').map((button) => button.textContent)).toEqual([
      'Close',
      'Try again',
    ]);
    expect(view.text('[role="alert"]')).toBe('Execution reverted');
    expect(view.query('[data-testid="transaction-hash"]')).not.toBeNull();
    await view.click('[data-host="pinned"] button:last-child');
    expect(retries).toBe(1);
    await view.click('[data-host="pinned"] button');
    expect(dismissed).toEqual([true]);
  } finally {
    await view.unmount();
  }
}

test(
  transfer_success_offers_a_retry_on_a_failed_transfer_in_the_host_of_the_caller.name,
  transfer_success_offers_a_retry_on_a_failed_transfer_in_the_host_of_the_caller
);

async function transfer_result_takes_the_titles_and_the_funds_sentence_of_the_caller() {
  const identity = { hash: `0x${'ab'.repeat(32)}`, chainId: 125 };
  const reverted: TransferObservation = {
    ...submittedTransfer(identity),
    truth: 'reverted',
    blockNumber: 42,
    blockHash: `0x${'cd'.repeat(32)}`,
  };
  const view = await mount(
    <TransferSuccessResult
      fromLabel="Sender"
      fromAmount="1.25"
      fromSymbol="PAX"
      toLabel="Recipient"
      transfer={identity}
      observation={reverted}
      error=""
      onDone={() => {}}
      labels={{
        titles: { reverted: 'Transfer reverted' },
        funds: { reverted: 'The transfer was reverted: {amount} stayed in your account.' },
        explorerLink: 'View in explorer',
      }}
    />
  );
  try {
    expect(view.text('h2')).toBe('Transfer reverted');
    expect(view.text('[data-transfer-summary]')).toBe(
      'The transfer was reverted: 1.25 PAX stayed in your account.'
    );
    expect(view.text('[data-testid="transaction-hash"] span[title]')).toBe('0xabababab…abababab');
  } finally {
    await view.unmount();
  }
}

test(
  transfer_result_takes_the_titles_and_the_funds_sentence_of_the_caller.name,
  transfer_result_takes_the_titles_and_the_funds_sentence_of_the_caller
);

async function transfer_read_errors_keep_included_progress_and_recover() {
  const identity = { hash: `0x${'ac'.repeat(32)}`, chainId: 125 };
  const included: TransferObservation = {
    ...submittedTransfer(identity),
    truth: 'included',
    blockNumber: 42,
    blockHash: `0x${'cd'.repeat(32)}`,
    steps: [statusLadder.fromExplorer('committed')],
  };
  const observed = transferReadSucceeded(
    { observation: submittedTransfer(identity), failedReads: 0 },
    included
  );
  const failed = transferReadFailed(observed);
  expect(failed.observation).toBe(included);
  expect(failed.observation.truth).toBe('included');
  expect(failed.observation.steps).toEqual(included.steps);
  expect(failed.failedReads).toBe(1);
  const restored = transferReadSucceeded(failed, included);
  expect(restored.observation).toBe(included);
  expect(restored.failedReads).toBe(0);
  const partial = transferReadSucceeded(observed, {
    ...included,
    steps: [statusLadder.fromExplorer('receipted')],
    warning: 'Explorer evidence unavailable',
  });
  expect(partial.observation.steps).toEqual(included.steps);
  expect(partial.failedReads).toBe(1);
  const changedBlock = transferReadSucceeded(observed, {
    ...included,
    blockHash: `0x${'ef'.repeat(32)}`,
    steps: [],
    warning: 'Explorer evidence unavailable',
  });
  expect(changedBlock.observation.steps).toEqual([]);
}
test(
  transfer_read_errors_keep_included_progress_and_recover.name,
  transfer_read_errors_keep_included_progress_and_recover
);

async function three_transfer_read_errors_show_connection_status_below_the_retained_ladder() {
  const identity = { hash: `0x${'ac'.repeat(32)}`, chainId: 125 };
  const included: TransferObservation = {
    ...submittedTransfer(identity),
    truth: 'included',
    blockNumber: 42,
    blockHash: `0x${'cd'.repeat(32)}`,
    steps: [statusLadder.fromExplorer('committed')],
  };
  let state: TransferReadState = { observation: included, failedReads: 0 };
  for (let count = 1; count <= 3; count += 1) {
    state = transferReadFailed(state);
    const terminalStates: boolean[] = [];
    const view = await mount(
      <TransferSuccessResult
        fromLabel="Sender"
        fromAmount="1"
        fromSymbol="PAX"
        toLabel="Recipient"
        transfer={identity}
        observation={state.observation}
        error=""
        waitingForConnection={state.failedReads >= 3}
        onDone={(value) => terminalStates.push(value)}
        onTerminalChange={(value) => terminalStates.push(value)}
      />
    );
    try {
      expect(view.text('h2')).toBe('Transfer completed');
      expect(view.query('[data-transfer-connection]') !== null).toBe(count === 3);
      if (count === 3)
        expect(view.text('[data-transfer-connection]')).toBe('Waiting for connection');
      expect(terminalStates).toEqual([true]);
      await view.click('button');
      expect(terminalStates).toEqual([true, true]);
    } finally {
      await view.unmount();
    }
  }
  expect(transferReadSucceeded(state, included).failedReads).toBe(0);
}
test(
  three_transfer_read_errors_show_connection_status_below_the_retained_ladder.name,
  three_transfer_read_errors_show_connection_status_below_the_retained_ladder
);

async function transfer_without_a_network_explorer_hides_the_explorer_control() {
  const identity = { hash: `0x${'ac'.repeat(32)}`, chainId: 987654321 };
  const view = await mount(
    <TransferSuccess
      fromLabel="Sender"
      fromAmount="1"
      fromSymbol="PAX"
      toLabel="Recipient"
      transfer={identity}
      onDone={() => {
        throw new Error('The result stays open');
      }}
    />
  );
  try {
    expect(view.query('a')).toBeNull();
    expect(view.text('[data-transfer-connection]')).toBe('Waiting for connection');
    expect(view.container.textContent).not.toContain('987654321');
  } finally {
    await view.unmount();
  }
}
test(
  transfer_without_a_network_explorer_hides_the_explorer_control.name,
  transfer_without_a_network_explorer_hides_the_explorer_control
);

async function transfer_result_shows_fee_status_hash_and_pending_explorer_actions() {
  const identity = { hash: `0x${'ab'.repeat(32)}`, chainId: 125 };
  for (const completed of [false, true]) {
    const observation = completed
      ? {
          ...submittedTransfer(identity),
          truth: 'included' as const,
          steps: [statusLadder.fromExplorer('committed')],
        }
      : submittedTransfer(identity);
    let explored = 0;
    const closed: boolean[] = [];
    const view = await mount(
      <TransferSuccessResult
        fromLabel="Sender"
        fromAmount="1.25"
        fromSymbol="PAX"
        toLabel="Recipient"
        transfer={identity}
        observation={observation}
        networkFee="0.00021"
        error=""
        onExplorerView={() => {
          explored += 1;
        }}
        onDone={(terminal) => closed.push(terminal)}
        actionsHost={({ children }) => <section data-result-actions>{children}</section>}
      />
    );
    try {
      const rows = view.all('[data-ui="facts"] > div');
      expect(rows.map((row) => row.querySelector('dt')?.textContent)).toEqual([
        'From',
        'To',
        'Amount',
        'Network fee',
        'Status',
      ]);
      expect(rows[3].querySelector('dd')?.textContent).toBe('≈ 0.00021 PAX');
      expect(rows[4].querySelector('dd')?.textContent).toBe(
        completed ? 'Transfer completed' : 'Transfer submitted'
      );
      expect(view.text('[data-testid="transaction-hash"] span[title]')).toBe('0xabababab…abababab');
      expect(
        view.query('[data-testid="transaction-hash"] span[title]')?.getAttribute('title')
      ).toBe(identity.hash);
      expect(
        view.query('[data-testid="transaction-hash"] button')?.getAttribute('aria-label')
      ).toBe('Copy transaction hash');
      await view.click('[data-testid="transaction-hash"] a');
      expect(explored).toBe(1);
      expect(view.all('[data-result-actions] button').map((button) => button.textContent)).toEqual(
        completed ? ['Done'] : ['View in explorer', 'Close']
      );
      if (!completed) {
        await view.click('[data-result-actions] button');
        expect(explored).toBe(2);
      }
      await view.click('[data-result-actions] button:last-child');
      expect(closed).toEqual([completed]);
    } finally {
      await view.unmount();
    }
  }
}
test(
  transfer_result_shows_fee_status_hash_and_pending_explorer_actions.name,
  transfer_result_shows_fee_status_hash_and_pending_explorer_actions
);
