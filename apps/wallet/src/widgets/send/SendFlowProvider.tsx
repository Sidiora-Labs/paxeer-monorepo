'use client';

/**
 * Send flow state for the life of one send sheet.
 *
 * The sheet's frames are siblings (root, `to`, `to/amount`, review, result), so the flow cannot be a React
 * context above them. The root frame runs the hooks (form, tokens, fee preview, scan handling, reload recovery)
 * and publishes the result into a store keyed by the sheet; every page of the same sheet reads it with
 * `useSendFlow()`. Pages never remount the form.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ethers } from 'ethers';
import type { ShellRoute } from '@/domains/shell';
import { useFrameInfo, useShell } from '@/widgets/shell/useShell';
import { useWallet } from '@/providers/WalletProvider';
import { useContacts } from '@/hooks/useContacts';
import { WalletNotReadyError } from '@/wallet/WalletProvider';
import { getActiveRpcUrl } from '@/lib/constants';
import { parseEip681 } from '@/lib/eip681';
import { readFeePreview, useSendWidgetState, type FeePreview } from './sendState';
import { useReviewedSendRequest } from './approval-adapter';
import { sendRetryRoute } from './sendRetryRoute';
import {
  canPlanSendEntry,
  continueEntry,
  feeShortfall,
  isRejection,
  pagesTo,
  planSendEntry,
  tokenKey,
  type FeeShortfall,
  type SendEntryInput,
  type SendEntryPlan,
  type SendStep,
} from './sendEntry';
import type { SendableToken } from './useSendableTokens';

export const CONTEXT_CHANGED = 'The wallet or network changed. Review the request again before sending.';
export const CHAIN_MISMATCH =
  'Switch the wallet and selected network to the same chain before sending.';
export const SCANNER_OVERLAY = 'send-scanner';
export const FEE_INFO_OVERLAY = 'send-fee-info';

type SendRoute = Extract<ShellRoute, { name: 'send' }>;
export type SendWidgetState = ReturnType<typeof useSendWidgetState>;

export interface SendFlow {
  state: SendWidgetState;
  /** The entry's required tokens and optional chain are known; the opening step has been applied. */
  resolved: boolean;
  recipientLabel: string;
  recipientError: string;
  setRecipientError(message: string): void;
  /** Sets `to` (lowercased when valid) and its display label. */
  setRecipient(address: string, label?: string): void;
  /** Error notice of the frame (context changed, chain mismatch of an entry). */
  notice: string;
  setNotice(message: string): void;
  /** Chain id of a prefilled entry made on another chain. */
  chainMismatch: string | null;
  feePreview: FeePreview | 'unavailable' | null;
  /** The fee preview kept from the moment of Confirm, for the result page. */
  sentFee: FeePreview | null;
  shortfall: FeeShortfall | null;
  submitting: boolean;
  rejected: boolean;
  /** Message of a send that failed before a hash. */
  failure: string | null;
  chooseToken(token: SendableToken): void;
  /** Validates the amount step, keeps the snapshot and pushes review. */
  openReview(): boolean;
  confirm(): Promise<void>;
  /** The review snapshot still matches the wallet, network and values. */
  reviewValid: boolean;
  /** Leaves an outdated review with the context-changed notice. */
  leaveReview(): void;
  scan(data: string): void;
  retry(): void;
  finish(terminal: boolean): void;
  /** Marks a terminal result, so that a drag dismiss clears the stored transfer too. */
  setTerminal(terminal: boolean): void;
  push(page: string): void;
}

/* ------------------------------------------------------------------ store */

const LOOSE = 'send:loose';
const flows = new Map<string, SendFlow>();
const listeners = new Map<string, Set<() => void>>();

function emit(id: string) {
  listeners.get(id)?.forEach((listener) => listener());
}

function subscribeTo(id: string) {
  return (listener: () => void) => {
    let set = listeners.get(id);
    if (!set) listeners.set(id, (set = new Set()));
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  };
}

/** The flow of the send sheet this frame belongs to; null until its root has published. */
export function useSendFlow(): SendFlow | null {
  const id = useFrameInfo()?.sheetId ?? LOOSE;
  const subscribe = useCallback((listener: () => void) => subscribeTo(id)(listener), [id]);
  return useSyncExternalStore(
    subscribe,
    () => flows.get(id) ?? null,
    () => null
  );
}

