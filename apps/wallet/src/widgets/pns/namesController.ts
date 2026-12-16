'use client';

/**
 * The state of the name service views. One controller runs per open name flow (it owns the one registration
 * session and the one search); the pages of the flow read it from the store below.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import {
  fetchAddressName,
  fetchDomainDetail,
  fetchOwnedDomains,
  getWebsite,
  PNS_CHAIN_ID,
  PNS_TLD,
  REGISTRATION_DURATION_1Y,
  type PNSDetailedDomain,
  type PNSDomain,
} from '@/lib/pns';
import {
  buildRenewName,
  buildTransferName,
  buildSetWebsite,
  buildSetPrimaryName,
  NameBuildStaleError,
  type NameSingleBuild,
} from '@/lib/pns-build';
import {
  useNameSigner,
  signReviewedName,
  nameBuildProvider,
  type NameRegister,
} from './approval-adapter';
import { configuredPnsController } from './pnsRegistration';
import { usePnsSearch } from './usePnsSearch';
import { usePnsRegistration, type PnsRegistrationContext } from './usePnsRegistration';
import { nameActionError } from './outcomes';
import { NAMES_WORDING as W } from './wording';

export type NamesTab = 'register' | 'mynames';
export type RegStep = 'committing' | 'waiting' | 'registering' | 'done' | 'error';
export type DurationOption = { value: string; label: string; seconds: number };

export const DURATIONS: readonly DurationOption[] = [
  { value: '1', label: '1 year', seconds: REGISTRATION_DURATION_1Y },
  { value: '2', label: '2 years', seconds: REGISTRATION_DURATION_1Y * 2 },
  { value: '3', label: '3 years', seconds: REGISTRATION_DURATION_1Y * 3 },
  { value: '5', label: '5 years', seconds: REGISTRATION_DURATION_1Y * 5 },
];

export const WEBSITE_DIGEST = /^0x[0-9a-fA-F]{64}$/;

export function sanitizeQuery(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]/g, '');
}

export function labelOf(name: string): string {
  return name.replace(new RegExp(`\\.${PNS_TLD}$`), '');
}

export function nameInitials(name: string): string {
  return labelOf(name).replace(/-/g, '').slice(0, 2).toUpperCase() || '?';
}

export function useNamesController(register?: NameRegister) {
  const { activeAccount } = useWalletState();
  const getSigner = useNameSigner();
  const { chainId, writeEpoch, isWriteCurrent } = useWallet();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new controller per chain and write epoch
  const client = useMemo(() => configuredPnsController(), [chainId, writeEpoch]);
  return useNamesControllerState({
    account: activeAccount?.address ?? null,
    chainId,
    client,
    getSigner,
    register,
    isCurrent: () =>
      !!activeAccount &&
      chainId !== null &&
      isWriteCurrent(writeEpoch, activeAccount.address, chainId),
  });
}

export function useNamesControllerState(context: PnsRegistrationContext) {
  const { account, chainId, client, getSigner } = context;
  const registration = usePnsRegistration(context);
  const [tab, setTab] = useState<NamesTab>('register');
  const [query, setQueryState] = useState('');
  const [duration, setDurationState] = useState<DurationOption>(DURATIONS[0]);
  const search = usePnsSearch(client, query, duration.seconds);
  const searchedLabel =
    registration.intent?.label ?? registration.attempt?.label ?? search.result?.label ?? '';
  const status = registration.intent?.status;
  const regError =
    registration.error ||
    (status === 'expired' ? W.expired : status === 'reverted' ? W.reverted : '');
  const regStep: RegStep = regError
    ? 'error'
    : status === 'done'
      ? 'done'
      : status === 'waiting' || status === 'ready'
        ? 'waiting'
        : status === 'registering'
          ? 'registering'
          : 'committing';
  const countdown = registration.intent?.countdown ?? 0;
  const [successTxHash, setSuccessTxHash] = useState('');

  const identity = account?.toLowerCase() ?? '';
  const latestIdentity = useRef(identity);
  latestIdentity.current = identity;
  const ownedSequence = useRef(0);
  const [owned, setOwned] = useState<{
    identity: string;
    domains: PNSDomain[];
    primary: PNSDetailedDomain | null;
    loading: boolean;
    loaded: boolean;
    error: string;
  }>({ identity: '', domains: [], primary: null, loading: false, loaded: false, error: '' });
  const currentOwned = owned.identity === identity;
  const ownedDomains = currentOwned ? owned.domains : [];
  const primaryDomain = currentOwned ? owned.primary : null;
  const loadingOwned = !!identity && (!currentOwned || owned.loading);
  const ownedLoaded = currentOwned && owned.loaded;
  const ownedError = currentOwned ? owned.error : '';

  const [detailRequest, setDetailRequest] = useState('');
  const [detailDomain, setDetailDomain] = useState<PNSDetailedDomain | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const detailSequence = useRef(0);
  const [actionLoading, setActionLoading] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionBuild, setActionBuild] = useState<NameSingleBuild | null>(null);
  const [actionBuilding, setActionBuilding] = useState(false);
  const [actionRevision, setActionRevision] = useState(0);
  const actionSequence = useRef(0);
  const prepareAction = useCallback(
    async (
      operation: 'renew' | 'transfer' | 'website' | 'primary',
      input: string,
      domain?: PNSDetailedDomain | null
    ) => {
      const sequence = ++actionSequence.current;
      setActionBuild(null);
      setActionBuilding(true);
      setActionError((previous) =>
        previous.startsWith('The name transaction changed.') ? previous : ''
      );
      try {
        if (!account || !latestContext.current.isCurrent()) return;
        const provider = nameBuildProvider(client.provider);
        const next =
          operation === 'renew'
            ? await buildRenewName(provider, account, input, REGISTRATION_DURATION_1Y)
            : operation === 'transfer' && domain
              ? await buildTransferName(provider, account, domain, input)
              : operation === 'website' && domain
                ? await buildSetWebsite(provider, account, labelOf(domain.name), input)
                : operation === 'primary'
                  ? await buildSetPrimaryName(provider, account, input)
                  : null;
        if (sequence === actionSequence.current && latestContext.current.isCurrent())
          setActionBuild(next);
      } catch (error) {
        if (sequence === actionSequence.current)
          setActionError(
            error instanceof NameBuildStaleError
              ? 'The name transaction changed. Review it again before confirming.'
              : nameActionError(error, operation)
          );
      } finally {
        if (sequence === actionSequence.current) setActionBuilding(false);
      }
    },
    [account, client]
  );
  const latestContext = useRef(context);
  latestContext.current = context;
  useEffect(() => {
    setActionBuild(null);
    return () => {
      actionSequence.current++;
    };
  }, [account, chainId, client]);
  const signAction = async (build: NameSingleBuild) => {
    if (!context.isCurrent()) throw new NameBuildStaleError('account');
    try {
      return await signReviewedName(await getSigner(), build, context.register);
    } catch (error) {
      if (error instanceof NameBuildStaleError) {
        setActionBuild(null);
        setActionRevision((value) => value + 1);
        if (build.operation === 'primary') await prepareAction('primary', build.inputs.fullName);
      }
      throw error;
    }
  };
  const [websiteRecord, setWebsiteRecord] = useState<{ digest: string } | null>(null);
  const [websiteError, setWebsiteError] = useState('');
  const [websiteRevision, setWebsiteRevision] = useState(0);
  const detailName = detailDomain?.name;

  useEffect(() => {
    setWebsiteRecord(null);
    setWebsiteError('');
    if (!detailName) return;
    let current = true;
    getWebsite(labelOf(detailName))
      .then((record) => {
        if (current) setWebsiteRecord(record);
      })
      .catch(() => {
        if (current) setWebsiteError(W.websiteReadFailed);
      });
    return () => {
      current = false;
    };
  }, [detailName, websiteRevision]);
  const retryWebsite = () => setWebsiteRevision((value) => value + 1);

  const loadMyNames = useCallback(async () => {
    const sequence = ++ownedSequence.current;
    setOwned((previous) => ({
      identity,
      domains: previous.identity === identity ? previous.domains : [],
      primary: previous.identity === identity ? previous.primary : null,
      loading: !!account,
      loaded: false,
      error: '',
    }));
    if (!account) return;
    try {
      const [domains, primary] = await Promise.all([
        fetchOwnedDomains(account, { requireConfigured: true }),
        fetchAddressName(account, { requireConfigured: true }),
      ]);
      if (latestIdentity.current !== identity || sequence !== ownedSequence.current) return;
      setOwned({ identity, domains, primary, loading: false, loaded: true, error: '' });
    } catch {
      if (latestIdentity.current !== identity || sequence !== ownedSequence.current) return;
      setOwned((previous) => ({ ...previous, loading: false, loaded: true, error: W.ownedFailed }));
    }
  }, [account, identity]);

  useEffect(() => {
    void loadMyNames();
    return () => {
      ownedSequence.current += 1;
    };
  }, [loadMyNames]);

  useEffect(() => {
    if (!registration.reviewing) return;
    const record = registration.intent ?? registration.attempt;
    if (!record) return;
    if (record.label !== query || record.duration !== duration.seconds) search.invalidate();
    setQueryState(record.label);
    setDurationState(
      DURATIONS.find((option) => option.seconds === record.duration) ?? {
        value: String(record.duration / REGISTRATION_DURATION_1Y),
        label: `${record.duration / REGISTRATION_DURATION_1Y} years`,
        seconds: record.duration,
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registration.reviewing]);

  useEffect(() => {
    if (registration.intent?.status !== 'done') return;
    const tx = registration.intent.transactions.find((entry) => entry.kind === 'reveal');
    setSuccessTxHash(tx?.hash ?? '');
    void loadMyNames();
  }, [registration.intent, loadMyNames]);

  const setQuery = (value: string) => {
    const next = sanitizeQuery(value);
    if (next !== query) search.invalidate();
    setQueryState(next);
  };

  const setDuration = (next: DurationOption) => {
    if (next.seconds !== duration.seconds) {
      search.invalidate();
      setDurationState(next);
    }
  };

  /** Runs the search of the same name again (after a failed read). */
  const retrySearch = () => {
    const current = query;
    search.invalidate();
    setQueryState('');
    window.setTimeout(() => setQueryState(current), 0);
  };

  const canStart = () => {
    if (registration.intent && registration.reviewing)
      return !!registration.build && !registration.busy;
    const validated = search.validated();
    return (
      !!validated?.available &&
      !!account &&
      registration.enabled &&
      (!registration.intent || registration.reviewing)
    );
  };

  /** Returns false when the guards of the old flow refuse to start (nothing is sent then). */
  const startRegistration = async (): Promise<boolean> => {
    if (!canStart()) return false;
    if (registration.intent) await registration.resume();
    else await registration.start(search.validated);
    return true;
  };

  const openDetail = async (domainName: string) => {
    const sequence = ++detailSequence.current;
    setDetailRequest(domainName);
    setDetailError('');
    setDetailDomain(null);
    setLoadingDetail(true);
    setActionError('');
    try {
      const detail = await fetchDomainDetail(domainName, { requireConfigured: true });
      if (sequence === detailSequence.current) setDetailDomain(detail);
    } catch {
      if (sequence === detailSequence.current) {
        setDetailDomain(null);
        setDetailError(W.detailFailed);
      }
    } finally {
      if (sequence === detailSequence.current) setLoadingDetail(false);
    }
  };

  const handleSetPrimary = async (fullName: string): Promise<boolean> => {
    if (actionBuild?.operation !== 'primary' || actionBuild.inputs.fullName !== fullName) {
      await prepareAction('primary', fullName);
      return false;
    }
    setActionLoading('primary');
    setActionError('');
    try {
      await signAction(actionBuild);
      await loadMyNames();
      return true;
    } catch (err: unknown) {
      setActionError(
        err instanceof NameBuildStaleError
          ? 'The name transaction changed. Review it again before confirming.'
          : nameActionError(err, 'primary')
      );
      return false;
    } finally {
      setActionLoading('');
    }
  };

  const handleRenew = async (label: string): Promise<boolean> => {
    if (actionBuild?.operation !== 'renew' || actionBuild.inputs.label !== label) return false;
    setActionLoading('renew');
    setActionError('');
    try {
      await signAction(actionBuild);
      await openDetail(`${label}.${PNS_TLD}`);
      await loadMyNames();
      return true;
    } catch (err: unknown) {
      setActionError(
        err instanceof NameBuildStaleError
          ? 'The name transaction changed. Review it again before confirming.'
          : nameActionError(err, 'renew')
      );
      return false;
    } finally {
      setActionLoading('');
    }
  };

  const handleTransfer = async (transferTo: string): Promise<boolean> => {
    if (
      !detailDomain ||
      !transferTo ||
      transferTo.toLowerCase() === detailDomain.owner?.hash.toLowerCase()
    )
      return false;
    if (actionBuild?.operation !== 'transfer' || actionBuild.inputs.newOwner !== transferTo)
      return false;
    setActionLoading('transfer');
    setActionError('');
    try {
      await signAction(actionBuild);
      await loadMyNames();
      setTab('mynames');
      return true;
    } catch (err: unknown) {
      setActionError(
        err instanceof NameBuildStaleError
          ? 'The name transaction changed. Review it again before confirming.'
          : nameActionError(err, 'transfer')
      );
      return false;
    } finally {
      setActionLoading('');
    }
  };

  const handleSetWebsite = async (websiteDigest: string): Promise<boolean> => {
    if (!detailDomain || !WEBSITE_DIGEST.test(websiteDigest)) return false;
    if (actionBuild?.operation !== 'website' || actionBuild.inputs.digest !== websiteDigest)
      return false;
    setActionLoading('website');
    setActionError('');
    try {
      await signAction(actionBuild);
      retryWebsite();
      return true;
    } catch (error: unknown) {
      setActionError(
        error instanceof NameBuildStaleError
          ? 'The name transaction changed. Review it again before confirming.'
          : nameActionError(error, 'website')
      );
      return false;
    } finally {
      setActionLoading('');
    }
  };

  /** Leaves a finished or failed registration: clears it and the search, as "My Names" did. */
  const finishRegistration = () => {
    registration.acknowledge();
    search.invalidate();
    setQueryState('');
  };

  const isOwner = (domain: PNSDetailedDomain | null) =>
    !!account &&
    (domain?.owner?.hash?.toLowerCase() === account.toLowerCase() ||
      domain?.registrant?.hash?.toLowerCase() === account.toLowerCase());

  return {
    account,
    onNameNetwork: chainId === PNS_CHAIN_ID,
    client,
    registration,
    search,
    tab,
    setTab,
    query,
    setQuery,
    retrySearch,
    duration,
    setDuration,
    searchedLabel,
    status,
    regError,
    regStep,
    countdown,
    successTxHash,
    ownedDomains,
    loadingOwned,
    ownedLoaded,
    ownedError,
    primaryDomain,
    detailRequest,
    detailDomain,
    loadingDetail,
    detailError,
    actionBuild,
    actionBuilding,
    actionRevision,
    prepareAction,
    clearActionBuild: () => setActionBuild(null),
    actionLoading,
    actionError,
    setActionError,
    websiteRecord,
    websiteError,
    retryWebsite,
    loadMyNames,
    canStart,
    startRegistration,
    openDetail,
    handleSetPrimary,
    handleRenew,
    handleTransfer,
    handleSetWebsite,
    finishRegistration,
    isOwner,
  };
}

export type NamesController = ReturnType<typeof useNamesControllerState>;

/* ------------------------------------------------------------------ store of the running controller */

let running: NamesController | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishNames(next: NamesController | null): void {
  running = next;
  listeners.forEach((listener) => listener());
}

/** The controller of the open name flow, or null before its root frame has rendered. */
export function useNames(): NamesController | null {
  return useSyncExternalStore(
    subscribe,
    () => running,
    () => null
  );
}
