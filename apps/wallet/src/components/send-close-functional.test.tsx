// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { submittedTransfer } from '@sidioralabs/paxeer-wallet';
import { mount } from '@/account/test/render';
import { TransferSuccessResult } from './TransferSuccess';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { getMessages } from '@/lib/locale/messages';
import { submittedTransfersRepository, type JsonValue } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { feeShortfall } from '@/widgets/send/sendEntry';
import {
  SendFailureResult,
  sendFailureMessage,
  storedTransferDetails,
} from '@/widgets/send/steps/ResultStep';
import {
  ReviewConfirmButton,
  ReviewNotices,
  shouldLeaveReview,
} from '@/widgets/send/steps/ReviewStep';
import { useFeeInfo } from '@/widgets/send/steps/FeeInfoSheet';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell } from '@/widgets/shell/useShell';

const SENDER = '0x1111111111111111111111111111111111111111';
const RECIPIENT = '0x2222222222222222222222222222222222222222';

async function stored_token_result_keeps_its_asset_amount_and_recipient_name() {
  const transfer = {
    ...submittedTransfer({
      hash: `0x${'ab'.repeat(32)}`,
      chainId: 125,
      intent: {
        sender: SENDER,
        recipient: RECIPIENT,
        tokenAddress: '0x3333333333333333333333333333333333333333',
        amountRaw: '1234567',
      },
    }).identity,
    sender: SENDER,
    recipient: RECIPIENT,
    symbol: 'USDX',
    decimals: 6,
    amount: '1.234567',
  };
  const previous = submittedTransfersRepository.read();
  try {
    submittedTransfersRepository.write({
      [`125:${SENDER}`]: JSON.parse(
        JSON.stringify({ ...transfer, recipientLabel: 'Savings' })
      ) as JsonValue,
    });
    const details = storedTransferDetails(transfer);
    expect(details).toEqual({
      amount: '1.234567',
      symbol: 'USDX',
      recipient: 'Savings (0x2222…2222)',
    });
    const view = await mount(
      <TransferSuccessResult
        fromLabel={SENDER}
        fromAmount={details.amount}
        fromSymbol={details.symbol}
        toLabel={details.recipient}
        transfer={transfer}
        observation={submittedTransfer(transfer)}
        error=""
        onDone={() => {
          throw new Error('The result stays open');
        }}
      />
    );
    try {
      expect(view.container.textContent).toContain('1.234567 USDX');
      expect(view.container.textContent).toContain('Savings (0x2222…2222)');
      expect(view.container.textContent).not.toContain(' PAX');
    } finally {
      await view.unmount();
    }
    expect(storedTransferDetails({ ...transfer, hash: `0x${'cd'.repeat(32)}` }).recipient).toBe(
      '0x2222…2222'
    );
    expect(
      storedTransferDetails({ ...transfer, symbol: 'WHOLE', decimals: 0, amount: '7' }).amount
    ).toBe('7');
  } finally {
    submittedTransfersRepository.write(previous);
  }
}
test(
  stored_token_result_keeps_its_asset_amount_and_recipient_name.name,
  stored_token_result_keeps_its_asset_amount_and_recipient_name
);

function send_failures_map_each_reason_without_exposing_provider_text() {
  const cases = [
    ['gateway request failed: 503', 'The network could not be reached. Nothing was sent.'],
    [
      'Failed to fetch https://rpc.example.invalid',
      'The network could not be reached. Nothing was sent.',
    ],
    ['Not enough PAX to pay the network fee.', 'Not enough PAX to pay the network fee.'],
    ['insufficient funds for gas * price + value', 'Not enough PAX to pay the network fee.'],
    ['nonce too low', 'The transaction order changed. Review the transfer and try again.'],
    [
      'replacement transaction underpriced',
      'The transaction order changed. Review the transfer and try again.',
    ],
    ['send_rejected: policy refused', 'The transfer could not be sent. Nothing left your wallet.'],
    [
      'unrecognized response -32602 0x1234',
      'The transfer could not be sent. Nothing left your wallet.',
    ],
  ] as const;
  for (const [raw, wanted] of cases) expect(sendFailureMessage(raw, 'en')).toBe(wanted);
  for (const locale of SUPPORTED_LOCALES) {
    for (const [raw, english] of cases) {
      const message = sendFailureMessage(raw, locale);
      expect(message).not.toMatch(/503|32602|0x1234|https:|send_rejected/);
      expect(message).not.toContain('\n');
      if (locale !== 'en') expect(message).not.toBe(english);
    }
  }
}
test(
  send_failures_map_each_reason_without_exposing_provider_text.name,
  send_failures_map_each_reason_without_exposing_provider_text
);

async function failed_send_renders_safe_wording_and_working_close_and_retry_actions() {
  for (const desktop of [false, true]) {
    let closed = 0;
    let retried = 0;
    const view = await mount(
      <LocaleProvider>
        <SendFailureResult
          failure="gateway request failed: 503"
          amount="1.25"
          symbol="USDX"
          recipient={RECIPIENT}
          desktop={desktop}
          onClose={() => {
            closed += 1;
          }}
          onRetry={() => {
            retried += 1;
          }}
        />
      </LocaleProvider>
    );
    try {
      expect(view.text('h2')).toBe('Send failed');
      expect(view.text('[role="alert"]')).toBe(
        'The network could not be reached. Nothing was sent.'
      );
      expect(view.container.textContent).not.toContain('503');
      expect(view.container.textContent).toContain('1.25 USDX');
      await view.click('button:last-child');
      expect(retried).toBe(1);
      await view.click('button:first-child');
      expect(closed).toBe(1);
    } finally {
      await view.unmount();
    }
  }
}
test(
  failed_send_renders_safe_wording_and_working_close_and_retry_actions.name,
  failed_send_renders_safe_wording_and_working_close_and_retry_actions
);

