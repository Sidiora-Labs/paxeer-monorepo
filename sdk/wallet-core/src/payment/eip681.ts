import { validateEvmAddress, validateTokenAmount } from './validation.js';

/**
 * Strict EIP-681 payment-request parser.
 *
 * Native transfer:
 *   ethereum:<recipient>@<chainId>?value=<wei>
 *
 * ERC-20 transfer:
 *   ethereum:<tokenContract>@<chainId>/transfer?address=<recipient>&uint256=<atomicAmount>
 */

export interface Eip681Params {
  address: string;
  chainId?: number;
  tokenAddress?: string;
  functionName?: 'transfer';
  amount?: string;
  value?: string;
  uint256?: string;
  gas?: string;
  gasPrice?: string;
}

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const INTEGER_RE = /^(?:0|[1-9]\d*)$/;
const NUMBER_RE = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:e\+?\d+)?$/i;

function address(value: string | null): string | null {
  if (!value || !ADDRESS_RE.test(value)) return null;
  return value.toLowerCase();
}

function boundedInteger(value: string | null): string | null {
  if (!value || value.length > 100 || !INTEGER_RE.test(value)) return null;
  return value;
}

function boundedNumber(value: string | null): string | null {
  if (!value || value.length > 100 || !NUMBER_RE.test(value)) return null;
  return value;
}

export function parseAtomicAmount(value: string): bigint | null {
  if (!boundedNumber(value)) return null;
  if (INTEGER_RE.test(value)) return BigInt(value);
  const match = value.match(/^(\d+)(?:\.(\d+))?(?:e\+?(\d+))?$/i);
  if (!match) return null;
  const whole = match[1];
  const fraction = match[2] ?? '';
  const exponent = Number.parseInt(match[3] ?? '0', 10);
  if (!Number.isSafeInteger(exponent) || exponent > 100) return null;
  if (fraction.length > exponent) {
    // Discard only zeroes: an atomic amount must never be rounded.
    if (!/^0+$/.test(fraction.slice(exponent))) return null;
    return BigInt(`${whole}${fraction.slice(0, exponent)}`);
  }
  return BigInt(`${whole}${fraction}${'0'.repeat(exponent - fraction.length)}`);
}

export function parsePaymentUri(raw: string): Eip681Params | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const plainAddress = address(trimmed);
  if (plainAddress) return { address: plainAddress };
  if (!/^ethereum:/i.test(trimmed)) return null;

  let body = trimmed.slice(trimmed.indexOf(':') + 1);
  if (body.toLowerCase().startsWith('pay-')) body = body.slice(4);

  const queryIndex = body.indexOf('?');
  const beforeQuery = queryIndex >= 0 ? body.slice(0, queryIndex) : body;
  const query = queryIndex >= 0 ? body.slice(queryIndex + 1) : '';
  const slashIndex = beforeQuery.indexOf('/');
  const targetWithChain = slashIndex >= 0 ? beforeQuery.slice(0, slashIndex) : beforeQuery;
  const functionName = slashIndex >= 0 ? beforeQuery.slice(slashIndex + 1) : '';
  const atIndex = targetWithChain.indexOf('@');
  const targetText = atIndex >= 0 ? targetWithChain.slice(0, atIndex) : targetWithChain;
  const target = address(targetText);
  if (!target) return null;

  let chainId: number | undefined;
  if (atIndex >= 0) {
    const rawChain = targetWithChain.slice(atIndex + 1);
    if (!INTEGER_RE.test(rawChain)) return null;
    const parsed = Number(rawChain);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
    chainId = parsed;
  }

  const params = new URLSearchParams(query);
  const gas = boundedInteger(params.get('gas'));
  const gasPrice = boundedInteger(params.get('gasPrice'));
  if ((params.has('gas') && !gas) || (params.has('gasPrice') && !gasPrice)) {
    return null;
  }

  if (functionName) {
    if (functionName !== 'transfer') return null;
    const recipient = address(params.get('address'));
    const uint256 = boundedNumber(params.get('uint256'));
    if (!recipient || !uint256) return null;
    return {
      address: recipient,
      tokenAddress: target,
      functionName: 'transfer',
      ...(chainId ? { chainId } : {}),
      uint256,
      ...(gas ? { gas } : {}),
      ...(gasPrice ? { gasPrice } : {}),
    };
  }

  const value = boundedNumber(params.get('value'));
  const amount = boundedNumber(params.get('amount'));
  if (params.has('value') && !value) return null;
  if (params.has('amount') && !amount) return null;
  return {
    address: target,
    ...(chainId ? { chainId } : {}),
    ...(value ? { value } : {}),
    ...(amount ? { amount } : {}),
    ...(gas ? { gas } : {}),
    ...(gasPrice ? { gasPrice } : {}),
  };
}

export function extractAddress(data: string): string | null {
  return parsePaymentUri(data)?.address ?? null;
}

export interface PaymentRequest extends Eip681Params {
  /** Precision for a display amount; required for tokens, defaults to 18 for PAX. */
  decimals?: number;
}

export function buildPaymentUri(request: PaymentRequest): string {
  const recipient = validateEvmAddress(request.address).toLowerCase();
  const token =
    request.tokenAddress === undefined
      ? undefined
      : validateEvmAddress(request.tokenAddress).toLowerCase();
  if (
    request.chainId !== undefined &&
    (!Number.isSafeInteger(request.chainId) || request.chainId <= 0)
  ) {
    throw new Error('Enter a valid chain ID.');
  }
  if (
    (request.functionName !== undefined && request.functionName !== 'transfer') ||
    (request.functionName === 'transfer' && !token)
  ) {
    throw new Error('Enter a valid payment request.');
  }
  if (
    (token && request.value !== undefined) ||
    (!token && request.uint256 !== undefined) ||
    (request.amount !== undefined && (request.value !== undefined || request.uint256 !== undefined))
  ) {
    throw new Error('Enter only one payment amount.');
  }

  let atomic = token ? request.uint256 : request.value;
  if (request.amount !== undefined) {
    const decimals = request.decimals ?? (token ? undefined : 18);
    if (decimals === undefined || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
      throw new Error('Enter valid token decimals.');
    }
    atomic = validateTokenAmount(request.amount, decimals).toString();
  }
  if (atomic !== undefined && (!boundedNumber(atomic) || parseAtomicAmount(atomic) === null)) {
    throw new Error('Enter a valid atomic amount.');
  }
  if (token && atomic === undefined) throw new Error('Enter an amount.');

  const params = new URLSearchParams();
  if (token) params.set('address', recipient);
  if (atomic !== undefined) params.set(token ? 'uint256' : 'value', atomic);
  for (const key of ['gas', 'gasPrice'] as const) {
    const value = request[key];
    if (value !== undefined) {
      if (!boundedInteger(value)) throw new Error('Enter a valid gas value.');
      params.set(key, value);
    }
  }
  const chain = request.chainId === undefined ? '' : `@${request.chainId}`;
  const query = params.toString();
  return `ethereum:${token ?? recipient}${chain}${token ? '/transfer' : ''}${query ? `?${query}` : ''}`;
}
