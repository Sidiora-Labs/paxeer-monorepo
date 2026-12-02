'use client';

/**
 * The state of the name service views. One controller runs per open name flow (it owns the one registration
 * session and the one search); the pages of the flow read it from the store below.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import {
  fetchAddressName,
  fetchDomainDetail,
  fetchOwnedDomains,
  getWebsite,
  PNS_CHAIN_ID,
  PNS_TLD,
  REGISTRATION_DURATION_1Y,
  renewName,
  setPrimaryName,
  setWebsite,
  transferName,
  type PNSDetailedDomain,
  type PNSDomain,
} from '@/lib/pns';
import { useNameSigner } from './approval-adapter';
import { configuredPnsController } from './pnsRegistration';
import { usePnsSearch } from './usePnsSearch';
import { usePnsRegistration } from './usePnsRegistration';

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

export function useNamesController() {
  const { activeAccount } = useWalletState();
  const getSigner = useNameSigner();
  const { chainId, writeEpoch, isWriteCurrent } = useWallet();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new controller per chain and write epoch
  const client = useMemo(() => configuredPnsController(), [chainId, writeEpoch]);
  const registration = usePnsRegistration({
    account: activeAccount?.address ?? null,
    chainId,
    client,
    getSigner,
    isCurrent: () =>
      !!activeAccount && chainId !== null && isWriteCurrent(writeEpoch, activeAccount.address, chainId),
  });

  const [tab, setTab] = useState<NamesTab>('register');
  const [query, setQueryState] = useState('');
  const [duration, setDurationState] = useState<DurationOption>(DURATIONS[0]);
  const search = usePnsSearch(client, query, duration.seconds);
  const searchedLabel = registration.intent?.label ?? search.result?.label ?? '';
  const status = registration.intent?.status;
  const regError =
    registration.error ||
    (status === 'expired'
      ? 'The original commitment expired.'
      : status === 'reverted'
        ? 'The original transaction reverted.'
        : '');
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

  const [ownedDomains, setOwnedDomains] = useState<PNSDomain[]>([]);
  const [loadingOwned, setLoadingOwned] = useState(false);
  const [ownedLoaded, setOwnedLoaded] = useState(false);
  const [primaryDomain, setPrimaryDomainState] = useState<PNSDetailedDomain | null>(null);

  const [detailRequest, setDetailRequest] = useState('');
  const [detailDomain, setDetailDomain] = useState<PNSDetailedDomain | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [actionError, setActionError] = useState('');
  const [websiteRecord, setWebsiteRecord] = useState<{ digest: string } | null>(null);
  const [websiteError, setWebsiteError] = useState('');
  const detailName = detailDomain?.name;

  useEffect(() => {
    setWebsiteRecord(null);
    setWebsiteError('');
    if (!detailName) return;
    let current = true;
    getWebsite(detailName.replace(/\.pax$/, ''))
      .then((record) => {
        if (current) setWebsiteRecord(record);
      })
      .catch((error: unknown) => {
        if (current) setWebsiteError((error as Error)?.message || 'Failed to load website record');
      });
    return () => {
      current = false;
    };
  }, [detailName]);

  const loadMyNames = useCallback(async () => {
    if (!activeAccount?.address) return;
    setLoadingOwned(true);
    try {
      const [domains, primary] = await Promise.all([
        fetchOwnedDomains(activeAccount.address),
        fetchAddressName(activeAccount.address),
      ]);
      setOwnedDomains(domains);
      setPrimaryDomainState(primary);
    } catch {
      /* best-effort */
    } finally {
      setLoadingOwned(false);
      setOwnedLoaded(true);
    }
  }, [activeAccount?.address]);

  useEffect(() => {
    void loadMyNames();
  }, [loadMyNames]);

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
    const validated = search.validated();
    return !!validated?.available && !!activeAccount?.address && registration.enabled && !registration.intent;
  };

  /** Returns false when the guards of the old flow refuse to start (nothing is sent then). */
  const startRegistration = async (): Promise<boolean> => {
    if (!canStart()) return false;
    await registration.start(search.validated);
    return true;
  };

  const openDetail = async (domainName: string) => {
    setDetailRequest(domainName);
    setDetailDomain(null);
    setLoadingDetail(true);
    setActionError('');
    try {
      const detail = await fetchDomainDetail(domainName);
      setDetailDomain(detail);
    } catch {
      setDetailDomain(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSetPrimary = async (fullName: string): Promise<boolean> => {
    setActionLoading('primary');
    setActionError('');
    try {
      const signer = await getSigner();
      await setPrimaryName(signer, fullName);
      await loadMyNames();
      return true;
    } catch (err: unknown) {
      setActionError((err as Error)?.message || 'Failed');
      return false;
    } finally {
      setActionLoading('');
    }
  };

  const handleRenew = async (label: string): Promise<boolean> => {
    setActionLoading('renew');
    setActionError('');
    try {
      const signer = await getSigner();
      await renewName(signer, label, REGISTRATION_DURATION_1Y);
      await openDetail(`${label}.${PNS_TLD}`);
      await loadMyNames();
      return true;
    } catch (err: unknown) {
      setActionError((err as Error)?.message || 'Renewal failed');
      return false;
    } finally {
      setActionLoading('');
    }
  };

  const handleTransfer = async (transferTo: string): Promise<boolean> => {
    if (!detailDomain || !transferTo) return false;
    setActionLoading('transfer');
    setActionError('');
    try {
      const signer = await getSigner();
      await transferName(signer, detailDomain, transferTo);
      await loadMyNames();
      setTab('mynames');
      return true;
    } catch (err: unknown) {
      setActionError((err as Error)?.message || 'Transfer failed');
      return false;
    } finally {
      setActionLoading('');
    }
  };

  const handleSetWebsite = async (websiteDigest: string): Promise<boolean> => {
    if (!detailDomain || !WEBSITE_DIGEST.test(websiteDigest)) return false;
    setActionLoading('website');
    setActionError('');
    try {
      const label = detailDomain.name.replace(/\.pax$/, '');
      const signer = await getSigner();
      await setWebsite(signer, label, websiteDigest);
      setWebsiteRecord(await getWebsite(label));
      setWebsiteError('');
      return true;
    } catch (error: unknown) {
      setActionError((error as Error)?.message || 'Failed to set website');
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

  const account = activeAccount?.address ?? null;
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
    primaryDomain,
    detailRequest,
    detailDomain,
    loadingDetail,
    actionLoading,
    actionError,
    setActionError,
    websiteRecord,
    websiteError,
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

export type NamesController = ReturnType<typeof useNamesController>;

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
