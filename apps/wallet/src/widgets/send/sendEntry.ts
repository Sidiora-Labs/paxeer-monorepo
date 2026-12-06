/**
 * Pure rules of the send flow: the opening step of a prefilled entry, the recipient lists, the amount and fee
 * lines. No React here, so every rule has its own case.
 */
import { ethers } from 'ethers';
import {
  validateEvmAddress,
  validateSpendableBalance,
  validateTokenAmount,
} from '@/lib/txValidation';
import { readTokenPrecision, type SendableToken } from './useSendableTokens';

export type SendStep = 'root' | 'to' | 'to/amount' | 'to/amount/review';

/** Values a send entry carries (route parameters, a scan or a "Try again"). */
export interface SendEntryInput {
  token?: string;
  to?: string;
  amount?: string;
  chain?: string;
}

export interface SendEntryContext {
  tokens: readonly SendableToken[];
  /** Selected network. */
  activeChainId: number;
  /** Chain the wallet signs on; null while it is not ready. */
  walletChainId: number | null;
}

export interface SendEntryPlan {
  step: SendStep;
  token: SendableToken | null;
  to: string;
  amount: string;
  /** Chain mismatch: the chain id the entry was made on. */
  chainMismatch?: string;
  recipientError?: string;
  amountError?: string;
  /** Values kept for later when the step they belong to is not reached yet. */
  held: { to?: string; amount?: string };
}

export function tokenKey(token: SendableToken): string {
  return token.address ? token.address.toLowerCase() : 'pax';
}

/** Strict token match: 'pax' is the native row, an address must be held. Unknown → null. */
export function matchEntryToken(
  tokens: readonly SendableToken[],
  token: string | undefined
): SendableToken | null {
  if (!token) return null;
  const wanted = token.toLowerCase();
  if (wanted === 'pax') return tokens.find((candidate) => !candidate.address) ?? null;
  return tokens.find((candidate) => candidate.address?.toLowerCase() === wanted) ?? null;
}

/** Ordinary entries need only tokens; an explicit chain also needs the wallet's chain answer. */
export function canPlanSendEntry(
  input: SendEntryInput,
  context: SendEntryContext,
  tokensLoading: boolean
): boolean {
  if (input.chain !== undefined && context.walletChainId === null) return false;
  return !tokensLoading || matchEntryToken(context.tokens, input.token) !== null;
}

function failure(error: unknown): string {
  return error instanceof Error ? error.message : 'Invalid transaction';
}

/** The first problem of an amount, exactly as the form reports it, or null when it can be sent. */
export function amountProblem(amount: string, token: SendableToken | null): string | null {
  if (!token) return 'Select a token to send.';
  const decimals = readTokenPrecision(token.decimals);
  if (decimals === null) return 'Token precision is unavailable.';
  try {
    validateSpendableBalance(validateTokenAmount(amount, decimals), token.balanceRaw);
    return null;
  } catch (error) {
    return failure(error);
  }
}

/** Validates the entry in the order chain → token → to → amount and names the step it opens on. */
export function planSendEntry(input: SendEntryInput, context: SendEntryContext): SendEntryPlan {
  if (
    input.chain !== undefined &&
    (Number(input.chain) !== context.activeChainId || Number(input.chain) !== context.walletChainId)
  ) {
    return {
      step: 'root',
      token: null,
      to: '',
      amount: '',
      chainMismatch: input.chain,
      held: { to: input.to, amount: input.amount },
    };
  }
  const token = matchEntryToken(context.tokens, input.token);
  if (!token) return { step: 'root', token: null, to: '', amount: '', held: { to: input.to, amount: input.amount } };
  return continueEntry(token, { to: input.to, amount: input.amount });
}

/** After a token is known: the first step still missing a valid value. */
export function continueEntry(
  token: SendableToken,
  held: { to?: string; amount?: string }
): SendEntryPlan {
  const to = held.to ?? '';
  const amount = held.amount ?? '';
  if (!to) return { step: 'to', token, to: '', amount, held: { amount: held.amount } };
  let recipient: string;
  try {
    recipient = validateEvmAddress(to).toLowerCase();
  } catch (error) {
    return { step: 'to', token, to, amount, recipientError: failure(error), held: { amount: held.amount } };
  }
  if (!amount) return { step: 'to/amount', token, to: recipient, amount: '', held: {} };
  const problem = amountProblem(amount, token);
  if (problem) return { step: 'to/amount', token, to: recipient, amount, amountError: problem, held: {} };
  return { step: 'to/amount/review', token, to: recipient, amount, held: {} };
}

/** The pages to push from the root to reach a step (the history of a cold entry). */
export function pagesTo(step: SendStep): string[] {
  if (step === 'root') return [];
  if (step === 'to') return ['to'];
  if (step === 'to/amount') return ['to', 'to/amount'];
  return ['to', 'to/amount', 'to/amount/review'];
}

