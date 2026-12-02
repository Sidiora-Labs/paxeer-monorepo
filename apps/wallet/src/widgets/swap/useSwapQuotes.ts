'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSwapQuotes,
  getBestQuote,
  getSwapNetwork,
  tokenCapability,
  type SwapToken,
  type SwapQuote,
  type SwapParams,
} from '@/lib/swap';
import { getQuote, quoteBuy, quoteSell, quoteMultihop, TOKENS } from '@/lib/swap/sdk';
import { toCentralSwapAddress } from '@/lib/swap/constants';
import { parseAmountToWei, supportedTokenDecimals } from './util';
import { NO_ROUTE_MESSAGE, SWAP_FORM_WORDS } from './swapButtonState';

const QUOTE_TTL_MS = 30_000;

export async function loadSwapFormQuotes(params: SwapParams): Promise<SwapQuote[]> {
  const quotes = await getSwapQuotes(params);
  if (quotes.length) return quotes;
  const input = tokenCapability(params.tokenIn);
  const output = tokenCapability(params.tokenOut);
  if (input.state === 'unsupported' || output.state === 'unsupported') return quotes;
  const { provider } = getSwapNetwork();
  const amount = BigInt(params.amountIn);
  const usdl = TOKENS.USDL.address.toLowerCase();
  if (input.state === 'launchpad' && output.state === 'launchpad') {
    await quoteMultihop(params.tokenIn.address, params.tokenOut.address, amount, provider);
  } else if (input.state !== 'launchpad' && output.state !== 'launchpad') {
    await getQuote(
      toCentralSwapAddress(params.tokenIn),
      toCentralSwapAddress(params.tokenOut),
      amount,
      provider
    );
  } else if (input.state === 'launchpad') {
    if (!params.tokenOut.isNative) {
      const first = await quoteSell(input.poolAddress, amount, provider);
      if (params.tokenOut.address.toLowerCase() !== usdl && first.amountOut > 0n)
        await getQuote(
          TOKENS.USDL.address,
          toCentralSwapAddress(params.tokenOut),
          first.amountOut,
          provider
        );
    }
  } else if (output.state === 'launchpad' && !params.tokenIn.isNative) {
    const first =
      params.tokenIn.address.toLowerCase() === usdl
        ? amount
        : (
            await getQuote(
              toCentralSwapAddress(params.tokenIn),
              TOKENS.USDL.address,
              amount,
              provider
            )
          ).amountOut;
    if (first > 0n) await quoteBuy(output.poolAddress, first, provider);
  }
  return quotes;
}

export interface UseSwapQuotesResult {
  status: 'idle' | 'quoting' | 'ready' | 'refreshing' | 'error';
  quotes: SwapQuote[];
  bestQuote: SwapQuote | null;
  quoting: boolean;
  quoteError: string;
  quoteSecondsLeft: number;
  quoteExpiresAt: number;
  clear: () => void;
  refresh: () => void;
}

export interface UseSwapQuotesOptions {
  fromToken: SwapToken;
  toToken: SwapToken;
  fromAmount: string;
  slippageBps: number;
  recipient: string | undefined;
  debounceMs?: number;
  paused?: boolean;
}

export function swapQuoteInputIdentity(options: UseSwapQuotesOptions): string {
  return JSON.stringify([
    options.fromToken,
    options.toToken,
    options.fromAmount,
    options.slippageBps,
    options.recipient,
  ]);
}

interface QuoteState {
  status: UseSwapQuotesResult['status'];
  identity: string;
  quotes: SwapQuote[];
  bestQuote: SwapQuote | null;
  quoting: boolean;
  quoteError: string;
  quoteExpiresAt: number;
}

function emptyQuoteState(identity: string): QuoteState {
  return {
    status: 'idle',
    identity,
    quotes: [],
    bestQuote: null,
    quoting: false,
    quoteError: '',
    quoteExpiresAt: 0,
  };
}

