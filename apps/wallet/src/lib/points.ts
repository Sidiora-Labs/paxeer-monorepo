import { walletApiUrl } from './constants';

export async function fetchPointsBalance(
  address: string,
  signal?: AbortSignal
): Promise<number | null> {
  if (signal?.aborted || !/^0x[0-9a-f]{40}$/i.test(address)) return null;
  try {
    const response = await fetch(
      walletApiUrl('/wallet/api/points/balance', address.toLowerCase()),
      { headers: { Accept: 'application/json' }, cache: 'no-store', signal }
    );
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (signal?.aborted) return null;
    if (!body || typeof body !== 'object' || 'error' in body || !('balance' in body)) {
      return null;
    }
    if ('found' in body && body.found !== true) return null;
    const balance = body.balance;
    const available =
      balance && typeof balance === 'object' && 'available' in balance
        ? balance.available
        : balance;
    if (
      typeof available !== 'number' &&
      !(typeof available === 'string' && /^\d+(?:\.\d+)?$/.test(available))
    ) {
      return null;
    }
    const value = Number(available);
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}
