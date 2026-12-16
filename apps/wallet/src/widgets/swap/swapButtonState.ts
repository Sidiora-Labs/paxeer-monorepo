/**
 * The swap view's pinned button as one pure function of its inputs, plus the price-impact levels and the
 * slippage range shared by the swap view, its review and its slippage sheet.
 */
import { HIGH_SWAP_SLIPPAGE_BPS, MAX_CUSTOM_SWAP_SLIPPAGE_BPS } from '@/lib/txValidation';

/** Price impact above this percent shows the warning notice. */
export const IMPACT_WARNING_PCT = 1;
/** Price impact above this percent shows the danger notice and needs consent. */
export const IMPACT_DANGER_PCT = 3;

export type ImpactLevel = 'none' | 'warning' | 'danger';

export function impactLevel(impact: number | null | undefined): ImpactLevel {
  if (impact === null || impact === undefined || !Number.isFinite(impact)) return 'none';
  if (impact > IMPACT_DANGER_PCT) return 'danger';
  if (impact > IMPACT_WARNING_PCT) return 'warning';
  return 'none';
}

/** The message `useSwapQuotes` sets when the route search found nothing. */
export const NO_ROUTE_MESSAGE = 'No routes found for this pair';

export const SWAP_FORM_WORDS = {
  unavailable: 'Swap is unavailable right now',
  quoteFailed: "Couldn't get a price. Check your connection and try again.",
  updating: 'Updating price…',
  moreTokensFailed: "Couldn't load more tokens",
  heldTokensFailed: "Couldn't load your tokens",
  search: 'Search by name or symbol',
  feesUnavailable: "Couldn't estimate network fees. Try again.",
  checkingFees: 'Checking network fees',
  feesUnavailableButton: 'Network fees unavailable',
} as const;

export type SwapButtonKind =
  | 'loading'
  | 'offline'
  | 'connect'
  | 'recovery'
  | 'enter'
  | 'unsupported'
  | 'no-route'
  | 'quote-unavailable'
  | 'insufficient'
  | 'fees'
  | 'quoting'
  | 'review'
  | 'swap-anyway';

export interface SwapButtonInputs {
  /** The swap network is configured and the wallet is ready. */
  networkReady: boolean;
  online: boolean;
  hasAccount: boolean;
  /** An open intent stands in the swap journal. */
  intentOpen: boolean;
  amount: string;
  /** The receive token's decimals cannot be quoted. */
  unsupported: boolean;
  quoting: boolean;
  hasQuote: boolean;
  quoteError: string;
  overBalance: boolean;
  /** The balance read has not answered yet. */
  balanceLoading: boolean;
  /** A preflight found too little PAX for network fees. */
  feesShort: boolean;
  priceImpact: number | null;
  paySymbol: string;
}

export interface SwapButtonState {
  kind: SwapButtonKind;
  label: string;
  disabled: boolean;
  loading: boolean;
  destructive: boolean;
}

function state(
  kind: SwapButtonKind,
  label: string,
  extra: Partial<SwapButtonState> = {}
): SwapButtonState {
  return { kind, label, disabled: true, loading: false, destructive: false, ...extra };
}

export function swapButtonState(input: SwapButtonInputs): SwapButtonState {
  if (!input.networkReady) return state('loading', 'Getting best price', { loading: true });
  if (!input.online) return state('offline', "You're offline");
  if (!input.hasAccount) return state('connect', 'Connect wallet');
  if (input.intentOpen) return state('recovery', 'Swap in progress');
  const amount = Number.parseFloat(input.amount || '0');
  if (!input.amount || !Number.isFinite(amount) || amount <= 0)
    return state('enter', 'Enter an amount');
  if (input.unsupported) return state('unsupported', 'Token not supported for swaps');
  if (input.overBalance) return state('insufficient', `Insufficient ${input.paySymbol}`);
  if (input.quoteError)
    return input.quoteError === NO_ROUTE_MESSAGE
      ? state('no-route', 'No route for this pair')
      : state('quote-unavailable', 'Quote unavailable');
  if (input.feesShort) return state('fees', 'Not enough PAX for fees');
  if (input.quoting || (!input.hasQuote && !input.quoteError) || input.balanceLoading)
    return state('quoting', 'Getting best price', { loading: true });
  if (!input.hasQuote) return state('no-route', 'No route for this pair');
  if (impactLevel(input.priceImpact) === 'danger')
    return state('swap-anyway', 'Swap anyway', { disabled: false, destructive: true });
  return state('review', 'Review', { disabled: false });
}

// ── Slippage ────────────────────────────────────────────────────────────

export const SLIPPAGE_PRESETS_BPS = [25, 50, 100, 200] as const;
export const SLIPPAGE_MIN_BPS = 1;
export const SLIPPAGE_MAX_BPS = MAX_CUSTOM_SWAP_SLIPPAGE_BPS;
const SLIPPAGE_LOW_BPS = 50;
const SLIPPAGE_HIGH_BPS = 300;

export function formatSlippage(bps: number): string {
  return (bps / 100).toFixed(2);
}

/** A preset's label: "0.25%", "0.5%", "1%", "2%". */
export function presetLabel(bps: number): string {
  return `${bps / 100}%`;
}

export type SlippageCheck =
  | { status: 'empty' }
  | { status: 'invalid'; message: string }
  | { status: 'ok'; bps: number; notice: 'low' | 'high' | 'very-high' | null };

/** Reads the custom field ("1.50", "7", "") into basis points within the range 0.01 % to 49.99 %. */
export function checkSlippageInput(text: string): SlippageCheck {
  const value = text.trim();
  if (!value) return { status: 'empty' };
  if (!/^\d*\.?\d{0,2}$/.test(value) || value === '.') {
    return { status: 'invalid', message: 'Enter 0.01% to 49.99%' };
  }
  const bps = Math.round(Number.parseFloat(value) * 100);
  if (!Number.isFinite(bps) || bps < SLIPPAGE_MIN_BPS || bps > SLIPPAGE_MAX_BPS) {
    return { status: 'invalid', message: 'Enter 0.01% to 49.99%' };
  }
  return { status: 'ok', bps, notice: slippageNotice(bps) };
}

export function slippageNotice(bps: number): 'low' | 'high' | 'very-high' | null {
  if (bps < SLIPPAGE_LOW_BPS) return 'low';
  if (bps > HIGH_SWAP_SLIPPAGE_BPS) return 'very-high';
  if (bps > SLIPPAGE_HIGH_BPS) return 'high';
  return null;
}
