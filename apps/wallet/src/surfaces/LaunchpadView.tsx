'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  launchpad,
  ethCall,
  type IntentLeg,
  type LaunchpadSpend,
  type ModuleTransaction,
} from '@sidioralabs/paxeer-wallet';
import { FactsCard, SegmentedControl, TextField } from '@/components/ui/primitives';
import { CopyButton } from '@/components/ui/controls';
import { shortForm } from '@/components/ui/kit-styles';
import { FeeChoice } from './FeeChoice';
import {
  AmountField,
  BuildError,
  checkField,
  SendButton,
  SentResult,
  SurfaceFrame,
  SurfaceNotice,
  TransactionPreview,
  buildOrError,
} from './Surface';
import {
  parseSurfaceAmount,
  parseSurfaceId,
  useFeeSelection,
  useModuleSend,
  useSurfaceWallet,
} from './useSurface';
import { decodeFunctionResult, encodeFunctionData, isAddress, parseAbi, type Hex } from 'viem';
import { SURFACE_FORM_WORDS as WORDS } from './config';
import { SURFACE_WORDS } from './wording';

export type LaunchpadAction = 'buy' | 'sell' | 'create' | 'claim';

export function parseDeadlineMinutes(text: string): number {
  if (!/^[1-9][0-9]*$/.test(text)) {
    throw new RangeError('the deadline must be a positive whole number of minutes');
  }
  const minutes = Number(text);
  if (!Number.isSafeInteger(minutes) || minutes > Math.floor(Number.MAX_SAFE_INTEGER / 60))
    throw new RangeError('the deadline exceeds the supported range');
  return minutes;
}

export function launchpadOrder(
  pool: string,
  amountIn: string,
  minOut: string,
  minutes: string,
  buying: boolean,
  now: () => number
) {
  return launchpadTokenOrder(pool, amountIn, minOut, minutes, buying, now, 0);
}

export function launchpadTokenOrder(
  pool: string,
  amountIn: string,
  minOut: string,
  minutes: string,
  buying: boolean,
  now: () => number,
  tokenDecimals: number
) {
  const seconds = Math.floor(now() / 1000);
  const deadline = seconds + parseDeadlineMinutes(minutes) * 60;
  if (!Number.isSafeInteger(seconds) || seconds < 0 || !Number.isSafeInteger(deadline))
    throw new RangeError('the deadline exceeds the supported range');
  return {
    pool,
    amountIn: parseSurfaceAmount(amountIn, buying ? 6 : tokenDecimals),
    minOut: parseSurfaceAmount(minOut, buying ? tokenDecimals : 6),
    deadline: BigInt(deadline),
  };
}

const ACTIONS: readonly { value: LaunchpadAction; label: string }[] = [
  { value: 'buy', label: 'Buy' },
  { value: 'sell', label: 'Sell' },
  { value: 'create', label: 'Create' },
  { value: 'claim', label: 'Claim fees' },
];

type FeeStrategy = '0' | '1' | '2' | '3';
const FEE_STRATEGIES: readonly { value: FeeStrategy; label: string }[] = [
  { value: '0', label: 'Claim' },
  { value: '1', label: 'Burn' },
  { value: '2', label: 'Airdrop' },
  { value: '3', label: 'Liquidity rewards' },
];
const TOKEN_ABI = parseAbi([
  'function tokenAddress() view returns (address)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
]);

export interface LaunchpadViewProps {
  readonly sidRate: string | null;
  readonly legs?: readonly IntentLeg[];
  readonly now?: () => number;
}

