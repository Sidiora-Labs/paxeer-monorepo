'use client';

/**
 * Derive from-token balance + display strings from the cached portfolio.
 *
 * The whole point of this hook: replace 3 separate `fetchPortfolio` calls in
 * the original SwapPage with a single shared query subscription. Re-keys
 * automatically when the user picks a new token.
 */

import { useMemo } from 'react';
import { Contract } from 'ethers';
import type { SwapQuote } from '@/lib/swap';
import { assertQuoteNetwork, getSwapNetwork } from '@/lib/swap/network';
import { swapApproval } from '@/lib/swap/build';
import { ERC20_ABI } from '@/lib/swap/sdk';
import { usePortfolioQuery } from '@/lib/queries';
import type { SwapToken } from '@/lib/swap';
import type { WalletPortfolio } from '@/lib/data/facades/wallet';
import { formatBalanceCompact, supportedTokenDecimals } from './util';

export interface SwapBalances {
  fromBalance: string | null;
  toBalance: string | null;
  fromBalanceRaw: bigint | null;
  loading: boolean;
}

const findHolding = (portfolio: WalletPortfolio | undefined, token: SwapToken) => {
  if (token.isNative) return null;
  return (portfolio?.token_holdings || []).find(
    (h) => (h.contract_address || '').toLowerCase() === token.address.toLowerCase()
  );
};

const tokenDisplayBalance = (
  portfolio: WalletPortfolio | undefined,
  token: SwapToken
): string | null => {
  if (!portfolio) return '0';
  if (token.isNative) {
    const raw = BigInt(portfolio.native_balance?.balance_raw || '0');
    return formatBalanceCompact(raw, 18);
  }
  const holding = findHolding(portfolio, token);
  if (!holding) return '0';
  const raw = BigInt(holding.balance_raw || '0');
  const decimals = supportedTokenDecimals(holding.decimals);
  return decimals === null ? null : formatBalanceCompact(raw, decimals);
};

const tokenRawBalance = (
  portfolio: WalletPortfolio | undefined,
  token: SwapToken
): bigint | null => {
  if (!portfolio) return null;
  if (token.isNative) return BigInt(portfolio.native_balance?.balance_raw || '0');
  const holding = findHolding(portfolio, token);
  if (supportedTokenDecimals(token.decimals) === null) return null;
  if (
    holding &&
    (supportedTokenDecimals(holding.decimals) === null || holding.decimals !== token.decimals)
  )
    return null;
  return BigInt(holding?.balance_raw || '0');
};

export function useSwapBalances(
  address: string | undefined,
  fromToken: SwapToken,
  toToken: SwapToken
): SwapBalances {
  const portfolioQuery = usePortfolioQuery(address);

  return useMemo<SwapBalances>(() => {
    const portfolio = portfolioQuery.data;
    if (!address) {
      return { fromBalance: null, toBalance: null, fromBalanceRaw: null, loading: false };
    }
    return {
      fromBalance: portfolio ? tokenDisplayBalance(portfolio, fromToken) : null,
      toBalance: portfolio ? tokenDisplayBalance(portfolio, toToken) : null,
      fromBalanceRaw: tokenRawBalance(portfolio, fromToken),
      loading: portfolioQuery.isPending,
    };
  }, [address, portfolioQuery.data, portfolioQuery.isPending, fromToken, toToken]);
}

export type SwapTokenApproval =
  | { status: 'not-required' }
  | { status: 'required'; token: SwapToken; amount: string; exact: boolean };

export async function readSwapTokenApproval(
  quote: SwapQuote,
  account: string
): Promise<SwapTokenApproval> {
  if (quote.network) assertQuoteNetwork(quote.network);
  const approval = swapApproval(quote);
  if (!approval) return { status: 'not-required' };
  if (approval.token.toLowerCase() !== quote.tokenIn.address.toLowerCase())
    throw new Error('Approval token does not match the pay token');
  const network = getSwapNetwork();
  const token = new Contract(approval.token, ERC20_ABI, network.provider);
  const allowance: bigint = await token.allowance(account, approval.spender);
  if (network !== getSwapNetwork()) throw new Error('Swap network changed');
  if (quote.network) assertQuoteNetwork(quote.network);
  if (allowance >= approval.requiredAllowance) return { status: 'not-required' };
  return {
    status: 'required',
    token: quote.tokenIn,
    amount: quote.amountIn,
    exact: !approval.unlimited && approval.amount === BigInt(quote.amountIn),
  };
}
