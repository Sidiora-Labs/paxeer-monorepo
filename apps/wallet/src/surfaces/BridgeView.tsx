'use client';

import { useMemo, useState } from 'react';
import { bridge, type IntentLeg, type BridgeModule, type ModuleTransaction } from '@paxeer/wallet';
import { TextField } from '@/components/ui/primitives';
import { FeeChoice } from './FeeChoice';
import {
  AmountField,
  BuildError,
  checkField,
  SendButton,
  SentResult,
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
  const precision = Number(parseSurfaceId(decimals, 8));
  return module.bridgeOut(
    parseSurfaceId(chain, 64),
    asset,
    parseSurfaceAmount(amount, precision),
    recipient
  );
}

export function BridgeView({ sidRate, legs }: BridgeViewProps) {
  const { provider, address } = useSurfaceWallet();
  const surfaceModule = useMemo(() => (provider ? bridge(provider) : null), [provider]);
  const fee = useFeeSelection(provider, address);
  const state = useModuleSend(surfaceModule, provider, address, fee);
  const [chain, setChain] = useState('');
  const [asset, setAsset] = useState('');
  const [decimals, setDecimals] = useState('18');
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');

  const built = useMemo(() => {
    if (!surfaceModule) return { value: null, error: null };
    return buildOrError<ModuleTransaction | null>(() => {
      if (!chain || !asset || !amount || !recipient) return null;
      return buildBridgeOut(surfaceModule, chain, asset, amount, decimals, recipient);
    });
  }, [surfaceModule, chain, asset, decimals, amount, recipient]);

  const chainError = checkField(chain, (text) => parseSurfaceId(text, 64));
  const decimalsError = checkField(decimals, (text) => parseSurfaceAmount('0', Number(parseSurfaceId(text, 8))));
  const amountError = decimalsError
    ? null
    : checkField(amount, (text) => parseSurfaceAmount(text, Number(decimals)));
  const fieldShown = Boolean(chainError || decimalsError || amountError);

  const missing = !chain
    ? 'Enter the destination chain'
    : !asset
      ? 'Enter the asset address'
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
          <TextField
            label="Asset address"
            name="asset"
            autoComplete="off"
            spellCheck={false}
            value={asset}
            onChange={(e) => setAsset(e.target.value)}
          />
          <TextField
            label="Asset decimals"
            name="decimals"
            inputMode="numeric"
            value={decimals}
            error={decimalsError ?? undefined}
            onChange={(e) => setDecimals(e.target.value)}
          />
          <AmountField
            label="Amount"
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
