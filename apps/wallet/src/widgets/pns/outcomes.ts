import { NAMES_WORDING as W } from './wording';

function outcomeCodes(reason: unknown, seen = new Set<object>()): unknown[] {
  if (!reason || typeof reason !== 'object' || seen.has(reason)) return [];
  seen.add(reason);
  const value = reason as Record<string, unknown>;
  return [
    value.code,
    ...['cause', 'error', 'info'].flatMap((key) => outcomeCodes(value[key], seen)),
  ];
}

export function isNameCancellation(reason: unknown): boolean {
  return outcomeCodes(reason).some((code) => code === 4001 || code === 'ACTION_REJECTED');
}

export function registrationError(reason: unknown): string {
  const codes = outcomeCodes(reason);
  if (isNameCancellation(reason)) return '';
  if (codes.includes('CALL_EXCEPTION')) return W.reverted;
  if (
    reason instanceof TypeError ||
    (reason instanceof Error && /fetch|network|connection|timeout/i.test(reason.message)) ||
    codes.some((code) => ['NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT'].includes(String(code)))
  )
    return W.network;
  return W.registrationFailed;
}

export function nameActionError(
  reason: unknown,
  action: 'primary' | 'renew' | 'website' | 'transfer'
): string {
  return isNameCancellation(reason) ? '' : W[`${action}Failed`];
}
