import { expect, test } from 'vitest';
import { assertWalletSendAfterReceiptFaults } from './support/wallet-send-evidence.js';

test('accepted broadcast rereads a refused receipt and returns it once', async () => {
  const result = await assertWalletSendAfterReceiptFaults(['refused']);
  expect(result.status).toBe(200);
  expect(result.methods).toEqual([
    'eth_sendRawTransaction',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
  ]);
  expect(result.body.receipt).toBeTruthy();
});

test('accepted broadcast does one receipt read when it is immediately available', async () => {
  const result = await assertWalletSendAfterReceiptFaults([]);
  expect(result.status).toBe(200);
  expect(result.methods).toEqual(['eth_sendRawTransaction', 'pax_sequencerReceipt']);
});

test('accepted broadcast never resubmits when every receipt read is refused', async () => {
  const result = await assertWalletSendAfterReceiptFaults(['refused', 'refused', 'refused']);
  expect(result.status).toBe(202);
  expect(result.body).toMatchObject({
    error: 'sequencer_receipt_unavailable',
    must_not_resubmit: true,
  });
  expect(result.methods).toEqual([
    'eth_sendRawTransaction',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
    'pax_sequencerReceipt',
  ]);
});
