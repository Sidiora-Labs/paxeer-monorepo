'use client';

import { Dialog, Button, ApprovalSummary } from '@/components/ui/primitives';
import { Copy } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useWallet, WalletNotReadyError } from '@/wallet/WalletProvider';
import { useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import { transferTransaction } from '@/wallet/session';
import { useLocale } from '@/providers/LocaleProvider';

export interface SendConfirmationProps {
  triggerLabel?: string;
  token?: { symbol: string; iconUrl?: string | null; address?: string; decimals?: number };
  amount?: string;
  to?: string;
  networkName?: string;
  chainId?: number;
  loading?: boolean;
  onConfirm?: () => Promise<void> | void;
  onOpen?: () => boolean;
  disabled?: boolean;
  fee?:
    | {
        amountPax: string;
        mode: string;
        nonce: number | null;
        source: string;
      }
    | 'unavailable'
    | null;
}

export const SendConfirmation = ({
  triggerLabel = 'Send',
  token,
  amount,
  to,
  networkName = 'Paxeer Network',
  chainId: requestedChain,
  loading = false,
  onConfirm,
  onOpen,
  disabled = false,
  fee = null,
}: SendConfirmationProps) => {
  const { p, t } = useLocale();
  const wallet = useWallet();
  const register = useReviewedRequest();
  const releaseRef = useRef<(() => void) | null>(null);
  useEffect(() => () => releaseRef.current?.(), []);
  const chainId = wallet.chainId;
  const snapshotRef = useRef<{
    epoch: number;
    address: string;
    amount: string | undefined;
    to: string | undefined;
    chain: number;
    tokenAddress: string | undefined;
    decimals: number | undefined;
  } | null>(null);
  const current = () => {
    const snapshot = snapshotRef.current;
    return (
      snapshot !== null &&
      wallet.isWriteCurrent(snapshot.epoch, snapshot.address, snapshot.chain) &&
      wallet.status === 'ready' &&
      snapshot.epoch === wallet.writeEpoch &&
      snapshot.address === wallet.address &&
      snapshot.chain === wallet.chainId &&
      snapshot.amount === amount &&
      snapshot.to === to &&
      snapshot.tokenAddress === token?.address &&
      snapshot.decimals === token?.decimals &&
      (requestedChain === undefined || requestedChain === snapshot.chain)
    );
  };
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen && !current()) {
      snapshotRef.current = null;
      setIsOpen(false);
    }
  }, [
    isOpen,
    wallet.status,
    wallet.writeEpoch,
    wallet.address,
    wallet.chainId,
    amount,
    to,
    requestedChain,
    token?.address,
    token?.decimals,
  ]);

  useEffect(() => {
    if (!isOpen) {
      releaseRef.current?.();
      releaseRef.current = null;
    }
  }, [isOpen]);

  const handleConfirm = async () => {
    if (!current()) {
      snapshotRef.current = null;
      setIsOpen(false);
      throw new WalletNotReadyError('confirm send');
    }
    const snapshot = snapshotRef.current!;
    let release: (() => void) | undefined;
    let transaction: ReturnType<typeof transferTransaction> | undefined;
    try {
      transaction = transferTransaction(
        {
          to: snapshot.to ?? '',
          value: snapshot.amount ?? '',
          tokenAddress: snapshot.tokenAddress,
          decimals: snapshot.decimals,
        },
        snapshot.chain
      );
    } catch {
      transaction = undefined;
    }
    releaseRef.current?.();
    if (transaction) {
      release = register({ kind: 'transaction', account: snapshot.address, transaction });
      releaseRef.current = release;
    }
    try {
      if (onConfirm) await onConfirm();
      setIsOpen(false);
    } finally {
      release?.();
      if (releaseRef.current === release) releaseRef.current = null;
    }
  };

  const handleOpen = useCallback(() => {
    if (
      disabled ||
      wallet.status !== 'ready' ||
      !wallet.address ||
      wallet.chainId === null ||
      (requestedChain !== undefined && requestedChain !== wallet.chainId)
    )
      return;
    if (onOpen && !onOpen()) return;
    snapshotRef.current = {
      epoch: wallet.writeEpoch,
      address: wallet.address,
      chain: wallet.chainId,
      amount,
      to,
      tokenAddress: token?.address,
      decimals: token?.decimals,
    };
    previousFocusRef.current = document.activeElement as HTMLElement;
    setIsOpen(true);
  }, [
    disabled,
    onOpen,
    wallet.status,
    wallet.address,
    wallet.chainId,
    wallet.writeEpoch,
    amount,
    to,
    requestedChain,
    token?.address,
    token?.decimals,
  ]);

  const handleClose = useCallback(() => {
    releaseRef.current?.();
    releaseRef.current = null;
    setIsOpen(false);
    previousFocusRef.current?.focus();
  }, []);

  const handleCopyAddress = useCallback(async () => {
    if (!to) return;
    try {
      await navigator.clipboard.writeText(to);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable
    }
  }, [to]);

  const rows = [
    { label: 'Token', value: token?.symbol ?? 'PAX' },
    { label: 'Amount', value: `${amount ?? '—'} ${token?.symbol ?? 'PAX'}`, emphasis: true },
    { label: 'To', value: to ?? '—' },
    { label: 'Network', value: `${networkName} (${chainId})` },
    {
      label: p.maximumFee,
      value: fee === 'unavailable' ? 'Unavailable' : fee ? `${fee.amountPax} PAX` : p.estimating,
    },
    {
      label: p.feeMode,
      value:
        fee === 'unavailable' ? 'Unavailable' : fee ? `${fee.mode} · ${fee.source}` : p.estimating,
    },
    {
      label: p.nonce,
      value:
        fee === 'unavailable'
          ? 'Unavailable'
          : fee
            ? String(fee.nonce ?? p.automatic)
            : p.estimating,
    },
  ];

  return (
    <>
      <Button className="w-full max-w-sm" onClick={handleOpen} disabled={disabled}>
        {triggerLabel}
      </Button>
      <Dialog open={isOpen} onClose={handleClose} title={p.confirmSend}>
        <div className="wallet-space-y-4">
          <ApprovalSummary rows={rows} />
          <Button variant="quiet" onClick={handleCopyAddress} aria-label="Copy address">
            <Copy className="h-4 w-4" aria-hidden="true" />
            {copied ? 'Copied' : 'Copy address'}
          </Button>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="secondary" onClick={handleClose}>
              {t.common.cancel}
            </Button>
            <Button onClick={handleConfirm} disabled={loading}>
              {loading ? t.tx.submitting : p.confirmSend}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
};
