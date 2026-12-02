'use client';

/**
 * State of the send flow (token choice, form, scan, fee preview, context checks); the steps under `steps/` draw it
 * through `SendFlowProvider`.
 */
import { useEffect, useState, useMemo, useRef } from 'react';
import { ethers } from 'ethers';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import { useActiveNetwork } from '@/components/NetworkSwitcher';
import { useSendableTokens, type SendableToken } from './useSendableTokens';
import { useSendForm, type SubmitOutcome } from './useSendForm';
import { parseAtomicAmount, parseEip681 } from '@/lib/eip681';
import { estimateFeeWei, resolveFeeOverrides } from '@/lib/fees';
import { validateEvmAddress, validateTokenAmount } from '@/lib/txValidation';
import { readTokenPrecision } from './useSendableTokens';
import { preferencesRepository } from '@/platform/storage/repositories';

export interface FeePreview {
  amountPax: string;
  mode: string;
  nonce: number | null;
  source: string;
  /** The same maximum fee in wei, for comparisons. */
  feeWei: string;
}

export async function readFeePreview(
  provider: ethers.Provider,
  address: string,
  tokenAddress: string | null | undefined
): Promise<FeePreview> {
  const fees = await resolveFeeOverrides(provider);
  const nonce =
    preferencesRepository.read().customNonce ??
    (await provider.getTransactionCount(address, 'latest'));
  const feeWei = estimateFeeWei(tokenAddress ? 500_000n : 210_000n, fees);
  return {
    amountPax: Number(ethers.formatEther(feeWei)).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    }),
    mode: fees.mode,
    nonce,
    source: fees.source,
    feeWei: feeWei.toString(),
  };
}

const matchPreselect = (
  list: SendableToken[],
  preSelect: string | undefined
): SendableToken | null => {
  if (!list.length) return null;
  if (!preSelect) return list[0];
  if (preSelect === 'pax') return list[0];
  return list.find((t) => t.address?.toLowerCase() === preSelect.toLowerCase()) ?? list[0];
};

function assetKey(token: SendableToken): string {
  return token.address?.toLowerCase() ?? 'native';
}

export function useSendWidgetState(preSelectTokenAddress?: string) {
  const activeNetwork = useActiveNetwork();
  const { activeAccount, accounts } = useWalletState();
  const wallet = useWallet();
  const { tokens, loading: tokensLoading } = useSendableTokens(activeAccount?.address);
  const form = useSendForm();
  const context = `${activeAccount?.address.toLowerCase() ?? ''}:${wallet.chainId}:${activeNetwork.chainId}:${wallet.writeEpoch}`;
  const currentContext = useRef(context);
  currentContext.current = context;
  const [selection, setSelection] = useState<{ context: string; key: string } | null>(null);
  const selectedToken =
    !tokensLoading && selection?.context === context
      ? (tokens.find((token) => assetKey(token) === selection.key) ?? null)
      : null;
  const setSelectedToken = (token: SendableToken) => {
    setSelection({ context, key: assetKey(token) });
  };
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState('');
  const previousContext = useRef(context);

  useEffect(() => {
    if (previousContext.current !== context) {
      previousContext.current = context;
      setScanError('');
      setScannerOpen(false);
    }
    if (!activeAccount || tokensLoading || selectedToken) return;
    const initial = matchPreselect(tokens, preSelectTokenAddress);
    if (initial) {
      if (selection?.context === context) form.setAmount('');
      setSelection({ context, key: assetKey(initial) });
    }
  }, [
    context,
    activeAccount,
    tokensLoading,
    tokens,
    selectedToken,
    preSelectTokenAddress,
    selection,
    form.setAmount,
  ]);

  const contextIsCurrent = () =>
    currentContext.current === context &&
    wallet.chainId !== null &&
    wallet.chainId === activeNetwork.chainId &&
    !!activeAccount &&
    wallet.isWriteCurrent(wallet.writeEpoch, activeAccount.address, wallet.chainId);

  const handleScan = (data: string) => {
    try {
      const parsed = parseEip681(data);
      if (!parsed)
        throw new Error('This QR code is not a valid wallet address or EIP-681 payment request.');
      if (!contextIsCurrent())
        throw new Error(
          'Switch the wallet and selected network to the same chain before scanning.'
        );
      if (parsed.chainId !== undefined && parsed.chainId !== wallet.chainId) {
        throw new Error(
          `This payment request is for chain ${parsed.chainId}. Switch networks explicitly before scanning it again.`
        );
      }
      if (tokensLoading) throw new Error('Wait for the wallet assets to load before scanning.');
      const recipient = validateEvmAddress(parsed.address);
      const isPayment = /^ethereum:/i.test(data.trim());
      const token = parsed.tokenAddress
        ? tokens.find(
            (candidate) => candidate.address?.toLowerCase() === parsed.tokenAddress?.toLowerCase()
          )
        : isPayment
          ? tokens.find((candidate) => !candidate.address)
          : selectedToken;
      if (!token)
        throw new Error('The requested asset or its precision is not available in this wallet.');
      const decimals = readTokenPrecision(token.decimals);
      if (decimals === null) throw new Error('The requested asset precision is unavailable.');
      const query = new URLSearchParams(
        data.includes('?') ? data.slice(data.indexOf('?') + 1) : ''
      );
      const allowed = parsed.tokenAddress
        ? ['address', 'uint256', 'gas', 'gasPrice']
        : ['value', 'amount', 'gas', 'gasPrice'];
      for (const key of query.keys()) {
        if (!allowed.includes(key) || query.getAll(key).length !== 1)
          throw new Error('The payment request contains an unsupported or repeated field.');
      }
      if (parsed.value !== undefined && parsed.amount !== undefined)
        throw new Error('The payment request contains conflicting amounts.');
      for (const field of [parsed.gas, parsed.gasPrice]) {
        if (field !== undefined && BigInt(field) > ethers.MaxUint256)
          throw new Error('The payment request gas field is invalid.');
      }
      const raw = parsed.tokenAddress ? parsed.uint256 : parsed.value;
      let amount = '';
      if (raw !== undefined) {
        const atomic = parseAtomicAmount(raw);
        if (atomic === null || atomic <= 0n || atomic > ethers.MaxUint256)
          throw new Error('The QR payment amount is invalid.');
        amount = ethers.formatUnits(atomic, decimals);
      } else if (parsed.amount !== undefined) {
        const atomic = validateTokenAmount(parsed.amount, decimals);
        if (atomic > ethers.MaxUint256) throw new Error('The QR payment amount is invalid.');
        amount = parsed.amount;
      }
      // Commit all request fields only after the entire request is valid.
      setSelectedToken(token);
      form.setTo(recipient);
      form.setAmount(amount);
      setScanError('');
      setScannerOpen(false);
    } catch (error) {
      setScanError(error instanceof Error ? error.message : 'The payment request is invalid.');
    }
  };

  return {
    activeNetwork,
    activeAccount,
    accounts,
    tokens,
    tokensLoading,
    form,
    selectedToken,
    setSelectedToken,
    scannerOpen,
    setScannerOpen,
    scanError,
    handleScan,
    context,
    validateBeforeConfirm: () => contextIsCurrent() && form.validateBeforeConfirm(selectedToken),
    submit: async (): Promise<SubmitOutcome | { status: 'stale' }> => {
      if (!contextIsCurrent()) {
        setScanError('The wallet or network changed. Review the request again before sending.');
        return { status: 'stale' };
      }
      return form.submit(selectedToken);
    },
  };
}

