import { convertFromUsd, getRatesFreshness, type FiatCurrency } from '@/lib/currency';
import { preferencesRepository } from '@/platform/storage/repositories';
import { W } from './wording';

interface Decimal {
  units: bigint;
  scale: number;
}

function decimal(value: string): Decimal | null {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if (!match) return null;
  const exponent = Number(match[3] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) return null;
  const scale = (match[2]?.length ?? 0) - exponent;
  const units = BigInt(match[1] + (match[2] ?? ''));
  return scale < 0 ? { units: units * 10n ** BigInt(-scale), scale: 0 } : { units, scale };
}

function add(left: Decimal, right: Decimal): Decimal {
  const scale = Math.max(left.scale, right.scale);
  return {
    units:
      left.units * 10n ** BigInt(scale - left.scale) +
      right.units * 10n ** BigInt(scale - right.scale),
    scale,
  };
}

export function formatAccountTotal(
  portfolio:
    | {
        native_balance?: { balance_raw: string } | null;
        token_holdings?: readonly { value_usd?: string | number | null }[] | null;
      }
    | null
    | undefined,
  price: number | null | undefined
): string | null {
  if (!portfolio?.native_balance || price == null) return null;
  const raw = portfolio.native_balance.balance_raw;
  const rate = decimal(String(price));
  if (!/^\d+$/.test(raw) || !rate) return null;
  let total: Decimal = { units: BigInt(raw) * rate.units, scale: 18 + rate.scale };
  for (const holding of portfolio.token_holdings ?? []) {
    if (holding.value_usd == null) return null;
    const value = decimal(String(holding.value_usd));
    if (!value) return null;
    total = add(total, value);
  }
  const small = total.units > 0n && total.units * 100n < 10n ** BigInt(total.scale);
  const preferences = preferencesRepository.read();
  const currency = preferences.currency as FiatCurrency;
  const conversion = convertFromUsd(1, currency);
  const fx = decimal(String(conversion ?? 1));
  if (!fx) return null;
  total = { units: total.units * fx.units, scale: total.scale + fx.scale };
  const formatter = new Intl.NumberFormat(preferences.language, {
    style: 'currency',
    currency: conversion === null ? 'USD' : currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: small ? 8 : 2,
  });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  const divisor = 10n ** BigInt(Math.max(0, total.scale - digits));
  const rounded =
    total.scale > digits
      ? (total.units + divisor / 2n) / divisor
      : total.units * 10n ** BigInt(digits - total.scale);
  const unit = 10n ** BigInt(digits);
  const fraction = (rounded % unit)
    .toString()
    .padStart(digits, '0')
    .replace(/0+$/, '')
    .padEnd(2, '0');
  const formatted = formatter
    .formatToParts(rounded / unit)
    .map((part) => (part.type === 'fraction' ? fraction : part.value))
    .join('');
  if (conversion === null) return `${formatted} ${W.conversionUnavailable}`;
  return currency !== 'USD' && getRatesFreshness() === 'stale'
    ? `${formatted} ${W.staleRate}`
    : formatted;
}