async function fee_shortfall_is_an_error_and_blocks_review_confirmation_on_both_interfaces() {
  const shortfall = feeShortfall({
    feeWei: '210000000000000',
    paxBalanceRaw: '1000000000000000000',
    sendsPax: true,
    amount: '1',
  });
  expect(shortfall).not.toBeNull();
  for (const desktop of [false, true]) {
    let confirmations = 0;
    const view = await mount(
      <LocaleProvider>
        <ReviewNotices
          shortfall={shortfall}
          rejected={false}
          status="ready"
          onUnlock={() => {
            throw new Error('Unlock was not requested');
          }}
        />
        <ReviewConfirmButton
          submitting={false}
          shortfall={Boolean(shortfall)}
          status="ready"
          desktop={desktop}
          onConfirm={() => {
            confirmations += 1;
          }}
        />
      </LocaleProvider>
    );
    try {
      expect(view.query('[data-tone="error"][role="alert"]')).not.toBeNull();
      expect(view.query<HTMLButtonElement>('button')?.disabled).toBe(true);
      expect(view.text('button')).toBe(getMessages('en').send.feeShortfallTitle);
      await view.click('button');
      expect(confirmations).toBe(0);
    } finally {
      await view.unmount();
    }
  }
}
test(
  fee_shortfall_is_an_error_and_blocks_review_confirmation_on_both_interfaces.name,
  fee_shortfall_is_an_error_and_blocks_review_confirmation_on_both_interfaces
);

async function review_keeps_locked_and_connecting_states_and_rechecks_context_when_ready() {
  for (const status of ['locked', 'connecting', 'loading'] as const) {
    expect(shouldLeaveReview(true, false, false, status)).toBe(false);
    let confirmations = 0;
    let unlocks = 0;
    const view = await mount(
      <LocaleProvider>
        <ReviewNotices
          shortfall={null}
          rejected={false}
          status={status}
          onUnlock={() => {
            unlocks += 1;
          }}
        />
        <ReviewConfirmButton
          submitting={false}
          shortfall={false}
          status={status}
          desktop={false}
          onConfirm={() => {
            confirmations += 1;
          }}
        />
      </LocaleProvider>
    );
    try {
      expect(view.query<HTMLButtonElement>('button[aria-label]')?.disabled).toBe(true);
      await view.click('button[aria-label]');
      expect(confirmations).toBe(0);
      if (status === 'locked') {
        expect(view.text('[data-ui="notice"]')).toContain('Unlock wallet');
        await view.click('[data-ui="notice-action"]');
        expect(unlocks).toBe(1);
      }
    } finally {
      await view.unmount();
    }
  }
  expect(shouldLeaveReview(true, true, false, 'ready')).toBe(false);
  expect(shouldLeaveReview(true, false, false, 'ready')).toBe(true);
  expect(shouldLeaveReview(true, false, true, 'ready')).toBe(false);
  for (const desktop of [false, true]) {
    let confirmations = 0;
    const view = await mount(
      <LocaleProvider>
        <ReviewConfirmButton
          submitting={false}
          shortfall={false}
          status="ready"
          desktop={desktop}
          onConfirm={() => {
            confirmations += 1;
          }}
        />
      </LocaleProvider>
    );
    try {
      expect(view.query<HTMLButtonElement>('button')?.disabled).toBe(false);
      await view.click('button');
      expect(confirmations).toBe(1);
    } finally {
      await view.unmount();
    }
  }
}
test(
  review_keeps_locked_and_connecting_states_and_rechecks_context_when_ready.name,
  review_keeps_locked_and_connecting_states_and_rechecks_context_when_ready
);

function FeeOverlayControls() {
  const fee = useFeeInfo();
  const shell = useShell();
  return (
    <>
      <output>{shell.location.overlay ?? 'closed'}</output>
      <button data-open onClick={fee.open}>
        Network fee
      </button>
      <button data-close onClick={fee.close}>
        Close
      </button>
    </>
  );
}

async function closing_fee_information_leaves_navigation_in_place_when_no_fee_overlay_is_open() {
  window.history.replaceState(null, '', '/wallet/');
  const view = await mount(
    <ShellProvider interface="desktop">
      <FeeOverlayControls />
    </ShellProvider>
  );
  try {
    expect(view.text('output')).toBe('closed');
    const before = window.location.href;
    await view.click('[data-close]');
    expect(window.location.href).toBe(before);
    await view.click('[data-open]');
    expect(view.text('output')).toBe('send-fee-info');
    await view.click('[data-close]');
    await view.until(() => view.text('output') === 'closed', 'fee information closed');
    expect(window.location.href).toBe(before);
    await view.click('[data-close]');
    expect(window.location.href).toBe(before);
  } finally {
    await view.unmount();
  }
}
test(
  closing_fee_information_leaves_navigation_in_place_when_no_fee_overlay_is_open.name,
  closing_fee_information_leaves_navigation_in_place_when_no_fee_overlay_is_open
);

async function ready_review_notices_do_not_show_recipient_scan_errors() {
  const view = await mount(
    <LocaleProvider>
      <ReviewNotices
        shortfall={null}
        rejected={false}
        status="ready"
        onUnlock={() => {
          throw new Error('Unlock was not requested');
        }}
      />
    </LocaleProvider>
  );
  try {
    expect(view.query('[data-ui="notice"]')).toBeNull();
  } finally {
    await view.unmount();
  }
}
test(
  ready_review_notices_do_not_show_recipient_scan_errors.name,
  ready_review_notices_do_not_show_recipient_scan_errors
);
