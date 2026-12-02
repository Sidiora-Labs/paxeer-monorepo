// @vitest-environment jsdom

import { afterEach, expect, test } from 'vitest';
import { ZeroAddress } from 'ethers';
import { shortForm } from '@/components/ui/kit-styles';
import { addContact, deleteContact, getContactByAddress, updateContact } from '@/lib/contacts';
import { contactsRepository } from '@/platform/storage/repositories';
import { SUPPORTED_LOCALES, type Locale } from './index';
import { getMessages } from './messages';
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatRelativeTime,
  formatTime,
} from './formatters';
import { getPriorityMessages } from './priority-messages';

const sendWording = [
  'feeInfoBody',
  'sendingTo',
  'feeUnavailableTitle',
  'feeUnavailableBody',
  'contextChanged',
  'networkMismatch',
  'scanInvalid',
  'scanNetworkMismatch',
  'scanChainMismatch',
  'scanAssetsLoading',
  'scanAssetUnavailable',
  'scanPrecisionUnavailable',
  'scanInvalidFields',
  'scanConflictingAmounts',
  'scanInvalidGas',
  'scanInvalidAmount',
  'transactionFailed',
  'submittedStorageUnavailable',
  'observationStorageUnavailable',
  'account',
  'unknownToken',
  'replacedBy',
  'savedEvidence',
  'transferStatus',
  'success',
  'gasLimit',
  'maxFeePerGas',
] as const;

const swapWording = [
  'connectWallet',
  'enterAmount',
  'noRoute',
  'insufficientFees',
  'swapAnyway',
  'review',
  'slippageInvalid',
  'leg',
  'approval',
  'resultUnknown',
  'confirmed',
  'reverted',
  'pending',
  'failed',
  'fundsUnmoved',
  'fundsFeeOnly',
  'fundsPartial',
  'fundsPending',
  'errorPoolTitle',
  'errorPoolReason',
  'errorSlippageTitle',
  'errorSlippageReason',
  'errorExpiredTitle',
  'errorExpiredReason',
  'errorRouteTitle',
  'errorRouteReason',
  'errorStablecoinTitle',
  'errorStablecoinReason',
  'errorAmountTitle',
  'errorAmountReason',
  'errorPausedTitle',
  'errorPausedReason',
  'errorTransferTitle',
  'errorTransferReason',
  'errorSafetyTitle',
  'errorSafetyReason',
  'errorStaleTitle',
  'errorStaleReason',
  'errorLiquidityTitle',
  'errorLiquidityReason',
  'errorBalanceTitle',
  'errorBalanceReason',
  'errorCancelledTitle',
  'errorCancelledReason',
  'errorSimulationTitle',
  'errorSimulationReason',
  'errorRevertedTitle',
  'errorRevertedReason',
  'errorNetworkTitle',
  'errorNetworkReason',
  'errorApprovalTitle',
  'errorApprovalReason',
  'errorQuoteTitle',
  'errorQuoteReason',
  'errorPendingTitle',
  'errorPendingReason',
  'errorUnknownReason',
  'errorTryAgain',
  'errorChangePair',
  'errorSmallerAmount',
  'errorCheckBalance',
  'errorCheckConnection',
  'errorWaitConfirmation',
  'errorUseStablecoin',
] as const;

const activityWording = [
  'today',
  'yesterday',
  'earlier',
  'justNow',
  'minutesAgo',
  'lastUpdated',
  'loadFailed',
  'noWalletTransfer',
  'tokenTransferCount',
  'tokenTransferOne',
] as const;

const contactsWording = [
  'deleteTitle',
  'deleteConfirm',
  'noChanges',
  'contactAdded',
  'contactUpdated',
  'contactDeleted',
] as const;

