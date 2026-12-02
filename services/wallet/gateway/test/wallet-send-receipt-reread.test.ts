import { expect, test } from 'vitest';
import { getAddress, parseTransaction } from 'viem';
import {
  assertSponsoredSubmitAfterReceiptFaults,
  assertWalletSendAfterReceiptFaults,
} from './support/wallet-send-evidence.js';
import {
  nodeReceiptCorpus,
  nodeEvidenceForTransaction,
  sponsoredBindRecording,
} from './support/node-receipts.js';

const evidence = nodeReceiptCorpus.cases.find((entry) => entry.id === 'V1-pax-transfer')!;
const transaction = parseTransaction(evidence.rawTransaction);
const unavailable = {
  tx_hash: evidence.receiptJson.txHash,
  address: getAddress(evidence.receiptJson.from),
  chain_id: transaction.chainId,
  error: 'sequencer_receipt_unavailable',
  rung: 'submitted',
  retry: 'poll_receipt',
  poll: 'eth_getTransactionReceipt',
  must_not_resubmit: true,
};

async function walletSendReturnsTheReceiptAfterOneRefusedRead() {
  const result = await assertWalletSendAfterReceiptFaults(['refused']);
  expect(result.status).toBe(200);
  expect(result.body).toEqual({
    tx_hash: evidence.receiptJson.txHash,
    address: getAddress(evidence.receiptJson.from),
    chain_id: transaction.chainId,
    rung: evidence.receiptJson.rung,
    receipt: evidence.receiptJson,
  });
  expect(result.methods).toEqual([
    'eth_sendRawTransaction',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
  ]);
}

async function walletSendAnswers202AfterEveryReadIsRefused() {
  const result = await assertWalletSendAfterReceiptFaults([
    'refused',
    'refused',
    'refused',
  ]);
  expect(result.status).toBe(202);
  expect(result.body).toEqual(unavailable);
  expect(result.methods).toEqual([
    'eth_sendRawTransaction',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
  ]);
}

async function walletSendReturnsTheReceiptAfterOneReadFailsInTransport() {
  const result = await assertWalletSendAfterReceiptFaults(['disconnected']);
  expect(result.status).toBe(200);
  expect(result.body).toEqual({
    tx_hash: evidence.receiptJson.txHash,
    address: getAddress(evidence.receiptJson.from),
    chain_id: transaction.chainId,
    rung: evidence.receiptJson.rung,
    receipt: evidence.receiptJson,
  });
  expect(result.methods).toEqual([
    'eth_sendRawTransaction',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
  ]);
}

async function walletSendAnswers202AfterOneReadWithAnotherError() {
  const result = await assertWalletSendAfterReceiptFaults(['other-error']);
  expect(result.status).toBe(202);
  expect(result.body).toEqual(unavailable);
  expect(result.methods).toEqual(['eth_sendRawTransaction', 'pax_sequencerReceipt']);
}

async function sponsoredSubmitReturnsTheReceiptAfterOneRefusedRead() {
  const result = await assertSponsoredSubmitAfterReceiptFaults(['refused']);
  const sponsored = nodeEvidenceForTransaction(
    sponsoredBindRecording.positive.rawTransaction
  );
  expect(result.status).toBe(200);
  expect(result.body.receipt).toEqual(sponsored.receiptJson);
  expect(result.body.rung).toBe(sponsored.receiptJson.rung);
  expect(result.body.tx_hash).toBe(sponsored.receiptJson.txHash);
  expect(result.submits).toBe(1);
  expect(result.paths).toEqual([
    '/station/submit',
    '/station/status',
    '/sequencer',
    '/sequencer',
  ]);
}

test(
  walletSendReturnsTheReceiptAfterOneRefusedRead,
  walletSendReturnsTheReceiptAfterOneRefusedRead
);
test(
  walletSendAnswers202AfterEveryReadIsRefused,
  walletSendAnswers202AfterEveryReadIsRefused
);
test(
  walletSendReturnsTheReceiptAfterOneReadFailsInTransport,
  walletSendReturnsTheReceiptAfterOneReadFailsInTransport
);
test(
  walletSendAnswers202AfterOneReadWithAnotherError,
  walletSendAnswers202AfterOneReadWithAnotherError
);
test(
  sponsoredSubmitReturnsTheReceiptAfterOneRefusedRead,
  sponsoredSubmitReturnsTheReceiptAfterOneRefusedRead
);