/* ------------------------------------------------------------------ root */

interface Snapshot {
  epoch: number;
  address: string;
  chain: number;
  amount: string;
  to: string;
  tokenAddress: string | undefined;
  decimals: number | undefined;
}

export function useSendFlowRoot(route: SendRoute): SendFlow {
  const frame = useFrameInfo();
  const id = frame?.sheetId ?? LOOSE;
  const shell = useShell();
  const wallet = useWallet();
  const { contacts } = useContacts();
  const [tokenChoice, setTokenChoice] = useState<string | undefined>(route.token);
  const state = useSendWidgetState(tokenChoice);
  const { form, activeAccount, activeNetwork, tokens, tokensLoading, selectedToken } = state;
  const register = useReviewedSendRequest();

  const [recipientLabel, setRecipientLabel] = useState('');
  const [recipientError, setRecipientError] = useState('');
  const [notice, setNotice] = useState('');
  const [chainMismatch, setChainMismatch] = useState<string | null>(null);
  const [held, setHeld] = useState<{ to?: string; amount?: string }>(() => ({
    to: route.to,
    amount: route.amount,
  }));
  const [feePreview, setFeePreview] = useState<FeePreview | 'unavailable' | null>(null);
  const [sentFee, setSentFee] = useState<FeePreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [rejected, setRejected] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [resolved, setResolved] = useState(false);
  const openingPagesPushed = useRef(false);
  const snapshot = useRef<Snapshot | null>(null);
  const finishing = useRef(false);
  const terminal = useRef(false);
  const afterOverlay = useRef<(() => void) | null>(null);
  const pendingScan = useRef<{ amount: boolean } | null>(null);
  const [, setTick] = useState(0);
  const selectedTokenRef = useRef(selectedToken);
  selectedTokenRef.current = selectedToken;

  const push = useCallback((page: string) => shell.pushSheetPage(page), [shell]);
  const pushAll = useCallback(
    (step: SendStep) => {
      for (const page of pagesTo(step)) shell.pushSheetPage(page);
    },
    [shell]
  );

  const takeSnapshot = useCallback(
    (to: string, amount: string, token?: SendableToken | null): boolean => {
      if (wallet.status !== 'ready' || !wallet.address || wallet.chainId === null) return false;
      snapshot.current = {
        epoch: wallet.writeEpoch,
        address: wallet.address,
        chain: wallet.chainId,
        amount,
        to,
        tokenAddress: (token ?? selectedTokenRef.current)?.address,
        decimals: (token ?? selectedTokenRef.current)?.decimals,
      };
      return true;
    },
    [wallet.status, wallet.address, wallet.chainId, wallet.writeEpoch]
  );

  const snapshotCurrent = () => {
    const kept = snapshot.current;
    return (
      kept !== null &&
      wallet.isWriteCurrent(kept.epoch, kept.address, kept.chain) &&
      wallet.status === 'ready' &&
      kept.epoch === wallet.writeEpoch &&
      kept.address === wallet.address &&
      kept.chain === wallet.chainId &&
      kept.amount === form.amount &&
      kept.to === form.to &&
      kept.tokenAddress === selectedToken?.address &&
      kept.decimals === selectedToken?.decimals &&
      kept.chain === activeNetwork.chainId
    );
  };

  const applyPlan = useCallback(
    (plan: SendEntryPlan) => {
      if (plan.token) {
        setTokenChoice(tokenKey(plan.token));
        state.setSelectedToken(plan.token);
      }
      form.setTo(plan.to);
      form.setAmount(plan.amount);
      const recipient = (plan.to || plan.held.to)?.toLowerCase();
      setRecipientLabel(
        state.accounts.find((account) => account.address.toLowerCase() === recipient)?.name ||
          contacts.find((contact) => contact.address.toLowerCase() === recipient)?.name ||
          ''
      );
      setRecipientError(plan.recipientError ?? '');
      setHeld(plan.held);
      setChainMismatch(plan.chainMismatch ?? null);
      if (plan.step === 'to/amount/review') takeSnapshot(plan.to, plan.amount, plan.token);
    },
    // state.setSelectedToken is rebuilt every render; the plan applies once per call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.setTo, form.setAmount, takeSnapshot, state.setSelectedToken, state.accounts, contacts]
  );

  /* Entries without an explicit chain can open while the wallet's chain answer is pending. */
  useEffect(() => {
    // The form resets when the sender arrives. Consume the entry in that sender's context.
    if (resolved || !activeAccount) return;
    const context = {
      tokens,
      activeChainId: activeNetwork.chainId,
      walletChainId: wallet.chainId,
    };
    if (!canPlanSendEntry(route, context, tokensLoading)) return;
    setResolved(true);
    if (form.transfer) {
      // Reload or reopen with a stored transfer: its result page shows.
      if (frame?.isTop && !openingPagesPushed.current) {
        openingPagesPushed.current = true;
        shell.pushSheetPage('result');
      }
      return;
    }
    const entry: SendEntryInput = {
      token: route.token,
      to: route.to,
      amount: route.amount,
      chain: route.chain,
    };
    if (!entry.token && !entry.to && !entry.amount && !entry.chain) return;
    const plan = planSendEntry(entry, context);
    applyPlan(plan);
    // Mount effects can replay; the opening entry adds its history only once.
    if (frame?.isTop && !openingPagesPushed.current) {
      openingPagesPushed.current = true;
      pushAll(plan.step);
    }
  }, [
    resolved,
    activeAccount,
    tokensLoading,
    wallet.chainId,
    form.transfer,
    frame?.isTop,
    shell,
    route.token,
    route.to,
    route.amount,
    route.chain,
    tokens,
    activeNetwork.chainId,
    applyPlan,
    pushAll,
  ]);

  /* Fee preview: 300 ms after the last change of token, recipient or amount. */
  useEffect(() => {
    if (!selectedToken || !activeAccount?.address || !form.to || !form.amount) {
      setFeePreview(null);
      return;
    }
    setFeePreview(null);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const preview = await readFeePreview(
          new ethers.JsonRpcProvider(getActiveRpcUrl()),
          activeAccount.address,
          selectedToken.address
        );
        if (!cancelled) setFeePreview(preview);
      } catch {
        if (!cancelled) setFeePreview('unavailable');
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedToken, activeAccount?.address, form.to, form.amount, activeNetwork.chainId]);

  /* Dirty: input typed and nothing submitted. */
  const dirty = !finishing.current && !form.transfer && Boolean(form.to || form.amount);
  useEffect(() => {
    shell.setDirty(dirty);
  }, [dirty, shell]);

  /* Work that waits for an overlay to close through history (scanner → amount step). */
  useEffect(() => {
    if (shell.location.overlay !== null) return;
    const run = afterOverlay.current;
    if (!run) return;
    afterOverlay.current = null;
    run();
  });

  /* A scan's result, once the state it set has rendered. */
  useEffect(() => {
    const scanned = pendingScan.current;
    if (!scanned) return;
    pendingScan.current = null;
    if (state.scanError) return;
    setRecipientLabel('');
    setRecipientError('');
    if (scanned.amount && form.amount) {
      afterOverlay.current = () => shell.pushSheetPage('to/amount');
      setTick((value) => value + 1);
    }
  });

  /* A drag dismiss of a terminal result clears the stored transfer, like Done. */
  const clearTransfer = form.clearTransfer;
  useEffect(
    () => () => {
      if (terminal.current) clearTransfer();
    },
    [clearTransfer]
  );

  const paxToken = tokens.find((token) => !token.address) ?? null;
  const shortfall =
    feePreview && feePreview !== 'unavailable' && selectedToken
      ? feeShortfall({
          feeWei: feePreview.feeWei,
          paxBalanceRaw: tokensLoading ? null : (paxToken?.balanceRaw ?? null),
          sendsPax: !selectedToken.address,
          amount: form.amount,
        })
      : null;

  const contextChanged = () => {
    snapshot.current = null;
    setNotice(CONTEXT_CHANGED);
    shell.pop();
  };

  const flow: SendFlow = {
    state,
    resolved,
    recipientLabel,
    recipientError,
    setRecipientError,
    setRecipient(address, label) {
      const trimmed = address.trim();
      form.setTo(ethers.isAddress(trimmed) ? trimmed.toLowerCase() : address);
      setRecipientLabel(label ?? '');
      setRecipientError('');
    },
    notice,
    setNotice,
    chainMismatch,
    feePreview,
    sentFee,
    shortfall,
    submitting,
    rejected,
    failure,
    chooseToken(token) {
      setNotice('');
      // A manual choice consumes the entry before a pending token read can reapply it.
      if (route.chain === undefined) setResolved(true);
      setTokenChoice(tokenKey(token));
      state.setSelectedToken(token);
      if (held.to || held.amount) {
        const plan = continueEntry(token, held);
        applyPlan(plan);
        pushAll(plan.step);
        return;
      }
      if (form.amount && selectedToken && tokenKey(selectedToken) !== tokenKey(token)) form.setAmount('');
      push('to');
    },
    openReview() {
      setNotice('');
      setRejected(false);
      if (!state.validateBeforeConfirm()) {
        if (wallet.chainId === null || wallet.chainId !== activeNetwork.chainId)
          setNotice(CHAIN_MISMATCH);
        return false;
      }
      if (!takeSnapshot(form.to, form.amount)) {
        setNotice(CONTEXT_CHANGED);
        return false;
      }
      push('to/amount/review');
      return true;
    },
    reviewValid: snapshotCurrent(),
    leaveReview() {
      contextChanged();
    },
    async confirm() {
      if (submitting) return;
      setRejected(false);
      try {
        if (!snapshotCurrent()) throw new WalletNotReadyError('confirm send');
      } catch {
        contextChanged();
        return;
      }
      const kept = snapshot.current;
      if (!kept || !selectedToken || !activeAccount) return;
      setSubmitting(true);
      const keptFee = feePreview && feePreview !== 'unavailable' ? feePreview : null;
      const release = register({
        account: kept.address,
        chainId: kept.chain,
        to: kept.to,
        value: kept.amount,
        tokenAddress: kept.tokenAddress,
        decimals: kept.decimals,
      });
      /* While the send is signed and submitted the shell keeps the sheet in place (S1). */
      const releaseHold = shell.hold('send');
      let outcome: Awaited<ReturnType<SendWidgetState['submit']>>;
      try {
        outcome = await state.submit();
      } finally {
        release();
        releaseHold();
        setSubmitting(false);
      }
      if (outcome.status === 'sent') {
        setSentFee(keptFee);
        setFailure(null);
        shell.replace({ screen: 'send', page: 'result' });
      } else if (outcome.status === 'failed') {
        if (isRejection(outcome.error)) {
          setRejected(true);
          return;
        }
        setSentFee(keptFee);
        setFailure(
          outcome.error instanceof Error && outcome.error.message
            ? outcome.error.message
            : 'Transaction failed'
        );
        shell.replace({ screen: 'send', page: 'result' });
      } else {
        contextChanged();
      }
    },
    scan(data) {
      let amount = false;
      try {
        const parsed = parseEip681(data);
        amount = Boolean(
          parsed && (parsed.value !== undefined || parsed.amount !== undefined || parsed.uint256 !== undefined)
        );
      } catch {
        amount = false;
      }
      pendingScan.current = { amount };
      state.handleScan(data);
      setTick((value) => value + 1);
    },
    retry() {
      const transfer = form.transfer;
      const entry: SendEntryInput = transfer
        ? sendRetryRoute(transfer)
        : {
            token: selectedToken ? tokenKey(selectedToken) : undefined,
            to: form.to,
            amount: form.amount,
            chain: String(activeNetwork.chainId),
          };
      terminal.current = false;
      if (transfer) form.clearTransfer();
      setFailure(null);
      setSentFee(null);
      const plan = planSendEntry(entry, {
        tokens,
        activeChainId: activeNetwork.chainId,
        walletChainId: wallet.chainId,
      });
      applyPlan(plan);
      if (plan.chainMismatch) setNotice(CHAIN_MISMATCH);
      shell.replace({ screen: 'send', page: plan.step === 'root' ? 'to' : plan.step });
    },
    finish(isTerminal) {
      finishing.current = true;
      shell.setDirty(false);
      if (isTerminal) {
        terminal.current = false;
        form.clearTransfer();
      }
      shell.closeSheet();
    },
    setTerminal(isTerminal) {
      terminal.current = isTerminal;
    },
    push,
  };

  /* Publish: the value is set during render; listeners hear of it after commit. */
  flows.set(id, flow);
  useLayoutEffect(() => {
    emit(id);
  });
  useEffect(
    () => () => {
      flows.delete(id);
      emit(id);
    },
    [id]
  );
  return flow;
}
