// @vitest-environment jsdom
import { useRef } from 'react';
import { expect, test } from 'vitest';
import { submittedTransfer } from '@paxeer/wallet';
import { mount } from '@/account/test/render';
import { getMessages } from '@/lib/locale/messages';
import { formatHumanTokenAmount } from '@/lib/locale/formatters';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { feeShortfall } from '@/widgets/send/sendEntry';
import type { FeePreview } from '@/widgets/send/sendState';
import { FeeInfoSheet, SEND_FINISH_WORDS, useFeeInfo } from '@/widgets/send/steps/FeeInfoSheet';
import {
  ReviewActions,
  ReviewFeeUnavailable,
  ReviewNotices,
  ReviewPending,
  ReviewTransferDetails,
} from '@/widgets/send/steps/ReviewStep';
import { SendFailureResult } from '@/widgets/send/steps/ResultStep';
import { TransferSuccessResult, transferExplorerNetwork } from './TransferSuccess';
import { explorerUrl } from '@/lib/security/navigation';

const RECIPIENT = '0x2222222222222222222222222222222222222222';
const TOKEN = {
  symbol: 'PAX',
  name: 'Paxeer',
  decimals: 18,
  balance: '123456789.0123',
  balanceRaw: '123456789012300000000000000',
  priceUsd: null,
};
const FEE: FeePreview = {
  amountPax: '0.00021',
  feeWei: '210000000000000',
  mode: 'auto',
  source: 'rpc',
  nonce: 7,
};

function FeeInformation() {
  const fee = useFeeInfo();
  const anchor = useRef<HTMLButtonElement>(null);
  const { t } = useLocale();
  return (
    <>
      <button data-open-fee ref={anchor} onClick={fee.open}>
        {t.send.feeInfo}
      </button>
      <FeeInfoSheet fee={FEE} onClose={fee.close} anchor={anchor} />
    </>
  );
}

async function fee_information_shows_only_network_fee_gas_limit_and_maximum_gas_price() {
  const previous = preferencesRepository.read();
  try {
    for (const locale of SUPPORTED_LOCALES) {
      preferencesRepository.write({ ...previous, language: locale });
      for (const iface of ['phone', 'desktop'] as const) {
        window.history.replaceState(null, '', '/wallet/');
        const view = await mount(
          <LocaleProvider>
            <ShellProvider interface={iface}>
              <FeeInformation />
            </ShellProvider>
          </LocaleProvider>
        );
        try {
          await view.click('[data-open-fee]');
          await view.until(
            () => document.querySelector('[role="dialog"] [data-ui="facts"]') !== null,
            'fee information'
          );
          const dialog = document.querySelector('[role="dialog"]');
          expect(dialog).not.toBeNull();
          expect(
            Array.from(dialog!.querySelectorAll('dt')).map((node) => node.textContent)
          ).toEqual([
            getMessages(locale).send.networkFee,
            SEND_FINISH_WORDS[locale].gasLimit,
            SEND_FINISH_WORDS[locale].maxFeePerGas,
          ]);
          expect(
            Array.from(dialog!.querySelectorAll('dd')).map((node) => node.textContent)
          ).toEqual([getMessages(locale).send.upTo.replace('{amount}', FEE.amountPax), '—', '—']);
          expect(dialog!.textContent).toContain(SEND_FINISH_WORDS[locale].feeBody);
          expect(dialog!.textContent).not.toMatch(/auto|rpc|nonce|Fee mode/);
        } finally {
          await view.unmount();
        }
      }
    }
  } finally {
    preferencesRepository.write(previous);
  }
}
test(
  fee_information_shows_only_network_fee_gas_limit_and_maximum_gas_price.name,
  fee_information_shows_only_network_fee_gas_limit_and_maximum_gas_price
);