function expectTranslated<K extends string>(
  locale: Locale,
  english: Readonly<Record<K, string>>,
  messages: Readonly<Record<K, string>>,
  keys: readonly K[]
) {
  for (const key of keys) {
    const text = messages[key];
    expect(text.trim(), `${locale}.${key}`).not.toBe('');
    expect(text.match(/\{\w+\}/g)?.sort() ?? [], `${locale}.${key}`).toEqual(
      english[key].match(/\{\w+\}/g)?.sort() ?? []
    );
    if (locale !== 'en') expect(text, `${locale}.${key}`).not.toBe(english[key]);
  }
}

afterEach(() => contactsRepository.remove());

function send_wording_explains_the_fee_without_modes_or_sources() {
  const en = getMessages('en').send;
  expect(en.feeInfoBody).toBe(
    'The network fee pays validators to include your transfer. It is estimated now and charged in PAX.'
  );
  expect(en.feeUnavailableTitle).toBe('Fee unavailable');
  expect(en.feeUnavailableBody).toBe('Network fee could not be estimated');
  for (const locale of SUPPORTED_LOCALES) {
    const send = getMessages(locale).send;
    expect(send.feeInfoBody).toContain('PAX');
    expect(send.feeInfoBody).not.toMatch(/\b(auto|rpc|nonce|mode|source)\b/i);
    expect(send.feeUnavailableBody).not.toContain(':');
  }
}

function send_steps_scanner_and_results_have_translated_wording() {
  const english = getMessages('en').send;
  for (const locale of SUPPORTED_LOCALES) {
    expectTranslated(locale, english, getMessages(locale).send, sendWording);
  }
  const es = getMessages('es').send;
  expect(es.contextChanged).toBe(
    'La billetera o la red cambió. Revisa la solicitud antes de enviar.'
  );
  expect(es.scanChainMismatch.replace('{id}', formatNumber(125, 'es'))).toBe(
    'Esta solicitud de pago es para la red 125. Cambia de red antes de escanearla de nuevo.'
  );
  expect(es.replacedBy.replace('{hash}', '…')).toBe('Sustituida por …');
  expect(es.savedEvidence.replace('{block}', formatNumber(25, 'es'))).toContain('bloque 25');
  expect(es.transferStatus).toBe('Estado de la transferencia');
  expect(es.transactionFailed).toBe('La transacción falló');
  expect(es.unknownSymbol).toBe('—');
}

function send_result_titles_are_sentence_case_in_the_catalogue() {
  const keys = [
    'resultSubmitted',
    'resultPending',
    'resultUnknown',
    'resultReplaced',
    'resultReverted',
    'resultIncluded',
  ] as const;
  const en = getMessages('en').send;
  expect(keys.map((key) => en[key])).toEqual([
    'Transfer submitted',
    'Transfer pending',
    'Transfer status unknown',
    'Transfer replaced',
    'Transfer reverted',
    'Transfer included',
  ]);
  for (const locale of SUPPORTED_LOCALES) {
    expectTranslated(locale, en, getMessages(locale).send, keys);
  }
}

function small_currency_amounts_use_the_selected_currency_and_language() {
  expect(
    getMessages('en').send.lessThan.replace('{amount}', formatCurrency(0.01, 'en', 'USD'))
  ).toBe('< $0.01');
  const es = getMessages('es').send.lessThan.replace('{amount}', formatCurrency(0.01, 'es', 'EUR'));
  expect(es).toContain('0,01');
  expect(es).toContain('€');
  expect(es).not.toContain('$');
  for (const locale of SUPPORTED_LOCALES) {
    expect(getMessages(locale).send.lessThan.match(/\{amount\}/g)).toHaveLength(1);
  }
}

