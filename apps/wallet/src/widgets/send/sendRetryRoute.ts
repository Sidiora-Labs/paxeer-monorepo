/**
 * Builder of the prefilled send entry (`?screen=send&token&to&amount&chain`), used by "Try again" on a failed
 * send. It lives here because `domains/shell` is not part of the send view's paths; the transaction detail and
 * activity views import it from this file.
 */
import type { SheetRoute } from '@/domains/shell';

export interface RetryableTransfer {
  chainId: number;
  recipient: string;
  amount: string;
  intent?: { tokenAddress?: string | null };
  /** Contract address of the token sent; absent or null for native PAX. */
  tokenAddress?: string | null;
}

export type SendRetryRoute = Extract<SheetRoute, { name: 'send' }>;

/** Amount in the URL grammar `^\d+(\.\d+)?$`; returns undefined when the value cannot be written. */
function urlAmount(value: string): string | undefined {
  let amount = value.trim();
  if (amount.startsWith('.')) amount = `0${amount}`;
  if (amount.endsWith('.')) amount = amount.slice(0, -1);
  return /^\d+(\.\d+)?$/.test(amount) ? amount : undefined;
}

export function sendRetryRoute(transfer: RetryableTransfer): SendRetryRoute {
  const contract = transfer.tokenAddress ?? transfer.intent?.tokenAddress ?? null;
  const amount = urlAmount(transfer.amount);
  return {
    name: 'send',
    token: contract ? contract.toLowerCase() : 'pax',
    to: transfer.recipient.toLowerCase(),
    ...(amount ? { amount } : {}),
    chain: String(transfer.chainId),
  };
}