/** 6…4 short form of an address. */
export function shortAddress(address: string): string {
  if (address.length <= 13) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** "name (0x12ab...cdef)" or the short form alone. */
export function recipientDisplay(address: string, label?: string | null): string {
  const short = shortAddress(address);
  return label ? `${label} (${short})` : short;
}

/** Tokens filtered by symbol, name or a contract-address prefix, case-insensitive. */
export function filterTokens(tokens: readonly SendableToken[], query: string): SendableToken[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [...tokens];
  return tokens.filter(
    (token) =>
      token.symbol.toLowerCase().includes(wanted) ||
      token.name.toLowerCase().includes(wanted) ||
      (token.address?.toLowerCase().startsWith(wanted) ?? false)
  );
}

export interface RecipientEntry {
  address: string;
  name: string;
  kind: 'account' | 'recent' | 'contact';
  initials: string;
}

export interface RecipientSections {
  accounts: RecipientEntry[];
  recent: RecipientEntry[];
  contacts: RecipientEntry[];
}

function initialOf(text: string | undefined): string {
  const first = text?.trim().charAt(0) ?? '';
  return first ? first.toUpperCase() : '#';
}

/** Own accounts, recent recipients and contacts, de-duplicated in that order and filtered by the field text. */
export function recipientSections(
  input: {
    accounts: readonly { address: string; name?: string }[];
    activeAddress?: string;
    recent: readonly { address: string; label?: string }[];
    contacts: readonly { address: string; name: string }[];
  },
  query: string
): RecipientSections {
  const seen = new Set<string>();
  const take = (address: string) => {
    const key = address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  if (input.activeAddress) seen.add(input.activeAddress.toLowerCase());
  const accounts = input.accounts
    .filter((account) => take(account.address))
    .map<RecipientEntry>((account) => ({
      address: account.address,
      name: account.name || 'Account',
      kind: 'account',
      initials: initialOf(account.name),
    }));
  const recent = input.recent
    .filter((entry) => take(entry.address))
    .map<RecipientEntry>((entry) => ({
      address: entry.address,
      name: entry.label || shortAddress(entry.address),
      kind: 'recent',
      initials: initialOf(entry.label),
    }));
  const contacts = input.contacts
    .filter((contact) => take(contact.address))
    .map<RecipientEntry>((contact) => ({
      address: contact.address,
      name: contact.name,
      kind: 'contact',
      initials: initialOf(contact.name),
    }));
  const wanted = query.trim().toLowerCase();
  const keep = (entry: RecipientEntry) =>
    !wanted || entry.name.toLowerCase().includes(wanted) || entry.address.toLowerCase().includes(wanted);
  return {
    accounts: accounts.filter(keep),
    recent: recent.filter(keep),
    contacts: contacts.filter(keep),
  };
}

/** USD value of an amount in token units; null when there is no price or the amount is not a number. */
export function fiatValue(amount: string, priceUsd: string | null | undefined): number | null {
  if (!priceUsd) return null;
  const price = Number(priceUsd);
  const units = Number(amount || '0');
  if (!Number.isFinite(price) || !Number.isFinite(units)) return null;
  return units * price;
}

/** The chip whose portion equals the amount, if any (25, 50, 75 or 100). */
export function selectedPortion(amount: string, token: SendableToken | null): number | null {
  if (!token || !amount || readTokenPrecision(token.decimals) === null) return null;
  try {
    const raw = ethers.parseUnits(amount.trim(), token.decimals);
    const balance = BigInt(token.balanceRaw || '0');
    if (balance === 0n || raw === 0n) return null;
    for (const pct of [25, 50, 75, 100]) {
      if ((balance * BigInt(pct)) / 100n === raw) return pct;
    }
  } catch {
    return null;
  }
  return null;
}

export interface FeeShortfall {
  needed: string;
  available: string;
}

function paxFigure(value: bigint): string {
  return Number(ethers.formatEther(value < 0n ? 0n : value)).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
}

/**
 * The PAX left for the fee (the PAX balance, less the amount when PAX is sent) against the estimated fee.
 * Returns null when the fee is covered or cannot be compared.
 */
export function feeShortfall(input: {
  feeWei: string | null;
  paxBalanceRaw: string | null;
  sendsPax: boolean;
  amount: string;
}): FeeShortfall | null {
  if (!input.feeWei || input.paxBalanceRaw === null) return null;
  try {
    const fee = BigInt(input.feeWei);
    let left = BigInt(input.paxBalanceRaw || '0');
    if (input.sendsPax) left -= ethers.parseEther(input.amount.trim() || '0');
    if (left >= fee) return null;
    return { needed: paxFigure(fee), available: paxFigure(left) };
  } catch {
    return null;
  }
}

/** A refusal by the signer: provider code 4001, the rejected-request error, or a refusal message. */
export function isRejection(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: unknown; name?: unknown; message?: unknown };
  if (value.code === 4001) return true;
  if (value.name === 'UserRejectedRequestError') return true;
  return typeof value.message === 'string' && /rejected|denied/i.test(value.message);
}

/** Fills `{name}` slots of a wording string. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}
