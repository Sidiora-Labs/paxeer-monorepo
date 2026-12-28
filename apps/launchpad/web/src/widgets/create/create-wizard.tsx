'use client';
import { explorerTransactionUrl } from '@/core/explorer';
import { ReceiptMarket, rememberLaunch, ownsPublication } from './receipt-market';
import { launchpadGeometry } from '@/app/presentation-tokens';

import { displayCoinText } from '@/utils/coin-text';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  useAccount,
  usePublicClient,
  useSignMessage,
  useSwitchChain,
  useWalletClient,
} from 'wagmi';
import {
  formatUnits,
  parseUnits,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { ArrowRight, ExternalLink, Eye, Rocket } from 'lucide-react';
import { useReadOpticalRegistryGetAllOpticals } from '@/core/network/contracts';
import { useRuntimeAuthority } from '@/core/runtime-authority';
import { poolPath } from '@/core/app-foundation/navigation';
import { useAuthModal } from '@/shell/auth-modal-store';
import { useAccountSession } from '../profile/use-account-session';
import { accountSession, requireAccount } from '../profile/account-transport';
import { Button, DisclosureRow, FormField, NoticeBar } from '@/ui/primitives';
import { buttonClass } from '@/ui/primitives/button';
import { formatPrice, formatTokenAmount, formatUsdl, shortAddress } from '@/utils/format';
import { creationNotSent } from './creation-adapters';
import { actionFailed, grantFailed, orderNotSent } from '../trading/transaction-controls/order-wallet';
import { plainCopy, plainLaunchError, plainLaunchStatus } from './launch-copy';
import {
  runtimeCreationAdmission,
  runtimeApprovalHeadWait,
  ApprovalHeadWaitError,
  KnownCapabilityAdmissionError,
} from './cap-admission';
import {
  ChainCreationAdapter,
  creationFunding,
  type AccountScope,
  type FundingRead,
} from './creation-adapters';
import { CreationController, type LaunchState } from './creation-controller';
import type { TradeDeployment } from '@/widgets/trading/transaction-controls/providers';
import {
  CreationStorage,
  validateCreationDraft,
  type CreationDraftV2,
  type LaunchAttempt,
} from './creation-storage';
import { CreateFormFields, firstBuyAmountProblem } from './create-form-fields';
import { PurchaseRecoveryControl } from './purchase-recovery-control';
import { CoinPreviewCard } from './coin-preview-card';
import { buyMinimum } from './launch-order';
import { FeeSummary, fundingCopy } from './fee-summary';
import { LaunchProgress, type LaunchStep } from './launch-progress';
import { deriveLaunchSteps, fundingPlanForSummary } from './launch-steps';
import { MediaDropzone } from './media-dropzone';
import { MediaRuleLegend } from './media-rule-legend';
import type { StagedMedia } from './media-validation';
import {
  STANDARD_OPTICAL,
  type OpticalRegistryState,
} from './optical-preset-picker';
import { feeStrategyLabel } from './strategy-picker';
import { useCreatePrefill } from './use-create-prefill';

plainCopy(actionFailed, grantFailed, creationNotSent, orderNotSent);

const idle: LaunchState = { phase: 'draft', busy: false, message: '' };
const identityErrorKeys = new Set([
  'creator',
  'chainId',
  'draftId',
  'updatedAt',
  'draft',
]);
const launchStateLabel: Record<LaunchAttempt['state'], string> = {
  signing_locked: 'waiting for wallet',
  outcome_unknown: 'needs a check',
  submitted: 'confirming',
  resolved: 'live',
  reverted: 'failed',
};
const rewardsLine: Record<number, string> = {
  0: 'Creator rewards go to you',
  1: 'Creator rewards are burned',
  2: 'Creator rewards go to holders',
  3: 'Creator rewards go to liquidity providers',
};
const purchaseSettled = new Set<LaunchAttempt['purchaseState']>([
  'not_requested',
  'skipped',
  'confirmed',
]);

function blankDraft(creator: string): CreationDraftV2 {
  return {
    draftId: crypto.randomUUID(),
    version: 2,
    creator,
    chainId: 125,
    name: '',
    symbol: '',
    description: '',
    tags: [],
    socialLinks: [],
    uploadRefs: [],
    firstBuyRaw: '0',
    opticalSelection: STANDARD_OPTICAL,
    updatedAt: Date.now(),
    feeStrategy: 0,
  };
}

function hasContent(draft: CreationDraftV2): boolean {
  return Boolean(
    draft.name ||
      draft.symbol ||
      draft.description ||
      draft.socialLinks.length ||
      draft.stagedMedia ||
      draft.firstBuyRaw !== '0' ||
      draft.feeStrategy !== 0,
  );
}

/**
 * A field that already holds a value (restored draft, carried-over typing, query
 * prefill) has its validation shown even before this session edits it; only the
 * empty fields of a pristine form stay quiet until the user touches them.
 */
function holdsValue(draft: CreationDraftV2 | null, key: string): boolean {
  if (!draft) return false;
  const value = (draft as unknown as Record<string, unknown>)[key];
  if (value === undefined || value === null) return false;
  if (key === 'opticalSelection') return value !== STANDARD_OPTICAL;
  if (key === 'firstBuyRaw') return value !== '0';
  if (typeof value === 'string') return value.length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function carryOver(
  target: CreationDraftV2,
  source: CreationDraftV2,
): CreationDraftV2 {
  return {
    ...target,
    name: source.name,
    symbol: source.symbol,
    description: source.description,
    socialLinks: source.socialLinks,
    feeStrategy: source.feeStrategy,
    firstBuyRaw: source.firstBuyRaw,
    ...(source.stagedMedia ? { stagedMedia: source.stagedMedia } : {}),
    updatedAt: Date.now(),
  };
}

function TxLink({
  hash,
  label = 'View transaction',
}: {
  hash: string;
  label?: string;
}) {
  const href = explorerTransactionUrl(hash);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline"
    >
      {label}
      <ExternalLink aria-hidden="true" className="size-icon-sm" />
      <span className="sr-only">, opens in a new tab</span>
    </a>
  );
}

/**
 * A text link at the end of a notice sentence. On phones it keeps its drawn height, so the notice keeps its
 * line, and the hit area gives it the 44 px touch target.
 */
export function NoticeLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link prefetch={false} href={href} data-keeps-size className={buttonClass({ variant: 'link', size: 'sm', className: 'sl-hit-area' })}>
      <span>{children}</span>
    </Link>
  );
}

