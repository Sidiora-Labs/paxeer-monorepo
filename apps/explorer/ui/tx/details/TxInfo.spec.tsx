// @vitest-environment jsdom

import { act } from '@testing-library/react';
import React from 'react';

import { describe, expect, it, test } from 'vitest';

import { answer, transaction as base, render, requests, TxInfo } from './signatureTestFixture';

const SUMMARY_ROWS = '[data-tx-info] dl';

const labels = (container: HTMLElement, scope: string) =>
  Array.from(container.querySelectorAll(`${ scope } dt, ${ scope } [data-detailed-info-label]`))
    .map((item) => item.textContent?.replace(/^\?|:$/g, ''));

test('tx_info_shows_sequencer_signature_row', async() => {
  const { container, findByText } = render(<TxInfo data={ base } isLoading={ false }/>);

  act(() => (container.querySelector('[data-toggle]') as HTMLButtonElement).click());
  expect(await findByText('Sequencer signature', {}, { timeout: 10000 })).toBeDefined();
  expect(await findByText(`Key id: ${ answer.receipt_key.key_id }`)).toBeDefined();
  const signature = await findByText(answer.signature);
  expect(signature.parentElement?.querySelector('[data-rung="receipted"]')?.textContent).toBe('Receipted');
  expect(labels(container, SUMMARY_ROWS).slice(0, 4))
    .toEqual([ 'Transaction hash', 'Status and method', 'Block', 'Timestamp' ]);
  expect(requests.filter((path) => path?.endsWith('/signature')))
    .toEqual([ `/api/v2/transactions/${ base.hash }/signature` ]);
});

describe('TxInfo', () => {

  it('explains a pending trace on a failed transaction', () => {
    const data = { ...base, status: 'error' as const, result: 'awaiting_internal_transactions', revert_reason: null };
    const { container } = render(<TxInfo data={ data } isLoading={ false }/>);

    expect(container.textContent).toContain('Waiting for internal transaction details.');
  });

  it('puts the detail card before the more details expander', () => {
    const { container } = render(<TxInfo data={ base } isLoading={ false }/>);

    const groups = container.querySelectorAll(SUMMARY_ROWS);
    expect(groups.length).toBeGreaterThanOrEqual(3);
    expect(groups[0].compareDocumentPosition(container.querySelector('[data-scan-expander]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('orders the overview rows from the hash down to the gas price', () => {
    const { container } = render(<TxInfo data={ base } isLoading={ false }/>);

    const expected = [ 'Transaction hash', 'Status and method', 'Block', 'Timestamp', 'From', 'To', 'Value', 'Transaction fee', 'Gas price' ];

    expect(labels(container, SUMMARY_ROWS)
      .filter((label) => expected.includes(label ?? ''))).toEqual(expected);
  });

  it('carries the hash with its copy control and the method beside the status', () => {
    const { container } = render(<TxInfo data={ base } isLoading={ false }/>);

    const rows = container.querySelectorAll(`${ SUMMARY_ROWS } dd`);

    expect(rows[0].querySelector('[aria-label="copy"]')).not.toBeNull();
    expect(rows[1].textContent).toContain(base.method);
  });

  it('shows the confirmations as a chip on the block row', () => {
    const { container } = render(<TxInfo data={ base } isLoading={ false }/>);

    expect(container.querySelector('[data-block-confirmations]')?.textContent)
      .toBe(`${ base.confirmations } Block Confirmations`);
  });

  it('offers the timestamp together with its zone control', () => {
    const { container } = render(<TxInfo data={ base } isLoading={ false }/>);

    const timestampRow = Array.from(container.querySelectorAll(`${ SUMMARY_ROWS } dd`))[3];

    expect(timestampRow.querySelector('button')).not.toBeNull();
  });

  it('marks a verified recipient contract', () => {
    const verified = { ...base, to: { ...base.to!, is_contract: true, is_verified: true } };
    const { container } = render(<TxInfo data={ verified } isLoading={ false }/>);

    expect(container.querySelector('[data-verified-mark]')).not.toBeNull();
  });

  it('leaves the mark off an unverified recipient contract', () => {
    const unverified = { ...base, to: { ...base.to!, is_contract: true, is_verified: false } };
    const { container } = render(<TxInfo data={ unverified } isLoading={ false }/>);

    expect(container.querySelector('[data-verified-mark]')).toBeNull();
  });

  it('keeps the gas usage, nonce and raw input out of the overview until the expander is opened', () => {
    const { container } = render(<TxInfo data={ base } isLoading={ false }/>);

    const expander = container.querySelector('[data-scan-expander]') as HTMLElement;

    expect(expander.getAttribute('data-open')).toBe('false');
    expect(expander.querySelector('[data-content]')).toBeNull();

    act(() => {
      (expander.querySelector('[data-toggle]') as HTMLElement).click();
    });

    expect(expander.getAttribute('data-open')).toBe('true');
    expect(labels(container, '[data-scan-expander]')).toEqual(expect.arrayContaining([ 'Gas usage & limit by txn', 'Other', 'Raw input' ]));
  });
});
