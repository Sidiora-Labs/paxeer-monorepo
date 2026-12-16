/**
 * Words of the surface pages for the outcome codes of their hooks (English). They move into the message
 * catalogue in a later step; until then this file is their only source. A page never shows a raw code: a known
 * code has its words here, an unknown one shows the generic failure, and a cancellation by the user shows nothing.
 */

export const SURFACE_WORDS = {
  bridge: {
    unavailable: 'Bridging is currently unavailable.',
  },
  failure: {
    generic: 'This did not go through. Try again.',
    form: 'This could not be prepared. Check the fields and try again.',
    field: 'This value cannot be used.',
  },
  field: {
    wholeNumber: 'Enter a whole number.',
    tooLarge: 'This number is too large.',
    amountPrecision: 'Enter an amount with no more decimals than the asset has.',
    decimals: 'Enter a number from 0 to 255.',
    deadline: 'Enter a whole number of minutes above zero.',
    deadlineRange: 'This deadline is too far away.',
    price: 'Enter a price above zero with at most 15 decimals.',
    positive: 'Enter an amount above zero.',
    settlement: 'This address is not the room’s settlement account.',
  },
  fee: {
    setSidDenom: 'Set SID as the fee token first.',
    clearDenom: 'Clear the fee token preference first.',
    embeddedOnly: 'SID sponsored fees need the embedded wallet. Sign in with the embedded wallet or pay gas in PAX.',
    sessionChanged: 'The wallet session changed. Ask for a new quote.',
    constructionChanged: 'The transaction changed after the quote. Ask for a new quote.',
    expired: 'The quote expired. Ask for a new quote.',
    consentRefused: 'The gas station refused the consent.',
    accountRefused: 'The gas station does not accept this account.',
    quoteRequired: 'Ask for a quote first.',
    stationUnavailable: 'The gas station is unavailable. Try again later.',
    stationUnset: 'SID sponsored fees are not set up on this network.',
    pending: 'A sponsored transaction is still pending.',
    statusUnknown: 'The gas station has not said whether the transaction was sent. Refresh the station status.',
    estimateFailed: 'The gas could not be estimated.',
    denomUnknown: 'The fee token could not be read.',
  },
  phase: {
    idle: 'Not requested',
    quoting: 'Quoting…',
    quoted: 'Quoted',
    approved: 'Approved',
    signing: 'Signing…',
    submitted: 'Submitted',
    recovering: 'Checking…',
    confirmed: 'Confirmed',
    reverted: 'Reverted',
    cancelled: 'Not requested',
    unknown: 'Unknown',
    refused: 'Refused',
  },
  read: {
    generic: 'This could not be read. Try again.',
    consensus: 'The network has not agreed on these caps yet.',
  },
  send: {
    connect: 'Connect the wallet first.',
    rejected: 'You declined the request in the wallet.',
  },
} as const;

/** Codes that are a cancellation by the user: no message. */
const CANCELLED = new Set(['cancelled:consent']);

const FEE_CODES: Readonly<Record<string, string>> = {
  'refused:safe_first_delegation': SURFACE_WORDS.fee.embeddedOnly,
  'refused:session_changed': SURFACE_WORDS.fee.sessionChanged,
  'refused:construction_changed': SURFACE_WORDS.fee.constructionChanged,
  'expired_quote:deadline': SURFACE_WORDS.fee.expired,
  'refused:consent': SURFACE_WORDS.fee.consentRefused,
  'refused:did': SURFACE_WORDS.fee.accountRefused,
  'refused:quote_required': SURFACE_WORDS.fee.quoteRequired,
  'unavailable:provider': SURFACE_WORDS.fee.stationUnavailable,
  'unavailable:station_configuration': SURFACE_WORDS.fee.stationUnset,
  'unavailable:submission_pending': SURFACE_WORDS.fee.pending,
  submission_status_unknown: SURFACE_WORDS.fee.statusUnknown,
  'clear the fee token preference first': SURFACE_WORDS.fee.clearDenom,
};

/** Words for a fee outcome code; null for a cancellation by the user. */
export function feeOutcomeWords(code: string): string | null {
  if (CANCELLED.has(code)) return null;
  if (/^set \S+ as the fee token first$/u.test(code)) return SURFACE_WORDS.fee.setSidDenom;
  return FEE_CODES[code] ?? SURFACE_WORDS.failure.generic;
}

export function phaseWords(phase: keyof typeof SURFACE_WORDS.phase): string {
  return SURFACE_WORDS.phase[phase] ?? SURFACE_WORDS.phase.unknown;
}

/** Words for a send failure of the module send hook. */
export function sendOutcomeWords(message: string): string | null {
  if (CANCELLED.has(message)) return null;
  if (message === 'call eth_requestAccounts first') return SURFACE_WORDS.send.connect;
  if (/user rejected|denied/iu.test(message)) return SURFACE_WORDS.send.rejected;
  return SURFACE_WORDS.failure.generic;
}

/** Words for a message the input parsers throw; the generic field wording for any other. */
export function fieldWords(message: string): string {
  if (message === 'enter a decimal id') return SURFACE_WORDS.field.wholeNumber;
  if (/^the id exceeds \d+ bits$/u.test(message)) return SURFACE_WORDS.field.tooLarge;
  if (message === 'enter an exact non-negative amount in the asset precision')
    return SURFACE_WORDS.field.amountPrecision;
  if (message === 'asset decimals must be an integer from 0 to 255') return SURFACE_WORDS.field.decimals;
  if (message === 'the deadline must be a positive whole number of minutes') return SURFACE_WORDS.field.deadline;
  if (message === 'the deadline exceeds the supported range') return SURFACE_WORDS.field.deadlineRange;
  if (message.startsWith('Enter a positive price per thousand')) return SURFACE_WORDS.field.price;
  if (message === 'Invalid inference market quantity') return SURFACE_WORDS.field.positive;
  return SURFACE_WORDS.failure.field;
}

const READ_CODES: Readonly<Record<string, string>> = {
  consensus_unavailable: SURFACE_WORDS.read.consensus,
};

/** Words for a read that did not answer: a known code, the reader's own sentence, or the generic read failure. */
export function readWords(message: string): string {
  return READ_CODES[message] ?? (/^[A-Z][^]*\.$/u.test(message) ? message : SURFACE_WORDS.read.generic);
}