async function review_uses_an_exact_grouped_amount_token_hero_and_full_copyable_address() {
  const previous = preferencesRepository.read();
  try {
    for (const locale of ['en', 'fr'] as const) {
      preferencesRepository.write({ ...previous, language: locale });
      const amount = '12345678901234567890123456789.012345';
      const view = await mount(
        <LocaleProvider>
          <ReviewTransferDetails
            amount={amount}
            token={TOKEN}
            recipient={RECIPIENT}
            recipientLabel="Savings"
          />
        </LocaleProvider>
      );
      try {
        const expected = formatHumanTokenAmount(amount, 18, locale, 'PAX');
        expect(view.query('[data-ui="fit-text"]')?.getAttribute('aria-label')).toBe(expected);
        expect(view.query('[data-ui="fit-text"]')?.classList.contains('whitespace-nowrap')).toBe(
          true
        );
        expect(view.query('[data-review-hero] .size-16')).not.toBeNull();
        expect(view.text('[data-review-address] p:last-child')).toBe(RECIPIENT);
        expect(
          view.query('[data-review-address] p:last-child')?.classList.contains('font-mono')
        ).toBe(true);
        expect(
          view.query('[data-review-address] p:last-child')?.classList.contains('break-all')
        ).toBe(true);
        expect(view.query('[data-review-address] button')?.getAttribute('aria-label')).toBe(
          getMessages(locale).send.copyAddress
        );
        expect(view.query('[data-review-address] button')?.className).toContain('size-hit');
        expect(view.text('[data-review-row]')).toContain('Savings');
      } finally {
        await view.unmount();
      }
    }
  } finally {
    preferencesRepository.write(previous);
  }
}
test(
  review_uses_an_exact_grouped_amount_token_hero_and_full_copyable_address.name,
  review_uses_an_exact_grouped_amount_token_hero_and_full_copyable_address
);

async function review_actions_match_their_accessible_names_and_keep_loading_on_both_interfaces() {
  const previous = preferencesRepository.read();
  preferencesRepository.write({ ...previous, language: 'en' });
  try {
    for (const iface of ['phone', 'desktop'] as const) {
      for (const submitting of [false, true]) {
        let cancelled = 0;
        let confirmed = 0;
        const view = await mount(
          <LocaleProvider>
            <ShellProvider interface={iface}>
              {submitting && (
                <ReviewPending
                  label="Sending 1 PAX"
                  message={getMessages('en').send.pendingMessage}
                />
              )}
              <ReviewActions
                submitting={submitting}
                shortfall={false}
                status="ready"
                onCancel={() => {
                  cancelled += 1;
                }}
                onConfirm={() => {
                  confirmed += 1;
                }}
              />
            </ShellProvider>
          </LocaleProvider>
        );
        try {
          const buttons = view.all<HTMLButtonElement>('[data-shell-pinned] button');
          expect(buttons.map((button) => button.textContent)).toEqual(['Cancel', 'Confirm send']);
          expect(buttons[1].getAttribute('aria-label')).toBe(buttons[1].textContent);
          expect(buttons.map((button) => button.disabled)).toEqual([submitting, submitting]);
          expect(buttons[1].getAttribute('aria-busy')).toBe(submitting ? 'true' : null);
          if (submitting) {
            expect(
              view.query('[data-send-phase="pending"] [data-ui="spinner"]')?.getAttribute('style')
            ).toContain('width: 40px');
            expect(view.text('[data-send-phase="pending"]')).toContain('Sending 1 PAX');
          }
          await view.click('[data-shell-pinned] button:first-child');
          await view.click('[data-shell-pinned] button:last-child');
          expect(cancelled).toBe(submitting ? 0 : 1);
          expect(confirmed).toBe(submitting ? 0 : 1);
        } finally {
          await view.unmount();
        }
      }
    }
  } finally {
    preferencesRepository.write(previous);
  }
}
test(
  review_actions_match_their_accessible_names_and_keep_loading_on_both_interfaces.name,
  review_actions_match_their_accessible_names_and_keep_loading_on_both_interfaces
);

async function review_funds_shortfall_has_one_error_with_needed_and_available_figures() {
  const previous = preferencesRepository.read();
  preferencesRepository.write({ ...previous, language: 'en' });
  const shortfall = feeShortfall({
    feeWei: FEE.feeWei,
    paxBalanceRaw: '1000000000000000000',
    sendsPax: true,
    amount: '1',
  });
  expect(shortfall).not.toBeNull();
  const view = await mount(
    <LocaleProvider>
      <ReviewNotices
        shortfall={shortfall}
        rejected
        status="ready"
        onUnlock={() => {
          throw new Error('The wallet is ready');
        }}
      />
    </LocaleProvider>
  );
  try {
    expect(view.all('[data-ui="notice"]')).toHaveLength(1);
    expect(view.query('[data-ui="notice"]')?.getAttribute('data-tone')).toBe('error');
    expect(view.text('[data-ui="notice"]')).toBe(
      `Not enough PAXNeeded ${shortfall!.needed} PAX · Available ${shortfall!.available} PAX`
    );
  } finally {
    await view.unmount();
    preferencesRepository.write(previous);
  }
}
test(
  review_funds_shortfall_has_one_error_with_needed_and_available_figures.name,
  review_funds_shortfall_has_one_error_with_needed_and_available_figures
);

