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

test('accepted broadcast records one audit and signature row with or without a daily reservation', async () => {
  for (const dailyLimit of [true, false]) {
    const result = await assertWalletSendAfterReceiptFaults(
      ['refused', 'refused', 'refused'],
      { dailyLimit }
    );
    expect(result.status).toBe(202);
    expect(result.methods.filter((method) => method === 'eth_sendRawTransaction')).toHaveLength(1);
    expect(result.auditRows).toHaveLength(1);
    expect(result.auditRows[0]).toMatchObject({
      decision: 'broadcast',
      reason_code: 'sequencer_receipt_unavailable',
    });
    expect(result.signatureRows).toHaveLength(1);
    expect(result.signatureRows[0]?.ip).toBeTruthy();
    expect(result.signatureRows[0]?.user_agent).toBeTruthy();
  }
});


test('value zero held records one signature row with request evidence', async () => {
  const result = await assertWalletSendAfterReceiptFaults([], {
    dailyLimit: false,
    broadcastFault: 'held',
  });
  expect(result.status).toBe(202);
  expect(result.signatureRows).toHaveLength(1);
  expect(result.signatureRows[0]).toMatchObject({
    tx_hash: result.body.tx_hash,
    value_wei: '0',
    ip: expect.any(String),
    user_agent: expect.any(String),
  });
});

test('value zero unknown outcome records one signature row with request evidence', async () => {
  const result = await assertWalletSendAfterReceiptFaults([], {
    dailyLimit: false,
    broadcastFault: 'unknown',
  });
  expect(result.status).toBe(202);
  expect(result.body).toMatchObject({ error: 'outcome_unknown' });
  expect(result.signatureRows).toHaveLength(1);
  expect(result.signatureRows[0]).toMatchObject({
    tx_hash: result.body.tx_hash,
    value_wei: '0',
    ip: expect.any(String),
    user_agent: expect.any(String),
  });
});

test('value zero accepted records one signature row with request evidence', async () => {
  const result = await assertWalletSendAfterReceiptFaults([], { dailyLimit: false });
  expect(result.status).toBe(200);
  expect(result.signatureRows).toHaveLength(1);
  expect(result.signatureRows[0]).toMatchObject({
    tx_hash: result.body.tx_hash,
    value_wei: '0',
    ip: expect.any(String),
    user_agent: expect.any(String),
  });
});

test('value send held records one daily reservation and counts its amount once', async () => {
  const result = await assertWalletSendAfterReceiptFaults([], { broadcastFault: 'held' });
  expect(result.status).toBe(202);
  expect(result.signatureRows).toHaveLength(1);
  expect(result.signatureRows[0]).toMatchObject({
    tx_hash: result.body.tx_hash,
    ip: expect.any(String),
    user_agent: expect.any(String),
  });
  expect(BigInt(result.signatureRows[0]!.value_wei!)).toBeGreaterThan(0n);
});