export function LaunchpadView({ sidRate, legs, now = Date.now }: LaunchpadViewProps) {
  const { provider, address } = useSurfaceWallet();
  const surfaceModule = useMemo(() => (provider ? launchpad(provider) : null), [provider]);
  const fee = useFeeSelection(provider, address);
  const [action, setAction] = useState<LaunchpadAction>('buy');
  const [pool, setPool] = useState('');
  const [nftId, setNftId] = useState('');
  const [amountIn, setAmountIn] = useState('');
  const [minOut, setMinOut] = useState('');
  const [deadlineMinutes, setDeadlineMinutes] = useState('10');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [feeStrategy, setFeeStrategy] = useState<FeeStrategy>('0');
  const [metadata, setMetadata] = useState<{
    provider: typeof provider;
    pool: string;
    decimals: number;
    symbol: string;
  } | null>(null);
  const [metadataError, setMetadataError] = useState(false);
  useEffect(() => {
    let alive = true;
    setMetadataError(false);
    if (!provider || !isAddress(pool)) return;
    const read = async () => {
      const token = decodeFunctionResult({
        abi: TOKEN_ABI,
        functionName: 'tokenAddress',
        data: (await ethCall(
          provider,
          pool,
          encodeFunctionData({ abi: TOKEN_ABI, functionName: 'tokenAddress' })
        )) as Hex,
      });
      if (!isAddress(token) || BigInt(token) === 0n) throw new Error(WORDS.tokenMetadata);
      const [decimals, symbol] = await Promise.all([
        ethCall(provider, token, encodeFunctionData({ abi: TOKEN_ABI, functionName: 'decimals' })),
        ethCall(provider, token, encodeFunctionData({ abi: TOKEN_ABI, functionName: 'symbol' })),
      ]);
      const precision = decodeFunctionResult({
        abi: TOKEN_ABI,
        functionName: 'decimals',
        data: decimals as Hex,
      });
      const unit = decodeFunctionResult({
        abi: TOKEN_ABI,
        functionName: 'symbol',
        data: symbol as Hex,
      });
      if (!unit.trim()) throw new Error(WORDS.tokenMetadata);
      if (alive) setMetadata({ provider, pool, decimals: precision, symbol: unit });
    };
    void read().catch(() => {
      if (alive) setMetadataError(true);
    });
    return () => {
      alive = false;
    };
  }, [provider, pool]);
  const token = metadata?.provider === provider && metadata?.pool === pool ? metadata : null;
  const tokenDecimals = token?.decimals ?? null;
  const nameError = !name.trim()
    ? WORDS.name
    : Array.from(name).length > 32
      ? WORDS.nameLength
      : null;
  const symbolError = /^[A-Z0-9]{1,11}$/u.test(symbol) ? null : WORDS.symbol;

  const built = useMemo(() => {
    if (!surfaceModule || !address) return { value: null, error: null };
    return buildOrError<{ tx: ModuleTransaction; spend?: LaunchpadSpend } | null>(() => {
      switch (action) {
        case 'buy':
        case 'sell': {
          if (!pool || !amountIn || !minOut || tokenDecimals === null) return null;
          const buying = action === 'buy';
          const order = launchpadTokenOrder(
            pool,
            amountIn,
            minOut,
            deadlineMinutes,
            buying,
            now,
            tokenDecimals
          );
          return buying
            ? { tx: surfaceModule.buy(order), spend: { kind: 'buy', order } }
            : { tx: surfaceModule.sell(order), spend: { kind: 'sell', order } };
        }
        case 'create':
          return !nameError && !symbolError
            ? {
                tx: surfaceModule.createMarket(name, symbol, Number(feeStrategy)),
                spend: { kind: 'create' },
              }
            : null;
        case 'claim':
          return nftId ? { tx: surfaceModule.claimFees(parseSurfaceId(nftId)) } : null;
      }
    });
  }, [
    surfaceModule,
    address,
    action,
    pool,
    nftId,
    amountIn,
    minOut,
    deadlineMinutes,
    name,
    symbol,
    feeStrategy,
    now,
    tokenDecimals,
    nameError,
    symbolError,
  ]);
  const transaction = built.value?.tx ?? null;
  const spend = built.value?.spend;
  const approval = useCallback(
    async (owner: string) =>
      surfaceModule && spend ? surfaceModule.approval(owner, spend) : undefined,
    [surfaceModule, spend]
  );
  const state = useModuleSend(surfaceModule, provider, address, fee, approval);
  const sendState = {
    ...state,
    send: async (tx: ModuleTransaction) => {
      if ((action === 'buy' || action === 'sell') && surfaceModule && tokenDecimals !== null) {
        const order = launchpadTokenOrder(
          pool,
          amountIn,
          minOut,
          deadlineMinutes,
          action === 'buy',
          now,
          tokenDecimals
        );
        await state.send(action === 'buy' ? surfaceModule.buy(order) : surfaceModule.sell(order));
      } else await state.send(tx);
    },
  };
  const createdMarket =
    state.sent?.rung === 'receipted' || state.sent?.rung === 'committed'
      ? state.sent.events.find((event) => event.event === 'MarketCreated')?.fields.pool
      : undefined;

  const buying = action === 'buy';
  const nftError = checkField(nftId, (text) => parseSurfaceId(text));
  const amountInError =
    tokenDecimals === null
      ? null
      : checkField(amountIn, (text) => parseSurfaceAmount(text, buying ? 6 : tokenDecimals));
  const minOutError =
    tokenDecimals === null
      ? null
      : checkField(minOut, (text) => parseSurfaceAmount(text, buying ? tokenDecimals : 6));
  const deadlineError =
    deadlineMinutes === ''
      ? SURFACE_WORDS.field.deadline
      : checkField(deadlineMinutes, parseDeadlineMinutes);
  const fieldShown = Boolean(
    action === 'claim'
      ? nftError
      : action === 'create'
        ? nameError || symbolError
        : amountInError || minOutError || deadlineError
  );

  const missing =
    action === 'claim'
      ? nftId
        ? undefined
        : 'Enter a fee NFT id'
      : action === 'create'
        ? !name
          ? 'Enter a name'
          : !symbol
            ? 'Enter a symbol'
            : undefined
        : !pool
          ? 'Enter a pool address'
          : !amountIn
            ? 'Enter an amount'
            : !minOut
              ? 'Enter the least you receive'
              : undefined;

  return (
    <SurfaceFrame
      title="Launchpad"
      connected={surfaceModule !== null}
      form={
        <>
          <SegmentedControl
            label="Launchpad action"
            value={action}
            options={ACTIONS}
            onChange={setAction}
          />
          {action === 'claim' && (
            <TextField
              label="Fee NFT id"
              name="nftId"
              inputMode="numeric"
              value={nftId}
              error={nftError ?? undefined}
              onChange={(e) => setNftId(e.target.value)}
            />
          )}
          {(action === 'buy' || action === 'sell') && (
            <>
              <TextField
                label="Pool address"
                name="pool"
                autoComplete="off"
                spellCheck={false}
                value={pool}
                onChange={(e) => setPool(e.target.value)}
              />
              <AmountField
                label={action === 'buy' ? 'Pay (USDL)' : `You sell (${token?.symbol ?? '—'})`}
                name="amountIn"
                value={amountIn}
                error={amountInError}
                onChange={setAmountIn}
              />
              <AmountField
                label={`You receive at least (${action === 'buy' ? (token?.symbol ?? '—') : 'USDL'})`}
                name="minOut"
                value={minOut}
                error={minOutError}
                onChange={setMinOut}
              />
              <TextField
                label="Deadline (minutes)"
                name="deadlineMinutes"
                inputMode="numeric"
                value={deadlineMinutes}
                error={deadlineError ?? undefined}
                onChange={(e) => setDeadlineMinutes(e.target.value)}
              />
            </>
          )}
          {action === 'create' && (
            <>
              <TextField
                label="Name"
                name="name"
                value={name}
                error={nameError ?? undefined}
                onChange={(e) => setName(e.target.value)}
              />
              <TextField
                label="Symbol"
                name="symbol"
                value={symbol}
                error={symbolError ?? undefined}
                onChange={(e) => setSymbol(e.target.value)}
              />
              <SegmentedControl
                label="Fee strategy"
                value={feeStrategy}
                options={FEE_STRATEGIES}
                onChange={setFeeStrategy}
              />
            </>
          )}
          {metadataError && (action === 'buy' || action === 'sell') && (
            <SurfaceNotice role="token-metadata">{WORDS.tokenMetadata}</SurfaceNotice>
          )}
          <BuildError error={built.error} fieldShown={fieldShown} />
          {spend && (
            <SurfaceNotice role="approve-step">
              {state.approving
                ? 'Approving the exact amount for the launchpad router'
                : 'If the launchpad router allowance is short, one approve for the exact amount is sent first'}
            </SurfaceNotice>
          )}
          <SendButton
            label="Send to the launchpad"
            missing={missing}
            transaction={transaction}
            blocked={fee.blocked}
            state={sendState}
          />
        </>
      }
    >
      <TransactionPreview transaction={transaction} />
      <FeeChoice
        provider={provider}
        address={address}
        transaction={transaction}
        selection={fee}
        sidRate={sidRate}
        legs={legs}
      />
      <SentResult state={state} />
      {typeof createdMarket === 'string' && (
        <FactsCard
          rows={[
            {
              label: 'Created market',
              value: (
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true">{shortForm(createdMarket)}</span>
                  <span data-role="created-market" className="sr-only">
                    {createdMarket}
                  </span>
                  <CopyButton
                    value={createdMarket}
                    label="Copy market address"
                    className="-my-3 -mr-3"
                  />
                </span>
              ),
            },
          ]}
        />
      )}
    </SurfaceFrame>
  );
}