async function send_review_and_result_wording_follow_the_selected_locale() {
  const previous = preferencesRepository.read();
  try {
    for (const locale of SUPPORTED_LOCALES.filter(
      (value): value is Exclude<Locale, 'en'> => value !== 'en'
    )) {
      preferencesRepository.write({ ...previous, language: locale });
      const identity = { hash: `0x${'ab'.repeat(32)}`, chainId: 125 };
      const observation = {
        ...submittedTransfer(identity),
        truth: 'replaced' as const,
        replacementHash: `0x${'cd'.repeat(32)}`,
        lastVerified: { blockNumber: 42, blockHash: `0x${'ef'.repeat(32)}`, steps: [] },
      };
      const view = await mount(
        <LocaleProvider>
          <ReviewTransferDetails amount="1.25" token={TOKEN} recipient={RECIPIENT} />
          <ReviewFeeUnavailable />
          <ReviewActions
            submitting={false}
            shortfall={false}
            status="ready"
            onCancel={() => {}}
            onConfirm={() => {}}
          />
          <TransferSuccessResult
            fromLabel="Savings"
            fromAmount="1.25"
            fromSymbol="PAX"
            toLabel={RECIPIENT}
            transfer={identity}
            observation={observation}
            error=""
            locale={locale}
            waitingForConnection
            onDone={() => {}}
          />
        </LocaleProvider>
      );
      try {
        const text = view.container.textContent ?? '';
        expect(text).toContain(SEND_FINISH_WORDS[locale].feeUnavailableTitle);
        expect(text).toContain(SEND_FINISH_WORDS[locale].feeUnavailableBody);
        expect(text).toContain(getMessages(locale).send.resultReplaced);
        expect(text).toContain(getMessages(locale).send.waitingConnection);
        expect(view.query('[data-transfer-hash]')?.getAttribute('aria-label')).not.toBe(
          'Transfer status'
        );
        expect(view.text('[data-retained-evidence]')).toContain('42');
        expect(text).not.toMatch(
          /Network fee|Fee unavailable|Confirm send|Recipient address|Copy address|Replaced by|Saved evidence|Submitted|Receipted|Committed|Transfer status|Success/
        );
        expect(view.query('[data-review-address] button')?.getAttribute('aria-label')).toBe(
          getMessages(locale).send.copyAddress
        );
      } finally {
        await view.unmount();
      }
    }
  } finally {
    preferencesRepository.write(previous);
  }
}
test(
  send_review_and_result_wording_follow_the_selected_locale.name,
  send_review_and_result_wording_follow_the_selected_locale
);

async function failed_send_pins_a_full_width_pair_of_actions() {
  const view = await mount(
    <LocaleProvider>
      <ShellProvider interface="desktop">
        <SendFailureResult
          failure="network unreachable"
          amount="1"
          symbol="PAX"
          recipient={RECIPIENT}
          desktop
          onClose={() => {}}
          onRetry={() => {}}
        />
      </ShellProvider>
    </LocaleProvider>
  );
  try {
    const pinned = view.query('[data-shell-pinned]');
    expect(pinned?.parentElement?.className).toBe('w-full self-stretch');
    expect(pinned?.querySelector('.self-stretch')).not.toBeNull();
    expect(
      Array.from(pinned!.querySelectorAll('button')).map((button) => button.textContent)
    ).toEqual(['Close', 'Try again']);
  } finally {
    await view.unmount();
  }
}
test(
  failed_send_pins_a_full_width_pair_of_actions.name,
  failed_send_pins_a_full_width_pair_of_actions
);

function transfer_explorer_uses_the_submitted_network_and_hides_an_absent_explorer() {
  const network = transferExplorerNetwork({
    chainId: 125000001,
    rpcUrl: 'https://rpc.example',
    explorerUrl: 'https://explorer.example/chains/1',
    statusUrl: 'https://explorer.example/chains/1',
  });
  expect(network?.chainId).toBe(125000001);
  expect(explorerUrl('/tx/0x1234', network!)).toBe('https://explorer.example/chains/1/tx/0x1234');
  expect(transferExplorerNetwork(null)).toBeNull();
  expect(
    transferExplorerNetwork({
      chainId: 125000001,
      rpcUrl: 'https://rpc.example',
      explorerUrl: '',
      statusUrl: 'https://rpc.example',
    })
  ).toBeNull();
}
test(
  transfer_explorer_uses_the_submitted_network_and_hides_an_absent_explorer.name,
  transfer_explorer_uses_the_submitted_network_and_hides_an_absent_explorer
);