function swap_buttons_legs_and_errors_follow_the_selected_language() {
  const english = getMessages('en').swap;
  for (const locale of SUPPORTED_LOCALES) {
    expectTranslated(locale, english, getMessages(locale).swap, swapWording);
  }
  const es = getMessages('es').swap;
  expect([
    es.connectWallet,
    es.enterAmount,
    es.noRoute,
    es.insufficientFees,
    es.swapAnyway,
    es.review,
  ]).toEqual([
    'Conectar billetera',
    'Introduce un importe',
    'Sin ruta',
    'No alcanza para las comisiones',
    'Intercambiar de todos modos',
    'Revisar',
  ]);
  expect(es.leg.replace('{count}', formatNumber(2, 'es'))).toBe('Paso de intercambio 2');
  expect([es.approval, es.resultUnknown, es.confirmed, es.reverted, es.pending]).toEqual([
    'Aprobación',
    'Resultado desconocido',
    'Confirmado',
    'Revertido',
    'Pendiente',
  ]);
  expect(es.slippageInvalid.replace('{min}', '0,01 %').replace('{max}', '5 %')).toBe(
    'Introduce de 0,01 % a 5 %'
  );
  expect(es.errorUnknownReason).toBe('No se pudo completar este intercambio.');
  expect(es.fundsFeeOnly).toBe(
    'Tus tokens siguen en tu billetera; solo se gastó la comisión de red.'
  );
}

function activity_day_time_and_transaction_wording_follow_the_selected_language() {
  const english = getMessages('en').activity;
  for (const locale of SUPPORTED_LOCALES) {
    expectTranslated(locale, english, getMessages(locale).activity, activityWording);
  }
  const es = getMessages('es').activity;
  expect([es.today, es.yesterday, es.earlier, es.justNow]).toEqual([
    'Hoy',
    'Ayer',
    'Antes',
    'Ahora mismo',
  ]);
  expect(es.minutesAgo.replace('{count}', formatNumber(12, 'es'))).toBe('Hace 12 min');
  expect(formatRelativeTime(-12, 'es', 'minute')).toBe('hace 12 minutos');
  const date = new Date(Date.UTC(2026, 0, 1, 3));
  const displayedDate = formatDate(date, 'es', { timeZone: 'UTC', timeStyle: 'short' });
  expect(displayedDate).toContain('ene');
  expect(displayedDate).toContain('3:00');
  expect(displayedDate).not.toMatch(/Jan| at |AM/);
  expect(es.lastUpdated.replace('{time}', formatTime(date, 'es'))).toContain(
    'Última actualización:'
  );
  expect(es.loadFailed).toBe('No se pudo cargar esta transacción.');
  expect(es.noWalletTransfer).toBe('Sin transferencia de la billetera');
  expect(es.tokenTransferCount.replace('{count}', '2')).toBe('2 transferencias de tokens');
  expect(es.tokenTransferOne.replace('{count}', '1')).toBe('1 transferencia de tokens');
  for (const locale of SUPPORTED_LOCALES) {
    const activity = getMessages(locale).activity;
    expect(activity.amountUnavailable).toBe('—');
    expect(activity.amountUnavailable).not.toMatch(/\d|raw|precision/i);
    expect(activity.gasUnits.match(/\{count\}/g)).toHaveLength(1);
    expect(
      activity.lessThan.replace(
        '{amount}',
        formatNumber(0.00001, locale, { maximumFractionDigits: 5 })
      )
    ).toContain(formatNumber(0.00001, locale, { maximumFractionDigits: 5 }));
  }
}

function matching_contact_wording_names_the_recipient_without_a_colon() {
  const saved = addContact('  Ada  ', ZeroAddress);
  const matched = getContactByAddress(saved.address.toUpperCase());
  expect(matched?.name).toBe('Ada');
  expect(getMessages('en').send.sendingTo.replace('{name}', matched!.name)).toBe('Sending to Ada');
  expect(getMessages('es').send.sendingTo.replace('{name}', matched!.name)).toBe('Enviando a Ada');
  for (const locale of SUPPORTED_LOCALES) {
    expect(getMessages(locale).send.sendingTo).not.toContain(':');
  }
}