function Consent({
  id,
  checked,
  onChange,
  children,
  disabled,
}: {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      htmlFor={id}
      className="flex items-start gap-2 text-xs text-text-muted"
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--sl-accent)]"
      />
      <span>{children}</span>
    </label>
  );
}

export default function CreateWizard() {
  const router = useRouter();
  const { openModal } = useAuthModal();
  const account = useAccountSession();
  const prefill = useCreatePrefill();
  const { authority, unavailableReason } = useRuntimeAuthority();
  const authorityRef = useRef(authority);
  authorityRef.current = authority;
  const { address, chainId } = useAccount();
  const publicClient = usePublicClient();
  const { data: wallet } = useWalletClient();
  const { signMessageAsync } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();
  const scope = useRef<AccountScope>({
    creator: address ?? '',
    chainId: chainId ?? 0,
    epoch: 0,
  });
  if (
    scope.current.creator !== (address?.toLowerCase() ?? '') ||
    scope.current.chainId !== (chainId ?? 0)
  ) {
    scope.current = {
      creator: address?.toLowerCase() ?? '',
      chainId: chainId ?? 0,
      epoch: scope.current.epoch + 1,
    };
  }

  const [draft, setDraft] = useState<CreationDraftV2 | null>(() =>
    blankDraft(''),
  );
  // Drafts store URLs without field names. Keep field-specific refusals tied to this edit.
  const [socialEdit, setSocialEdit] = useState<{ links: string[]; accepted: string[] } | null>(null);
  const refusedLinks = socialEdit && socialEdit.links === draft?.socialLinks &&
    socialEdit.accepted.length !== socialEdit.links.length ? socialEdit : null;
  const draftRef = useRef<CreationDraftV2 | null>(null);
  draftRef.current = draft;
  const [state, setState] = useState<LaunchState>(idle);
  const [history, setHistory] = useState<LaunchAttempt[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [error, setError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [fundingError, setFundingError] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState<FundingRead | null>(null);
  const [firstBuy, setFirstBuy] = useState('');
  const [amountError, setAmountError] = useState('');
  const [recovered, setRecovered] = useState<{ intentId: string; file: File }>();
  const [staged, setStaged] = useState<StagedMedia | null>(null);
  const stagedRef = useRef<StagedMedia | null>(null);
  stagedRef.current = staged;
  const [imageSkipped, setImageSkipped] = useState(false);
  const [metadataSkipped, setMetadataSkipped] = useState(false);
  const [recoveryHash, setRecoveryHash] = useState('');
  const [slippage, setSlippage] = useState(100);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const [newConsent, setNewConsent] = useState(false);
  const [verifiedPools, setVerifiedPools] = useState<string[]>([]);
  const [historyOffset, setHistoryOffset] = useState(0n);
  const [historyExhausted, setHistoryExhausted] = useState(false);
  const launchedHere = useRef(false);
  const navigated = useRef(false);
  const autoUploaded = useRef<string | null>(null);
  const autoReviewed = useRef(false);
  const prefillApplied = useRef(false);

  const {
    data: opticalsData,
    isPending: registryPending,
    error: registryError,
  } = useReadOpticalRegistryGetAllOpticals({ offset: 0n, limit: 50n });
  const registeredOpticals = useMemo(
    () =>
      Array.isArray(opticalsData)
        ? opticalsData.filter(
            (value): value is string => typeof value === 'string',
          )
        : [],
    [opticalsData],
  );
  const registry: OpticalRegistryState = registryError
    ? { state: 'error', message: registryError.message }
    : registryPending
      ? { state: 'loading' }
      : { state: 'ready' };

  const signRef = useRef(signMessageAsync);
  signRef.current = signMessageAsync;
  // The controller follows the authority's content, not the object carrying it: a
  // refreshed authority with the same trade deployment keeps the controller (and any
  // review in flight). Admission and the approval head wait read the latest
  // authority through authorityRef.
  const tradeDeploymentKey = authority
    ? JSON.stringify(authority.tradeDeployment)
    : '';
  const tradeDeployment = useMemo(
    () =>
      tradeDeploymentKey
        ? (JSON.parse(tradeDeploymentKey) as TradeDeployment)
        : undefined,
    [tradeDeploymentKey],
  );
  const controller = useMemo(() => {
    if (
      typeof window === 'undefined' ||
      !address ||
      !publicClient ||
      !wallet ||
      !tradeDeployment
    )
      return null;
    const roles = authorityRef.current?.network.network.addresses;
    if (!roles) return null;
    const deployment = {
      chainId: 125,
      router: tradeDeployment.router,
      usdl: tradeDeployment.usdl,
      usdlSpender: tradeDeployment.spender,
      poolRegistry: tradeDeployment.registry,
      quoter: tradeDeployment.quoter,
      factory: roles.SidioraFactory!,
      protocolConfig: roles.ProtocolConfig!,
      opticalRegistry: roles.OpticalRegistry!,
      revision: tradeDeployment.revision,
      tradeDeployment,
    };
    const chain = new ChainCreationAdapter(
      publicClient as PublicClient,
      wallet as WalletClient,
      deployment,
      () => scope.current,
      async (candidate, account, stage) => {
        const current = authorityRef.current;
        if (!current)
          throw new KnownCapabilityAdmissionError(
            'Committed creation authority is unavailable.',
          );
        await runtimeCreationAdmission(current, deployment)(
          candidate,
          account,
          stage,
        );
      },
      async (blockNumber, signal) => {
        const current = authorityRef.current;
        if (!current) throw new ApprovalHeadWaitError();
        await runtimeApprovalHeadWait(current)(blockNumber, signal);
      },
      () => {
        const current = authorityRef.current;
        return current?.revision.revisionSha256 === deployment.revision &&
          Date.now() < current.expiresAt;
      },
    );
    return new CreationController(
      chain,
      new CreationStorage(address),
      (message) =>
        signRef.current({
          message,
          account: scope.current.creator as `0x${string}`,
        }),
    );
  }, [address, publicClient, wallet, tradeDeployment]);

  useEffect(() => {
    setState(idle);
    setError('');
    setAmountError('');
    setFundingError(null);
    setLastRead(null);
    setRecoveryChecked(false);
    setNewConsent(false);
    setHistory([]);
    setHistoryLoaded(false);
    setVerifiedPools([]);
    setHistoryOffset(0n);
    setHistoryExhausted(false);
    setImageSkipped(false);
    setMetadataSkipped(false);
    autoReviewed.current = false;
    launchedHere.current = false;
    navigated.current = false;
    autoUploaded.current = null;
    if (!controller || !address) {
      const current = draftRef.current;
      setDraft(current ? { ...current, creator: '' } : blankDraft(''));
      return;
    }
    const unsubscribe = controller.subscribe(() =>
      setState({ ...controller.state }),
    );
    let live = true;
    const creator = address.toLowerCase();
    const typed = draftRef.current;
    let value: CreationDraftV2;
    try {
      const restored = controller.storage.restoreDraft();
      value =
        typed && hasContent(typed)
          ? carryOver(restored ?? blankDraft(creator), typed)
          : (restored ?? blankDraft(creator));
    } catch (cause) {
      setError(
        plainLaunchError(
          cause,
          "Your saved draft couldn't be loaded. Start fresh",
        ),
      );
      value =
        typed && hasContent(typed)
          ? carryOver(blankDraft(creator), typed)
          : blankDraft(creator);
    }
    setDraft(value);
    setFirstBuy(
      value.firstBuyRaw === '0'
        ? ''
        : formatUnits(BigInt(value.firstBuyRaw), 6),
    );
    controller.storage
      .history()
      .then(async (rows) => {
        if (!live) return;
        setHistory(rows);
        const pending = rows.find(
          (row) => !row.deliberateNew && row.state !== 'reverted',
        );
        if (pending) {
          // Start the verified image read with recovery. The receipt can render
          // on this route well before the coin page mounts.
          void controller.storedImage(pending).then(file => {
            if (live && file) setRecovered({ intentId: pending.intentId, file });
          }).catch(() => {});
          setDraft(pending.draft);
          setFirstBuy(
            pending.draft.firstBuyRaw === '0'
              ? ''
              : formatUnits(BigInt(pending.draft.firstBuyRaw), 6),
          );
          try {
            launchedHere.current = pending.state === 'submitted' ||
              Boolean(pending.batchId && !pending.createTxHash);
            await controller.resume(pending.intentId);
          } catch (cause) {
            if (live)
              setError(
                plainLaunchError(
                  cause,
                  'Your last launch is still confirming. Check it below',
                ),
              );
          }
        }
        if (live) setHistoryLoaded(true);
      })
      .catch((cause) => {
        if (!live) return;
        setError(
          plainLaunchError(cause, "Your past launches can't load right now"),
        );
        setHistoryLoaded(true);
      });
    return () => {
      live = false;
      unsubscribe();
      if (ownsPublication(controller)) return;
      controller.invalidate('Wallet connection changed.');
      controller.dispose();
    };
  }, [controller, address]);

  useEffect(() => {
    if (
      !controller ||
      !draft ||
      !address ||
      draft.creator !== address.toLowerCase()
    )
      return;
    const save = () => {
      try {
        controller.storage.saveDraft(draft);
      } catch (cause) {
        setError(
          plainLaunchError(cause, "Your draft couldn't be saved. Try again"),
        );
      }
    };
    const timer = setTimeout(save, 1000);
    window.addEventListener('kindle:preserve-nonsecret-drafts', save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('kindle:preserve-nonsecret-drafts', save);
    };
  }, [controller, draft, address]);

  useEffect(() => {
    controller?.invalidate(
      'Wallet account or chain changed. The launch is reviewed again with the creator.',
    );
  }, [controller, chainId]);

  useEffect(() => {
    if (!controller || !state.reviewed) return;
    const timer = setTimeout(
      () =>
        controller.invalidate(
          'Creation review expired. Fees, balances and gas are refreshed before signing.',
        ),
      Math.max(0, state.reviewed.reviewedAt + 30000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [controller, state.reviewed]);

  useEffect(() => {
    if (state.reviewed) setLastRead(state.reviewed.read);
  }, [state.reviewed]);

  useEffect(
    () => () => {
      if (stagedRef.current) URL.revokeObjectURL(stagedRef.current.previewUrl);
    },
    [],
  );

  const attempt = state.attempt;
  const locked = account.authenticating || (state.busy && state.phase !== 'draft') || (!!attempt && !attempt.deliberateNew);

  // Validation copy is shown only for fields the user has edited (or the service
  // rejected); a pristine form must not open covered in error states.
  const [touched, setTouched] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const edit = useCallback(
    <K extends keyof CreationDraftV2>(key: K, value: CreationDraftV2[K]) => {
      autoReviewed.current = false;
      setLastRead(null);
      controller?.invalidate();
      setFundingError(null);
      setTouched((current) =>
        current.has(key) ? current : new Set(current).add(key),
      );
      setDraft((current) =>
        current ? { ...current, [key]: value, updatedAt: Date.now() } : current,
      );
    },
    [controller],
  );

  useEffect(() => {
    if (
      prefill.feeStrategy === null ||
      prefillApplied.current ||
      !draft ||
      locked
    )
      return;
    prefillApplied.current = true;
    if (draft.feeStrategy !== prefill.feeStrategy)
      edit('feeStrategy', prefill.feeStrategy);
  }, [prefill.feeStrategy, draft, locked, edit]);

  const perform = useCallback(
    async (action: () => Promise<unknown>) => {
      setError('');
      try {
        await action();
        if (controller) setHistory(await controller.storage.history());
      } catch (cause) {
        setError(plainLaunchError(cause));
      }
    },
    [controller],
  );

  function stage(next: StagedMedia | null) {
    setStaged((current) => {
      if (current && current !== next) URL.revokeObjectURL(current.previewUrl);
      return next;
    });
    setImageSkipped(false);
    edit('stagedMedia', next?.descriptor);
  }

  const rawErrors: Record<string, string> = {
    ...(draft ? validateCreationDraft(draft) : {}),
    ...(refusedLinks ? { socialLinks: 'Fix the highlighted links' } : {}),
    ...(state.fieldErrors ?? {}),
    ...(amountError ? { firstBuyRaw: amountError } : {}),
  };
  const fieldErrors = Object.fromEntries(
    Object.entries(rawErrors).filter(([key]) => !identityErrorKeys.has(key)),
  );
  const visibleErrors = Object.fromEntries(
    Object.entries(fieldErrors).filter(
      ([key]) =>
        touched.has(key) ||
        holdsValue(draft, key) ||
        Boolean(state.fieldErrors?.[key]) ||
        Boolean(amountError && key === 'firstBuyRaw'),
    ),
  );
  const connected = Boolean(address && chainId === 125 && controller);
  const missing: string[] = [];
  if (draft && !draft.name.trim()) missing.push('a name');
  if (draft && !draft.symbol.trim()) missing.push('a ticker');
  if (!staged) missing.push('an image');
  const formComplete =
    Object.keys(fieldErrors).length === 0 && missing.length === 0;
  const reviewed = state.reviewed;
  const read = reviewed?.read ?? lastRead;
  const plan = fundingPlanForSummary(attempt, read);

  const opticalReason = useCallback((presetId: string) => {
    if (presetId === STANDARD_OPTICAL) return null;
    return (
      validateCreationDraft({
        ...(draftRef.current ?? blankDraft('')),
        opticalSelection: presetId,
      }).opticalSelection ?? null
    );
  }, []);

  useEffect(() => {
    if (
      !controller ||
      !draft ||
      !connected ||
      !formComplete ||
      !historyLoaded ||
      attempt ||
      state.busy ||
      state.reviewed ||
      autoReviewed.current
    )
      return;
    autoReviewed.current = true;
    controller
      .reviewDraft(draft, true)
      .catch((cause) => {
        if (draftRef.current === draft)
          setFundingError(plainLaunchError(cause, "Fees can't load right now. Try again"));
      });
  }, [
    controller,
    draft,
    connected,
    formComplete,
    historyLoaded,
    attempt,
    state.busy,
    state.reviewed,
  ]);

  useEffect(() => {
    if (
      !controller ||
      !attempt ||
      attempt.state !== 'resolved' ||
      !state.resolutionVerified ||
      state.busy ||
      launchedHere.current ||
      attempt.metadataAssetId ||
      attempt.metadataPatch ||
      attempt.metadataStatus === 'published' ||
      !staged ||
      imageSkipped
    )
      return;
    if (autoUploaded.current === attempt.intentId) return;
    autoUploaded.current = attempt.intentId;
    void perform(() => controller.uploadLogo(attempt.intentId, staged.file));
  }, [
    controller,
    attempt,
    state.resolutionVerified,
    state.busy,
    staged,
    imageSkipped,
    perform,
  ]);

  const prepare = useCallback(() => {
    if (!controller || !reviewed || attempt || state.busy) return;
    // A failure here is retried, with the normal error handling, on click.
    void controller.chain.warmOrder(reviewed.draft, reviewed.scope, reviewed.read).catch(() => {});
  }, [controller, reviewed, attempt, state.busy]);

  useEffect(prepare, [prepare]);

  const metadataSettled = Boolean(
    attempt &&
      ((attempt.metadataStatus === 'published' && state.publicationVerified) ||
        metadataSkipped),
  );
  const pricing = useRef('');
  useEffect(() => {
    if (!controller || !attempt || !metadataSettled || !state.resolutionVerified ||
        attempt.purchaseState !== 'review_required' || state.busy || state.quote ||
        !Number.isInteger(slippage) || slippage < 1 || slippage > 5000) return;
    const key = `${attempt.intentId}:${slippage}`;
    if (pricing.current === key) return;
    const timer = setTimeout(() => {
      pricing.current = key;
      void perform(() => controller.reviewPurchase(attempt.intentId, slippage));
    }, 150);
    return () => clearTimeout(timer);
  }, [controller, attempt, metadataSettled, state.resolutionVerified, state.busy, state.quote, slippage, perform]);
  const launchSettled = Boolean(
    attempt &&
      attempt.state === 'resolved' &&
      state.resolutionVerified &&
      attempt.poolAddress &&
      metadataSettled &&
      purchaseSettled.has(attempt.purchaseState),
  );

  useEffect(() => {
    if (
      !launchedHere.current ||
      !state.resolutionVerified ||
      !attempt?.poolAddress ||
      attempt.state !== 'resolved' ||
      !purchaseSettled.has(attempt.purchaseState)
    )
      return;
    if (navigated.current || !controller || state.busy) return;
    if (state.receipt?.pool === attempt.poolAddress) {
      rememberLaunch({ ...state.receipt, image: staged?.file ?? (recovered?.intentId === attempt.intentId ? recovered.file : undefined) }, controller, attempt);
    }
    navigated.current = true;
    router.push(poolPath(125, attempt.poolAddress));
  }, [controller, attempt, router, staged, recovered, state.receipt, state.resolutionVerified, state.busy]);

  async function launch() {
    if (!controller || !draft || account.authenticating) return;
    const launchScope = scope.current;
    if (!account.session) {
      await account.authenticate();
      // authenticate reports refusal through the hook. Never launch on refusal
      // or continue a review for a different wallet or draft.
      if (!accountSession() || scope.current !== launchScope || draftRef.current !== draft) return;
    }
    const current = reviewed && Date.now() - reviewed.reviewedAt < 30000
      ? reviewed : await controller.reviewDraft(draft, true);
    const funding = creationFunding(current.read);
    if (!['approval_required', 'signable'].includes(funding.state))
      throw new Error(fundingCopy[funding.state]);
    // A capability or allowance change must not silently upgrade a single
    // confirmation to a permanent allowance.
    if (funding.state === 'approval_required' && !current.read.order?.atomic &&
        (plan?.state !== 'approval_required' || read?.order?.atomic)) {
      throw new Error('Review the updated USDL approval before creating.');
    }
    requireAccount(launchScope.creator);
    let submitted;
    try {
      submitted = await controller.create(staged?.file);
    } catch (error) {
      if (!controller.state.attempt) autoReviewed.current = false;
      throw error;
    }
    if (submitted.approvalHash) {
      if (controller.state.approvalStage !== 'confirmed') return;
      const refreshed = await controller.reviewDraft(draft, true);
      if (creationFunding(refreshed.read).state !== 'signable')
        throw new Error('Approval confirmed. Try creating again in a moment.');
      submitted = await controller.create(staged?.file);
    }
    launchedHere.current = true;
    await controller.resume(submitted.intentId);
  }

  function primaryAction(): {
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    reason?: string;
  } | null {
    if (attempt && !attempt.deliberateNew) {
      if (attempt.state === 'resolved' && state.resolutionVerified) return null;
      if (attempt.state === 'reverted') return {label: 'Creation failed', disabled: true};
      const pending = state.phase === 'approving' ? 'Approving USDL...' :
        state.phase === 'signing' ? 'Confirm in your wallet' : 'Creating coin...';
      return state.busy ? {label: pending, disabled: true} : null;
    }
    if (!address)
      return {
        label: 'Connect wallet to create',
        onClick: () => openModal('create'),
      };
    if (chainId !== 125)
      return {
        label: 'Switch to Paxeer',
        onClick: () =>
          void switchChainAsync({ chainId: 125 }).catch((cause) =>
            setError(
              plainLaunchError(
                cause,
                "Your wallet didn't switch networks. Try again",
              ),
            ),
          ),
      };
    if (!controller)
      return {
        label: 'Create coin',
        disabled: true,
        reason: unavailableReason ?? 'Reconnect your wallet to create',
      };
    if (!draft) return null;
    if (Object.keys(visibleErrors).length > 0)
      return {
        label: 'Create coin',
        disabled: true,
        reason: 'Fix the highlighted fields first',
      };
    if (missing.length > 0)
      return {
        label: 'Create coin',
        disabled: true,
        reason: `Add ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0]} to continue`,
      };
    if (Object.keys(fieldErrors).length > 0)
      return {
        label: 'Create coin',
        disabled: true,
        reason: 'Fix the highlighted fields first',
      };
    if (
      plan &&
      (plan.state === 'insufficient_usdl' || plan.state === 'insufficient_gas')
    )
      return {
        label: 'Create coin',
        disabled: true,
        reason: fundingCopy[plan.state],
      };
    return {
      label: account.authenticating ? 'Sign in with your wallet' : state.busy && !error ? 'Checking costs...' : 'Create coin',
      onClick: () => void perform(launch),
      disabled: account.authenticating || state.busy || !historyLoaded || !read || !!fundingError,
    };
  }

  function buildSteps(): LaunchStep[] {
    const descriptions = deriveLaunchSteps({
      phase: state.phase,
      approvalStage: state.approvalStage,
      attempt,
      plan,
      firstBuyRaw: draft?.firstBuyRaw,
      resolutionVerified: state.resolutionVerified,
      publicationVerified: state.publicationVerified,
      imageSkipped,
      metadataSkipped,
      metadataSettled,
    });
    const steps: LaunchStep[] = [...descriptions];
    steps[0] = { ...steps[0], label: 'USDL allowance' };
    if (attempt?.batchId && attempt.state !== 'resolved') {
      steps[0] = { ...steps[0], status: 'pending', detail: 'Included in launch' };
    }
    if (state.phase === 'approving') {
      steps[0] = { ...steps[0], status: 'active', detail: state.approvalStage === 'submitted' ? 'Confirming...' : 'Confirm in your wallet' };
      if (attempt?.approvalHash) {
        steps[0].body = (
          <div className="flex items-center gap-3">
            <TxLink hash={attempt.approvalHash} label="View approval" />
            {!state.busy ? (
              <Button variant="secondary" size="sm"
                onClick={() => void perform(() => controller!.resume(attempt.intentId))}>
                Check again
              </Button>
            ) : null}
          </div>
        );
      }
      steps[1] = { ...steps[1], status: 'pending', detail: undefined };
      return steps;
    }
    if (!attempt) return steps;
    const [, createStep, imageStep, metadataStep, buyStep] = descriptions;
    const a = attempt;
    steps[1] = {
      ...createStep,
      body: a.batchId && !a.createTxHash ? (
        <Button variant="secondary" size="sm" disabled={state.busy}
          onClick={() => void perform(() => controller!.resume(a.intentId))}>
          Check batch
        </Button>
      ) : createStep.showRecoveryForm ? (
        <>
          <p className="text-xs text-text-muted">
            We couldn&apos;t tell if your wallet sent this. Check your
            wallet&apos;s activity. If it was sent, paste the transaction ID
            here so you don&apos;t create the same coin twice.
          </p>
          <FormField
            id="create-recovery-hash"
            label="Transaction ID"
            mono
            surface="surface-2"
            inputProps={{
              value: recoveryHash,
              spellCheck: false,
              autoComplete: 'off',
              placeholder: '0x',
              onChange: (event) => setRecoveryHash(event.target.value.trim()),
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={state.busy || !/^0x[0-9a-fA-F]{64}$/.test(recoveryHash)}
              onClick={() =>
                void perform(() =>
                  controller!.attachRecoveredHash(a.intentId, recoveryHash),
                )
              }
            >
              Continue
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={state.busy}
              onClick={() => void perform(() => controller!.resume(a.intentId))}
            >
              Check again
            </Button>
          </div>
        </>
      ) : a.createTxHash ? (
        <div className="flex flex-wrap items-center gap-3">
          <TxLink hash={a.createTxHash} />
          {a.state !== 'reverted' ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={state.busy}
              loading={state.busy}
              onClick={() => void perform(() => controller!.resume(a.intentId))}
            >
              Check again
            </Button>
          ) : null}
        </div>
      ) : undefined,
    };

    const differentImage =
      staged &&
      a.draft.stagedMedia &&
      staged.descriptor.sha256 !== a.draft.stagedMedia.sha256;
    steps[2] = {
      ...imageStep,
      body:
        imageStep.status === 'active' ? (
          <>
            {staged ? (
              <div className="flex flex-wrap items-center gap-3">
                <img
                  src={staged.previewUrl}
                  alt=""
                  width={launchpadGeometry.images.wallet}
                  height={launchpadGeometry.images.wallet}
                  decoding="async"
                  className="size-12 rounded-sm object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-text">
                    {staged.descriptor.name}
                  </p>
                  {differentImage ? (
                    <p className="text-xs text-warning">
                      This isn&apos;t the image you picked before. This one will
                      be used.
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={state.busy}
                  loading={state.busy}
                  onClick={() =>
                    void perform(() =>
                      controller!.uploadLogo(a.intentId, staged.file),
                    )
                  }
                >
                  Upload image
                </Button>
              </div>
            ) : (
              <MediaDropzone
                id="create-media-resume"
                staged={null}
                onStaged={stage}
                onClear={() => stage(null)}
                remembered={a.draft.stagedMedia ?? null}
                disabled={state.busy}
                headline="Select your coin image"
              />
            )}
            <p className="text-xs text-text-faint">
              Your wallet may ask you to sign in first. This is free.
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={state.busy}
              onClick={() => setImageSkipped(true)}
            >
              Continue without an image
            </Button>
          </>
        ) : undefined,
    };

    steps[3] = {
      ...metadataStep,
      body:
        metadataStep.status === 'active' ? (
          <>
            <p className="text-xs text-text-muted">
              Adds your description, links and image to the coin page. Your
              wallet asks you to sign a message. This is free.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={state.busy}
                loading={state.busy}
                onClick={() =>
                  void perform(() => controller!.publish(a.intentId))
                }
              >
                {a.metadataStatus === 'published'
                  ? 'Check again'
                  : a.metadataOperationId
                    ? 'Try again'
                    : 'Save details'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={state.busy}
                onClick={() => setMetadataSkipped(true)}
              >
                Skip for now
              </Button>
              {a.tokenAddress ? (
                <Button
                  variant="link"
                  size="sm"
                  href={`/tokens/${a.tokenAddress}/metadata`}
                >
                  Edit later
                </Button>
              ) : null}
            </div>
          </>
        ) : undefined,
    };

    const quote = state.quote;
    steps[4] = {
      ...buyStep,
      body:
        buyStep.status === 'active' || buyStep.status === 'error' ? (
          <>
            {!['signing_locked', 'outcome_unknown', 'submitted'].includes(
              a.purchaseState,
            ) ? (
              <p className="text-xs text-text-muted">
                Be the first to buy your coin. It&apos;s already live, so you
                can skip this.
              </p>
            ) : null}
            <FormField
              id="create-slippage"
              label="Slippage"
              surface="surface-2"
              helper="100 = 1%. Between 1 and 5000"
              inputProps={{
                type: 'number',
                min: 1,
                max: 5000,
                value: slippage,
                disabled:
                  state.busy ||
                  !!a.purchaseTxHash ||
                  ['signing_locked', 'outcome_unknown'].includes(
                    a.purchaseState,
                  ),
                onChange: (event) => {
                  setSlippage(Number(event.target.value));
                  controller?.invalidate(
                    'Purchase slippage changed. Request a new quote.',
                  );
                },
              }}
            />
            {!a.purchaseTxHash &&
            ['signing_locked', 'outcome_unknown'].includes(a.purchaseState) &&
            controller ? (
              <PurchaseRecoveryControl
                controller={controller}
                intentId={a.intentId}
                busy={state.busy}
                perform={perform}
              />
            ) : !a.purchaseTxHash ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={state.busy}
                  onClick={() =>
                    void perform(() =>
                      controller!.reviewPurchase(a.intentId, slippage),
                    )
                  }
                >
                  Refresh price
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={state.busy}
                  onClick={() =>
                    void perform(() => controller!.skipPurchase(a.intentId))
                  }
                >
                  Skip
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <TxLink hash={a.purchaseTxHash} label="View buy" />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={state.busy}
                  onClick={() =>
                    void perform(() => controller!.resumePurchase(a.intentId))
                  }
                >
                  Check again
                </Button>
                {a.purchaseState === 'failed' ? (
                  <Button
                    variant="ghost"
                    size="md"
                    disabled={state.busy}
                    onClick={() =>
                      void perform(() => controller!.skipPurchase(a.intentId))
                    }
                  >
                    Skip
                  </Button>
                ) : null}
              </div>
            )}
            {quote &&
            ![
              'signing_locked',
              'outcome_unknown',
              'submitted',
              'confirmed',
            ].includes(a.purchaseState) ? (
              <div className="flex flex-col gap-2 rounded-md bg-surface-3 p-3">
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-text-faint">You pay</dt>
                  <dd className="text-right">{formatUsdl(quote.amountInRaw)}</dd>
                  <dt className="text-text-faint">You receive</dt>
                  <dd
                    data-numeric
                    data-purchase-raw={quote.amountOutRaw}
                    className="text-right tabular-nums text-text"
                  >
                    {formatTokenAmount(quote.amountOutRaw, quote.decimals ?? 18, { compact: false, maxFraction: 6 })} {displayCoinText(a.draft.symbol, a.tokenAddress)}
                  </dd>
                  <dt className="text-text-faint">Minimum received</dt>
                  <dd
                    data-numeric
                    data-purchase-raw={quote.minOutRaw}
                    className="text-right tabular-nums text-text"
                  >
                    {formatTokenAmount(quote.minOutRaw, quote.decimals ?? 18, { compact: false, maxFraction: 6 })} {displayCoinText(a.draft.symbol, a.tokenAddress)}
                  </dd>
                  <dt className="text-text-faint">Price impact</dt>
                  <dd
                    data-numeric
                    className="text-right tabular-nums text-text"
                  >
                    {(quote.priceImpactBps / 100).toFixed(2)}%
                  </dd>
                  <dt className="text-text-faint">Price per coin</dt>
                  <dd className="text-right">{formatPrice(Number(formatUnits(BigInt(quote.amountInRaw), 6)) / Number(formatUnits(BigInt(quote.amountOutRaw), quote.decimals ?? 18)))}</dd>
                  <dt className="text-text-faint">Fee</dt>
                  <dd className="text-right">{formatUsdl(quote.feeRaw ?? '0')}</dd>
                </dl>
                {quote.needsApproval ? <p className="text-xs">{quote.sequential ? 'Confirm once to allow unlimited USDL spending and buy.' : quote.atomic ? 'Includes approval for this amount.' : 'First buy grants unlimited USDL spending. The buy follows automatically after approval.'}</p> : null}
                {quote.priceImpactBps >= 500 || quote.slippageBps >= 500 ? <p className="text-xs text-warning">High price risk. Check the minimum before buying.</p> : null}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={state.busy}
                  loading={state.busy}
                  onClick={() =>
                    void perform(async () => {
                      pricing.current = '';
                      await controller!.buy(a.intentId, true, true);
                      await controller!.resumePurchase(a.intentId);
                    })
                  }
                >
                  Buy
                </Button>
              </div>
            ) : null}
          </>
        ) : undefined,
    };
    return steps;
  }

  function visibleSteps() {
    const bundled = Boolean(attempt?.launchBuy ?? read?.order?.buy);
    const separateApproval = state.phase === 'approving' || state.approvalStage === 'confirmed' ||
      (plan?.state === 'approval_required' && !read?.order?.atomic && !read?.order?.sequential);
    return buildSteps().filter(step => {
      if (step.id === 'approve') return separateApproval;
      if (step.id === 'first-buy') return !bundled && step.status !== 'skipped';
      if (step.id === 'image' || step.id === 'metadata')
        return attempt?.state === 'resolved' && step.status !== 'skipped';
      return true;
    }).map(step => step.id === 'create' && bundled
      ? { ...step, label: 'Create coin and make first buy' } : step);
  }

  if (launchedHere.current && state.resolutionVerified && state.receipt &&
      state.receipt.pool === attempt?.poolAddress && purchaseSettled.has(attempt.purchaseState)) {
    return <div className="p-2 sm:p-3"><ReceiptMarket launch={{ ...state.receipt, image: staged?.file ?? (recovered?.intentId === attempt.intentId ? recovered.file : undefined) }} /></div>;
  }

  const action = primaryAction();
  const preview = (heading: boolean) => (
    <CoinPreviewCard
      frame="reference"
      heading={heading}
      name={draft?.name ?? ''}
      symbol={draft?.symbol ?? ''}
      description={draft?.description ?? ''}
      image={staged?.previewUrl ?? null}
      creator={address ? shortAddress(address) : 'Your wallet'}
      strategy={draft?.feeStrategy ?? 0}
      socialLinks={refusedLinks?.accepted ?? draft?.socialLinks ?? []}
    />
  );
  const showProgress = Boolean(attempt || reviewed || lastRead || state.busy || state.approvalStage);

  return (
    <div data-create-text className="@container/create mx-auto w-full max-w-4xl px-4 py-4 lg:px-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {/* The chain link sits under the title as a quiet text link, so it never shares a line with the preview heading beside it. */}
          <div className="flex flex-col items-start gap-1">
            <h1 className="text-md font-semibold text-text">Create new coin</h1>
            {/* Keeps its text line on phones; the hit area gives it the 44 px touch target. */}
            <Link
              prefetch={false}
              href="/create/chain"
              data-keeps-size
              className="sl-hit-area inline-flex items-center gap-1 rounded-sm text-sm font-medium text-text-muted hover:text-text hover:underline"
            >
              Launch a chain and token instead
              <ArrowRight aria-hidden="true" className="size-icon-md rtl:rotate-180" />
            </Link>
          </div>

          {draft ? (
            <CreateFormFields
              draft={draft}
              errors={visibleErrors}
              locked={locked}
              onEdit={edit}
              onSocialChange={(links, accepted) => {
                setSocialEdit({ links, accepted });
                edit('socialLinks', links);
              }}
              registeredOpticals={registeredOpticals}
              registry={registry}
              opticalReason={opticalReason}
              media={
                <div className="flex min-w-0 flex-col gap-2">
                  <MediaDropzone
                    id="create-media"
                    staged={staged}
                    onStaged={stage}
                    onClear={() => stage(null)}
                    remembered={draft.stagedMedia ?? null}
                    disabled={locked}
                    footer={<MediaRuleLegend />}
                  />
                  {visibleErrors.stagedMedia ? (
                    <p role="alert" className="text-sm text-danger">
                      {visibleErrors.stagedMedia}
                    </p>
                  ) : null}
                </div>
              }
            />
          ) : null}

          <section
            aria-labelledby="create-costs-title"
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-0.5">
              <h2
                id="create-costs-title"
                className="text-base font-semibold text-text"
              >
                Cost to create
              </h2>
              <p className="text-sm text-text-muted">
                A 1 USDL creation fee, plus your first buy if you add one
              </p>
            </div>
            <div data-create-card className="flex flex-col gap-4 rounded-sm bg-surface-1 p-4">
            {draft ? (
              <FormField
                id="create-first-buy"
                className="gap-2"
                label="Buy your coin first (USDL)"
                optional
                error={visibleErrors.firstBuyRaw ?? null}
                helper={attempt && !attempt.launchBuy && attempt.draft.firstBuyRaw !== '0'
                  ? 'This saved launch has a separate first buy.'
                  : 'Your coin and first buy go through together. If either fails, both are cancelled.'}
                inputProps={{
                  value: firstBuy,
                  dir: 'ltr',
                  inputMode: 'decimal',
                  disabled: locked,
                  placeholder: '0.00',
                  onChange: (event) => {
                    const value = event.target.value;
                    setFirstBuy(value);
                    try {
                      const problem = firstBuyAmountProblem(value);
                      if (problem) throw new Error(problem);
                      edit(
                        'firstBuyRaw',
                        value ? parseUnits(value, 6).toString() : '0',
                      );
                      setAmountError('');
                    } catch (cause) {
                      controller?.invalidate('Invalid first purchase amount.');
                      setAmountError(
                        cause instanceof Error &&
                          cause.message === firstBuyAmountProblem(value)
                          ? cause.message
                          : 'Enter a valid amount',
                      );
                    }
                  },
                }}
              />
            ) : null}
            {read?.order?.buy && draft && !attempt ? (
              <p className="text-sm text-text-muted">
                Minimum received at 1% slippage:{' '}
                <bdi dir="ltr" className="whitespace-nowrap font-semibold tabular-nums text-text">
                  {formatTokenAmount(buyMinimum(read.order.buy), 6, { compact: false, maxFraction: 6 })} {displayCoinText(draft.symbol, undefined)}
                </bdi>
              </p>
            ) : null}
            <FeeSummary
              read={read}
              plan={plan}
              submitted={!!attempt}
              firstBuyRaw={draft?.firstBuyRaw ?? '0'}
              stale={!reviewed && !!lastRead}
              error={fundingError}
              action={
                connected && formComplete && !attempt ? (
                  <Button
                    variant="ghost"
                    size="md"
                    disabled={state.busy}
                    onClick={() =>
                      void perform(async () => {
                        setFundingError(null);
                        await controller!.reviewDraft(draft!, true);
                      })
                    }
                  >
                    Refresh
                  </Button>
                ) : null
              }
            />
            {!address ? (
              <p role="status" className="text-sm text-text-muted">
                You can fill in everything now. A wallet is only needed when you
                create.
              </p>
            ) : chainId !== 125 ? (
              <NoticeBar tone="warning" announce wrap>
                Your wallet is on the wrong network. Switch to Paxeer to create.
              </NoticeBar>
            ) : !controller ? (
              <NoticeBar tone="warning" announce wrap>
                {unavailableReason === 'Getting ready, one moment'
                  ? 'Getting ready. You can create in a moment.'
                  : unavailableReason ?? 'Reconnect your wallet to create'}
                <NoticeLink href="/explore">Browse coins</NoticeLink>
              </NoticeBar>
            ) : null}
            <DisclosureRow
              id="create-preview-row"
              label="Preview"
              icon={Eye}
              open={previewOpen}
              onToggle={setPreviewOpen}
              className="min-w-0 lg:hidden"
            >
              {preview(false)}
            </DisclosureRow>
            {action ? (
              <div data-create-action className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  size="md"
                  icon={<Rocket />}
                  className="font-semibold disabled:bg-accent disabled:text-on-accent disabled:opacity-60 [&>span]:whitespace-normal"
                  disabled={action.disabled}
                  loading={state.busy || account.authenticating}
                  onPointerEnter={prepare}
                  onFocus={prepare}
                  onClick={action.onClick}
                  aria-describedby={
                    action.reason ? 'create-primary-reason' : undefined
                  }
                >
                  {action.label}
                </Button>
                {action.reason ? (
                  <p
                    id="create-primary-reason"
                    className="text-center text-sm text-text-muted"
                  >
                    {action.reason}
                  </p>
                ) : null}
                {connected && !attempt && !account.session ? (
                  <p role="status" className="text-center text-sm text-text-muted">
                    Sign a free message to sign in so we can publish your image and details. Then confirm the launch in your wallet.
                  </p>
                ) : null}
                {draft && !attempt ? (
                  <p className="text-center text-xs text-text-faint">
                    <span>
                      {rewardsLine[draft.feeStrategy] ??
                        `Creator rewards go to ${feeStrategyLabel(draft.feeStrategy).toLowerCase()}`}. Creating costs 1 USDL.{' '}
                    </span>
                    {plan?.state === 'approval_required'
                      ? read?.order?.sequential
                        ? 'Confirm once to allow unlimited USDL spending and create your coin.'
                        : read?.order?.atomic
                        ? 'One confirmation includes USDL approval for this launch.'
                        : 'Approve unlimited USDL spending, then confirm creation in your wallet.'
                      : plan?.state === 'signable' ? 'Confirm once in your wallet.' : null}
                  </p>
                ) : null}
                {error && !attempt ? <p role="alert" className="text-center text-sm text-danger">{error}</p> : null}
                {!account.session && account.error && !attempt ? <p role="alert" className="text-center text-sm text-danger">{account.error}</p> : null}
              </div>
            ) : null}
            {attempt?.state === 'resolved' && state.resolutionVerified && attempt.poolAddress && !launchSettled ? (
              <NoticeBar tone={attempt.purchaseState === 'failed' ? 'warning' : 'success'} announce wrap>
                {attempt.purchaseState === 'failed'
                  ? 'Your coin is live, but your first buy failed.'
                  : attempt.purchaseState === 'confirmed' ? 'Coin created and first buy confirmed.' : 'Your coin is live.'}{' '}
                <NoticeLink href={poolPath(125, attempt.poolAddress)}>View coin</NoticeLink>
              </NoticeBar>
            ) : null}
            {showProgress ? (
              <LaunchProgress
                steps={visibleSteps()}
                message={error && error === state.message ? '' : plainLaunchStatus(state.message)}
                busy={state.busy}
              />
            ) : null}
            {launchSettled && attempt?.poolAddress ? (
              <NoticeBar
                tone="success"
                variant="card"
                title="Your coin is live"
                announce
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    href={poolPath(125, attempt.poolAddress)}
                  >
                    View coin
                  </Button>
                }
              >
                Anyone can buy it now. Share it to get your first buyers!
              </NoticeBar>
            ) : null}
            {error && (attempt || !action) ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            {attempt && !attempt.deliberateNew && controller ? (
              <DisclosureRow
                id="create-separate-launch"
                label="Create a different coin instead"
              >
                <div className="flex flex-col gap-3">
                  <p className="text-xs text-text-muted">
                    You have a launch in progress above. To make sure you
                    don&apos;t create the same coin twice, check it first.
                  </p>
                  <Consent
                    id="create-recovery-checked"
                    checked={recoveryChecked}
                    onChange={setRecoveryChecked}
                  >
                    I checked the launch above and my wallet&apos;s activity
                  </Consent>
                  <Consent
                    id="create-new-consent"
                    checked={newConsent}
                    onChange={setNewConsent}
                  >
                    I want to create a new, separate coin
                  </Consent>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={state.busy || !recoveryChecked || !newConsent}
                    onClick={() =>
                      void perform(async () => {
                        await controller.deliberateNew(
                          attempt.intentId,
                          recoveryChecked,
                          newConsent,
                        );
                        setDraft(carryOver(blankDraft(address!), draft!));
                        setImageSkipped(false);
                        setMetadataSkipped(false);
                        setRecoveryChecked(false);
                        setNewConsent(false);
                        setLastRead(null);
                        setRecoveryHash('');
                        autoReviewed.current = false;
                        autoUploaded.current = null;
                        launchedHere.current = false;
                        navigated.current = false;
                      })
                    }
                  >
                    Start a new coin
                  </Button>
                </div>
              </DisclosureRow>
            ) : null}
            {controller && address ? (
              <DisclosureRow
                id="create-history"
                className="[&>summary]:text-start [&>summary]:text-base"
                label="Your past launches"
                trailing={
                  history.length > 0 ? (
                    <span className="text-sm font-semibold tabular-nums text-text-muted">
                      {history.length}
                    </span>
                  ) : null
                }
              >
                <div className="flex flex-col gap-3">
                  {history.length === 0 ? (
                    <p className="text-sm text-text-muted">
                      No coins created from this browser yet
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {history.map((row) => (
                        <li key={row.intentId}>
                          <button
                            type="button"
                            disabled={state.busy}
                            onClick={() =>
                              void perform(() =>
                                controller.resume(row.intentId),
                              )
                            }
                            className="flex min-h-14 w-full items-center justify-between gap-3 rounded-sm px-2 py-2 text-start text-base text-text transition-colors duration-fast hover:bg-surface-hover disabled:text-text-disabled"
                          >
                            <span className="min-w-0 font-semibold [overflow-wrap:anywhere]" title={`${displayCoinText(row.draft.name, row.tokenAddress)} $${displayCoinText(row.draft.symbol, row.tokenAddress)}`}>
                              {displayCoinText(row.draft.name, row.tokenAddress) || 'Untitled'}{' '}
                              <span className="block text-sm font-normal text-text-muted">
                                ${displayCoinText(row.draft.symbol, row.tokenAddress)}
                              </span>
                            </span>
                            <span className="shrink-0 text-sm text-text-muted">
                              {launchStateLabel[row.state]}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={state.busy || historyExhausted}
                      onClick={() =>
                        void perform(async () => {
                          const page = await controller.chain.createdPools(
                            address,
                            historyOffset,
                          );
                          setVerifiedPools((previous) => [
                            ...previous,
                            ...page,
                          ]);
                          setHistoryOffset(
                            (previous) => previous + BigInt(page.length),
                          );
                          setHistoryExhausted(page.length < 25);
                        })
                      }
                    >
                      Show coins I created
                    </Button>
                    {historyExhausted ? (
                      <p role="status" className="text-xs text-text-faint">
                        {verifiedPools.length === 0
                          ? 'No coins created with this wallet yet'
                          : 'All your coins are shown'}
                      </p>
                    ) : null}
                    {verifiedPools.map((pool) => (
                      <Button
                        key={pool}
                        variant="link"
                        size="sm"
                        href={poolPath(125, pool)}
                      >
                        {shortAddress(pool)}
                      </Button>
                    ))}
                  </div>
                </div>
              </DisclosureRow>
            ) : null}
            </div>
          </section>
        </div>

        <aside className="hidden min-w-0 shrink-0 lg:sticky lg:top-[calc(var(--shell-top)+var(--sl-space-4))] lg:block lg:w-64">
          {preview(true)}
        </aside>
      </div>
    </div>
  );
}
