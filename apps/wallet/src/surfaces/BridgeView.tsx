'use client';

import { useMemo, useState } from 'react';
import { bridge, type IntentLeg, type BridgeModule, type ModuleTransaction } from '@sidioralabs/paxeer-wallet';
import { isAddress } from 'viem';
import { TextField, TokenLogo } from '@/components/ui';
import { SelectField } from '@/components/ui/controls';
import { useSendableTokens } from '@/widgets/send/useSendableTokens';
import { SURFACE_FORM_WORDS as WORDS } from './config';
import { FeeChoice } from './FeeChoice';
import {
  AmountField,
  BuildError,
  checkField,
  SendButton,
  SentResult,
  RegionEmpty,
  SurfaceFrame,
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
import { SURFACE_WORDS } from './wording';

export interface BridgeViewProps {
  readonly sidRate: string | null;
  readonly legs?: readonly IntentLeg[];
}

export function buildBridgeOut(
  module: BridgeModule,
  chain: string,
  asset: string,
  amount: string,
  decimals: string,
  recipient: string
): ModuleTransaction {
  if (!isAddress(asset) || !isAddress(recipient)) throw new Error(WORDS.address);
  const precision = Number(parseSurfaceId(decimals, 8));
  return module.bridgeOut(
    parseSurfaceId(chain, 64),
    asset,
    parseSurfaceAmount(amount, precision),
    recipient
  );
}

export function BridgeView(_props: BridgeViewProps) {
  const { provider, address } = useSurfaceWallet();
  if (provider === null || address === null) {
    return <SurfaceFrame title="Bridge" connected={false} />;
  }

  return (
    <SurfaceFrame title="Bridge" connected>
      <div role="status">
        <RegionEmpty data-role="bridge-unavailable">{SURFACE_WORDS.bridge.unavailable}</RegionEmpty>
      </div>
    </SurfaceFrame>
  );
}

export function BridgeForm({ sidRate, legs }: BridgeViewProps) {
  const { provider, address } = useSurfaceWallet();
  const surfaceModule = useMemo(() => (provider ? bridge(provider) : null), [provider]);
  const fee = useFeeSelection(provider, address);
  const state = useModuleSend(surfaceModule, provider, address, fee);
  const [chain, setChain] = useState('');
  const [asset, setAsset] = useState('');
  const { tokens, loading } = useSendableTokens(address ?? undefined);
  const assets = tokens.filter((token) => token.address && isAddress(token.address));
  const token = assets.find((entry) => entry.address === asset) ?? null;
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');
  const recipientError = recipient && !isAddress(recipient) ? WORDS.address : null;

  const built = useMemo(() => {
    if (!surfaceModule) return { value: null, error: null };
    return buildOrError<ModuleTransaction | null>(() => {
      if (!chain || !token?.address || !amount || !recipient || recipientError) return null;
      return buildBridgeOut(
        surfaceModule,
        chain,
        token.address,
        amount,
        String(token.decimals),
        recipient
      );
    });
  }, [surfaceModule, chain, token, amount, recipient, recipientError]);

  const chainError = checkField(chain, (text) => parseSurfaceId(text, 64));
  const amountError = token
    ? checkField(amount, (text) => parseSurfaceAmount(text, token.decimals))
    : null;
  const fieldShown = Boolean(chainError || amountError || recipientError);

  const missing = !chain
    ? 'Enter the destination chain'
    : !asset
      ? WORDS.token
      : !amount
        ? 'Enter an amount'
        : !recipient
          ? 'Enter the recipient'
          : undefined;

  return (
    <SurfaceFrame
      title="Bridge"
      connected={surfaceModule !== null}
      form={
        <>
          <TextField
            label="Destination chain id"
            name="chain"
            inputMode="numeric"
            value={chain}
            error={chainError ?? undefined}
            onChange={(e) => setChain(e.target.value)}
          />
          <SelectField
            label="Asset"
            name="asset"
            value={asset}
            disabled={loading || assets.length === 0}
            onChange={(event) => setAsset(event.target.value)}
            options={[
              {
                value: '',
                label: loading
                  ? WORDS.tokensLoading
                  : assets.length
                    ? WORDS.token
                    : WORDS.tokensUnavailable,
              },
              ...assets.map((entry) => ({
                value: entry.address!,
                label: `${entry.symbol} · ${entry.balance}`,
              })),
            ]}
          />
          {token && (
            <div className="flex items-center gap-2 text-pax-secondary">
              <TokenLogo symbol={token.symbol} src={token.iconUrl} size={28} />
              <span>
                {token.symbol} · {token.balance}
              </span>
            </div>
          )}
          <AmountField
            label={token ? `Amount (${token.symbol})` : 'Amount'}
            name="amount"
            value={amount}
            error={amountError}
            onChange={setAmount}
          />
          <TextField
            label="Recipient"
            name="recipient"
            autoComplete="off"
            spellCheck={false}
            value={recipient}
            error={recipientError ?? undefined}
            onChange={(e) => setRecipient(e.target.value)}
          />
          <BuildError error={built.error} fieldShown={fieldShown} />
          <SendButton
            label="Bridge out"
            missing={missing}
            transaction={built.value}
            blocked={fee.blocked}
            state={state}
          />
        </>
      }
    >
      <TransactionPreview transaction={built.value} />
      <FeeChoice
        provider={provider}
        address={address}
        transaction={built.value}
        selection={fee}
        sidRate={sidRate}
        legs={legs}
      />
      <SentResult state={state} />
    </SurfaceFrame>
  );
}
