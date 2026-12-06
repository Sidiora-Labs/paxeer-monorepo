import { describe, expect, it } from 'vitest';
import { buildPaymentUri, extractAddress, parseAtomicAmount, parsePaymentUri } from './index.js';

const RECIPIENT = '0xf8850b62AE017c55be7f571BBad840b4f3DA7D49';
const TOKEN = '0x4b29871681c95DFB2c7824BC4b0326B80217bCe8';

describe('EIP-681 parser', () => {
  it('parses plain addresses and native payment requests', () => {
    expect(parsePaymentUri(RECIPIENT)).toEqual({
      address: RECIPIENT.toLowerCase(),
    });
    expect(parsePaymentUri(`ethereum:${RECIPIENT}@125?value=1500000000000000000`)).toEqual({
      address: RECIPIENT.toLowerCase(),
      chainId: 125,
      value: '1500000000000000000',
    });
  });

  it('parses ERC-20 transfers without replacing token and recipient identity', () => {
    expect(
      parsePaymentUri(`ethereum:${TOKEN}@125/transfer?address=${RECIPIENT}&uint256=1250000`)
    ).toEqual({
      address: RECIPIENT.toLowerCase(),
      tokenAddress: TOKEN.toLowerCase(),
      functionName: 'transfer',
      chainId: 125,
      uint256: '1250000',
    });
  });

  it('rejects malformed chains, addresses, functions, and numeric values', () => {
    expect(parsePaymentUri(`ethereum:${RECIPIENT}@0`)).toBeNull();
    expect(parsePaymentUri('ethereum:0x1234@125')).toBeNull();
    expect(
      parsePaymentUri(`ethereum:${TOKEN}@125/approve?address=${RECIPIENT}&uint256=1`)
    ).toBeNull();
    expect(parsePaymentUri(`ethereum:${RECIPIENT}@125?value=-1`)).toBeNull();
  });

  it('converts bounded scientific atomic amounts exactly', () => {
    expect(parseAtomicAmount('1.5e18')).toBe(1_500_000_000_000_000_000n);
    expect(parseAtomicAmount('1.25e2')).toBe(125n);
    expect(parseAtomicAmount('1.25e1')).toBeNull();
    expect(parseAtomicAmount('1e101')).toBeNull();
  });

  it('accepts integral decimal notation without rounding fractional atomic units', () => {
    expect(parseAtomicAmount('1.250e2')).toBe(125n);
    expect(parseAtomicAmount('1.000')).toBe(1n);
    expect(parseAtomicAmount('0.000e0')).toBe(0n);
    expect(parseAtomicAmount('9007199254740993.000')).toBe(9007199254740993n);
    expect(parseAtomicAmount('1.251e2')).toBeNull();
    expect(parseAtomicAmount('0.001')).toBeNull();
  });

  it('bounds direct atomic parsing as well as URI amounts', () => {
    expect(parseAtomicAmount('9'.repeat(100))).toBe(BigInt('9'.repeat(100)));
    expect(parseAtomicAmount('9'.repeat(101))).toBeNull();
    expect(parseAtomicAmount(`1.${'0'.repeat(100)}e1`)).toBeNull();
    for (const value of ['', '01', '-1', '1e-1', '1e', 'Infinity', ' 1 ']) {
      expect(parseAtomicAmount(value)).toBeNull();
    }
  });
});

describe('payment request builder', () => {
  it('round trips a native receive amount without losing precision', () => {
    const uri = buildPaymentUri({
      address: RECIPIENT,
      chainId: 125,
      amount: '1.000000000000000001',
    });
    expect(uri).toBe(`ethereum:${RECIPIENT.toLowerCase()}@125?value=1000000000000000001`);
    expect(parsePaymentUri(uri)).toEqual({
      address: RECIPIENT.toLowerCase(),
      chainId: 125,
      value: '1000000000000000001',
    });
    expect(extractAddress(uri)).toBe(RECIPIENT.toLowerCase());
    expect(extractAddress('invalid')).toBeNull();
  });

  it('round trips a token request with its recipient and token precision', () => {
    const uri = buildPaymentUri({
      address: RECIPIENT,
      chainId: 125,
      tokenAddress: TOKEN,
      amount: '1.25',
      decimals: 6,
    });
    const parsed = parsePaymentUri(uri);
    expect(parsed).toEqual({
      address: RECIPIENT.toLowerCase(),
      tokenAddress: TOKEN.toLowerCase(),
      chainId: 125,
      functionName: 'transfer',
      uint256: '1250000',
    });
    expect(buildPaymentUri(parsed!)).toBe(uri);
  });

  it('builds an address-only request and preserves atomic values and gas fields', () => {
    expect(parsePaymentUri(buildPaymentUri({ address: RECIPIENT }))).toEqual({
      address: RECIPIENT.toLowerCase(),
    });
    const request = {
      address: RECIPIENT.toLowerCase(),
      value: '1.5e+18',
      gas: '21000',
      gasPrice: '100000000000',
    };
    expect(parsePaymentUri(buildPaymentUri(request))).toEqual(request);
  });

  it('round trips integral decimal atomic amounts for native and token requests', () => {
    const native = parsePaymentUri(
      buildPaymentUri({ address: RECIPIENT, chainId: 125, value: '1.250e2' })
    );
    expect(native).toEqual({ address: RECIPIENT.toLowerCase(), chainId: 125, value: '1.250e2' });
    expect(parseAtomicAmount(native!.value!)).toBe(125n);
    const token = parsePaymentUri(
      buildPaymentUri({
        address: RECIPIENT,
        chainId: 125,
        tokenAddress: TOKEN,
        uint256: '9007199254740993.000',
      })
    );
    expect(token).toEqual({
      address: RECIPIENT.toLowerCase(),
      chainId: 125,
      tokenAddress: TOKEN.toLowerCase(),
      functionName: 'transfer',
      uint256: '9007199254740993.000',
    });
    expect(parseAtomicAmount(token!.uint256!)).toBe(9007199254740993n);
  });

  it('rejects invalid addresses, chains, precision and ambiguous amounts', () => {
    expect(() => buildPaymentUri({ address: 'invalid' })).toThrow('valid recipient');
    expect(() => buildPaymentUri({ address: RECIPIENT, tokenAddress: 'invalid' })).toThrow(
      'valid recipient'
    );
    for (const chainId of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => buildPaymentUri({ address: RECIPIENT, chainId })).toThrow('chain ID');
    }
    expect(() => buildPaymentUri({ address: RECIPIENT, tokenAddress: TOKEN, amount: '1' })).toThrow(
      'token decimals'
    );
    expect(() => buildPaymentUri({ address: RECIPIENT, tokenAddress: TOKEN })).toThrow(
      'Enter an amount'
    );
    expect(() => buildPaymentUri({ address: RECIPIENT, amount: '1.001', decimals: 2 })).toThrow(
      'up to 2 decimals'
    );
    expect(() => buildPaymentUri({ address: RECIPIENT, amount: '1', value: '1' })).toThrow(
      'only one'
    );
    expect(() => buildPaymentUri({ address: RECIPIENT, value: '-1' })).toThrow('atomic amount');
    expect(() => buildPaymentUri({ address: RECIPIENT, value: '1.5' })).toThrow('atomic amount');
    expect(() => buildPaymentUri({ address: RECIPIENT, gas: '1.5' })).toThrow('gas value');
  });
});
