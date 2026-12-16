import { describe, expect, it, test } from 'vitest';
import { NATIVE_PAX } from '@/lib/swap/constants';
import { canConfirmSwapApproval } from './useSwapQuoteSelection';
import {
  checkSlippageInput,
  formatSlippage,
  impactLevel,
  presetLabel,
  SLIPPAGE_PRESETS_BPS,
  swapButtonState,
  type SwapButtonInputs,
} from './swapButtonState';

const base: SwapButtonInputs = {
  networkReady: true,
  online: true,
  hasAccount: true,
  intentOpen: false,
  amount: '1',
  unsupported: false,
  quoting: false,
  hasQuote: true,
  quoteError: '',
  overBalance: false,
  balanceLoading: false,
  feesShort: false,
  priceImpact: 0.2,
  paySymbol: 'PAX',
};

const at = (patch: Partial<SwapButtonInputs>) => swapButtonState({ ...base, ...patch });

describe('swap button state', () => {
  it.each([
    [{ networkReady: false }, 'loading', 'Getting best price', true, true],
    [{ online: false }, 'offline', "You're offline", true, false],
    [{ hasAccount: false }, 'connect', 'Connect wallet', true, false],
    [{ intentOpen: true }, 'recovery', 'Swap in progress', true, false],
    [{ amount: '' }, 'enter', 'Enter an amount', true, false],
    [{ amount: '0' }, 'enter', 'Enter an amount', true, false],
    [{ unsupported: true }, 'unsupported', 'Token not supported for swaps', true, false],
    [{ overBalance: true }, 'insufficient', 'Insufficient PAX', true, false],
    [{ quoting: true }, 'quoting', 'Getting best price', true, true],
    [{ hasQuote: false }, 'quoting', 'Getting best price', true, true],
    [{ balanceLoading: true }, 'quoting', 'Getting best price', true, true],
    [
      { hasQuote: false, quoteError: 'No routes found for this pair' },
      'no-route',
      'No route for this pair',
      true,
      false,
    ],
    [{ feesShort: true }, 'fees', 'Not enough PAX for fees', true, false],
    [{ priceImpact: 3.5 }, 'swap-anyway', 'Swap anyway', false, false],
    [{}, 'review', 'Review', false, false],
  ] as const)('%o gives %s', (patch, kind, label, disabled, loading) => {
    const state = at(patch);
    expect(state.kind).toBe(kind);
    expect(state.label).toBe(label);
    expect(state.disabled).toBe(disabled);
    expect(state.loading).toBe(loading);
    expect(state.destructive).toBe(kind === 'swap-anyway');
  });

  it('puts the offline state before an over-balance amount', () => {
    expect(at({ online: false, overBalance: true }).kind).toBe('offline');
  });

  it('grades price impact: warning above 1 %, danger above 3 %', () => {
    expect(impactLevel(null)).toBe('none');
    expect(impactLevel(1)).toBe('none');
    expect(impactLevel(1.01)).toBe('warning');
    expect(impactLevel(3)).toBe('warning');
    expect(impactLevel(3.01)).toBe('danger');
  });
});

describe('slippage', () => {
  it('offers 0.25 / 0.5 / 1 / 2 and shows the 150 default as 1.50', () => {
    expect(SLIPPAGE_PRESETS_BPS.map(presetLabel)).toEqual(['0.25%', '0.5%', '1%', '2%']);
    expect(formatSlippage(150)).toBe('1.50');
  });

  it('accepts 0.01 % to 49.99 % with low, high and very-high notices', () => {
    expect(checkSlippageInput('')).toEqual({ status: 'empty' });
    expect(checkSlippageInput('0.01')).toEqual({ status: 'ok', bps: 1, notice: 'low' });
    expect(checkSlippageInput('0.5')).toEqual({ status: 'ok', bps: 50, notice: null });
    expect(checkSlippageInput('3')).toEqual({ status: 'ok', bps: 300, notice: null });
    expect(checkSlippageInput('3.01')).toEqual({ status: 'ok', bps: 301, notice: 'high' });
    expect(checkSlippageInput('3.5')).toEqual({ status: 'ok', bps: 350, notice: 'high' });
    expect(checkSlippageInput('5')).toEqual({ status: 'ok', bps: 500, notice: 'high' });
    expect(checkSlippageInput('5.01')).toEqual({ status: 'ok', bps: 501, notice: 'very-high' });
    expect(checkSlippageInput('10')).toEqual({ status: 'ok', bps: 1000, notice: 'very-high' });
    expect(checkSlippageInput('49.99')).toEqual({ status: 'ok', bps: 4999, notice: 'very-high' });
  });

  it.each(['0', '50', '100', '-1', '1.234', 'abc', '.'])('refuses %s with the range line', (text) => {
    expect(checkSlippageInput(text)).toEqual({ status: 'invalid', message: 'Enter 0.01% to 49.99%' });
  });
});

function swap_review_waits_for_the_permission_it_displays() {
  expect(canConfirmSwapApproval({ status: 'checking' })).toBe(false);
  expect(canConfirmSwapApproval({ status: 'unavailable' })).toBe(false);
  expect(canConfirmSwapApproval({ status: 'not-required' })).toBe(true);
  expect(
    canConfirmSwapApproval({ status: 'required', token: NATIVE_PAX, amount: '1', exact: true })
  ).toBe(true);
  expect(
    canConfirmSwapApproval({ status: 'required', token: NATIVE_PAX, amount: '1', exact: false })
  ).toBe(false);
}

test(
  'swap_review_waits_for_the_permission_it_displays',
  swap_review_waits_for_the_permission_it_displays
);