export function useSwapQuotes(options: UseSwapQuotesOptions): UseSwapQuotesResult {
  const {
    fromToken,
    toToken,
    fromAmount,
    slippageBps,
    recipient,
    debounceMs = 600,
    paused = false,
  } = options;
  const identity = swapQuoteInputIdentity(options);
  const currentInput = useRef({ identity, paused });
  currentInput.current = { identity, paused };
  const [state, setState] = useState<QuoteState>(() => emptyQuoteState(identity));
  const [now, setNow] = useState(Date.now);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const requestSeqRef = useRef(0);
  const expiryRef = useRef(0);
  const fetchQuotesRef = useRef<(() => void) | null>(null);

  const clear = useCallback(() => {
    ++requestSeqRef.current;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    expiryRef.current = 0;
    setState(emptyQuoteState(currentInput.current.identity));
  }, []);

  const doFetch = useCallback(
    async (seq: number) => {
      const isCurrent = () =>
        seq === requestSeqRef.current &&
        identity === currentInput.current.identity &&
        !currentInput.current.paused;
      if (!isCurrent()) return;
      const wei = parseAmountToWei(fromAmount, fromToken.decimals);
      if (!wei || !recipient || supportedTokenDecimals(toToken.decimals) === null) {
        if (isCurrent()) setState(emptyQuoteState(identity));
        return;
      }
      try {
        const quotes = await loadSwapFormQuotes({
          tokenIn: fromToken,
          tokenOut: toToken,
          amountIn: wei,
          slippageBps,
          recipient,
        });
        if (!isCurrent()) return;
        const quoteExpiresAt = quotes.length
          ? Math.min(Date.now() + QUOTE_TTL_MS, quotes[0].network?.expiresAt ?? Infinity)
          : 0;
        expiryRef.current = quoteExpiresAt;
        setNow(Date.now());
        setState({
          status: quotes.length ? 'ready' : 'error',
          identity,
          quotes,
          bestQuote: getBestQuote(quotes),
          quoting: false,
          quoteError: quotes.length ? '' : NO_ROUTE_MESSAGE,
          quoteExpiresAt,
        });
      } catch {
        if (!isCurrent()) return;
        expiryRef.current = 0;
        setState({
          ...emptyQuoteState(identity),
          status: 'error',
          quoteError: SWAP_FORM_WORDS.quoteFailed,
        });
      }
    },
    [identity, fromAmount, fromToken, toToken, slippageBps, recipient]
  );

  useEffect(() => {
    const start = (delay: number, retain = false) => {
      const seq = ++requestSeqRef.current;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      expiryRef.current = 0;
      if (
        paused ||
        !recipient ||
        !parseAmountToWei(fromAmount, fromToken.decimals) ||
        supportedTokenDecimals(toToken.decimals) === null
      ) {
        setState(emptyQuoteState(identity));
        return;
      }
      setState((previous) =>
        retain && previous.identity === identity && previous.bestQuote
          ? { ...previous, status: 'refreshing', quoting: false, quoteError: '' }
          : { ...emptyQuoteState(identity), status: 'quoting', quoting: true }
      );
      if (delay === 0) void doFetch(seq);
      else debounceRef.current = setTimeout(() => void doFetch(seq), delay);
    };
    fetchQuotesRef.current = () => start(0, true);
    start(debounceMs);
    return () => {
      ++requestSeqRef.current;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      expiryRef.current = 0;
      fetchQuotesRef.current = null;
    };
  }, [
    identity,
    paused,
    debounceMs,
    doFetch,
    recipient,
    fromAmount,
    fromToken.decimals,
    toToken.decimals,
  ]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (expiryRef.current && Date.now() >= expiryRef.current) {
        expiryRef.current = 0;
        fetchQuotesRef.current?.();
      }
    }, 1_000);
    return () => clearInterval(timer);
  }, []);

  const refresh = useCallback(() => fetchQuotesRef.current?.(), []);
  const visible = state.identity === identity && !paused ? state : emptyQuoteState(identity);
  const quoteSecondsLeft = Math.max(0, Math.ceil((visible.quoteExpiresAt - now) / 1000));
  return { ...visible, quoteSecondsLeft, clear, refresh };
}