function contact_messages_name_the_contact_and_use_whole_sentences() {
  const saved = addContact('  Ada  ', ZeroAddress);
  const en = getMessages('en').contacts;
  expect(en.contactAdded.replace('{name}', saved.name)).toBe('Ada added');
  const updated = updateContact(saved.id, { name: '  Ada Lovelace  ' });
  expect(en.contactUpdated.replace('{name}', updated.name)).toBe('Ada Lovelace updated');
  expect(en.deleteTitle.replace('{name}', updated.name)).toBe('Delete Ada Lovelace?');
  expect(en.deleteConfirm.replace('{address}', shortForm(updated.address))).toBe(
    `${shortForm(updated.address)}. The contact leaves your address book. Nothing is sent and no funds move.`
  );
  deleteContact(updated.id);
  expect(getContactByAddress(updated.address)).toBeUndefined();
  expect(en.contactDeleted.replace('{name}', updated.name)).toBe('Ada Lovelace deleted');
  expect(en.noChanges).toBe('No changes');
  for (const locale of SUPPORTED_LOCALES) {
    expectTranslated(locale, en, getMessages(locale).contacts, contactsWording);
  }
  expect(getMessages('es').contacts.contactAdded.replace('{name}', saved.name)).toBe(
    'Se añadió a Ada'
  );
}

function english_catalogue_uses_sentence_case_and_preserves_product_and_control_names() {
  const productsAndControls =
    /Paxeer Wallet|Paxeer Network|Paxeer|Add to Home Screen|Share|Safari|Gwei|Launchpad/g;
  const en = getMessages('en');
  for (const [section, messages] of Object.entries(en)) {
    for (const [key, text] of Object.entries(messages)) {
      if (typeof text !== 'string') {
        throw new TypeError(`${section}.${key} must be a message string`);
      }
      for (const sentence of text.replace(productsAndControls, 'name').split(/(?<=[.!?])\s+/)) {
        const body = sentence.replace(/^\W*[A-Za-z]+\b/, '');
        expect(body.match(/\b[A-Z][a-z]+\b/g) ?? [], `${section}.${key}: ${text}`).toEqual([]);
      }
    }
  }
  expect(en.settings.lockWallet).toBe('Lock wallet');
  expect(en.onboarding.codeTitle).toBe('Check your inbox');
  expect(en.onboarding.installStepShare).toBe('Tap Share');
  expect(en.onboarding.installStepAdd).toBe('Add to Home Screen');
  for (const key of [
    'addAccount',
    'exportRecoveryPhrase',
    'dangerZone',
    'eraseWallet',
    'walletMode',
    'addressBook',
    'freshAuth',
    'revokeAll',
  ]) {
    expect(en.settings).not.toHaveProperty(key);
  }
  expect(en.account).not.toHaveProperty('switchAccount');
  for (const text of Object.values(getPriorityMessages('en'))) {
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      expect(sentence.replace(/^\W*[A-Za-z]+\b/, '').match(/\b[A-Z][a-z]+\b/g) ?? []).toEqual([]);
    }
  }
}

test(
  send_wording_explains_the_fee_without_modes_or_sources.name,
  send_wording_explains_the_fee_without_modes_or_sources
);
test(
  send_steps_scanner_and_results_have_translated_wording.name,
  send_steps_scanner_and_results_have_translated_wording
);
test(
  send_result_titles_are_sentence_case_in_the_catalogue.name,
  send_result_titles_are_sentence_case_in_the_catalogue
);
test(
  small_currency_amounts_use_the_selected_currency_and_language.name,
  small_currency_amounts_use_the_selected_currency_and_language
);
test(
  swap_buttons_legs_and_errors_follow_the_selected_language.name,
  swap_buttons_legs_and_errors_follow_the_selected_language
);
test(
  activity_day_time_and_transaction_wording_follow_the_selected_language.name,
  activity_day_time_and_transaction_wording_follow_the_selected_language
);
test(
  matching_contact_wording_names_the_recipient_without_a_colon.name,
  matching_contact_wording_names_the_recipient_without_a_colon
);
test(
  contact_messages_name_the_contact_and_use_whole_sentences.name,
  contact_messages_name_the_contact_and_use_whole_sentences
);
test(
  english_catalogue_uses_sentence_case_and_preserves_product_and_control_names.name,
  english_catalogue_uses_sentence_case_and_preserves_product_and_control_names
);
