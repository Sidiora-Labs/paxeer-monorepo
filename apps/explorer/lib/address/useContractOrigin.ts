import React from 'react';

import config from 'configs/app';

export type ContractOriginResult =
  { kind: 'created'; transactionHash: string; creator: string } |
  { kind: 'first_seen'; transactionHash: string } |
  { kind: 'unknown' };

interface StoredResult {
  address: string;
  result: ContractOriginResult;
}

const HASH_RE = /^0x[0-9a-f]{64}$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

function isResult(value: unknown): value is ContractOriginResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  if (result.kind === 'unknown') return true;
  if (result.kind === 'first_seen') return typeof result.transactionHash === 'string' && HASH_RE.test(result.transactionHash);
  return result.kind === 'created' && typeof result.transactionHash === 'string' && HASH_RE.test(result.transactionHash) &&
    typeof result.creator === 'string' && ADDRESS_RE.test(result.creator);
}

export default function useContractOrigin(address: string, enabled: boolean) {
  const [ stored, setStored ] = React.useState<StoredResult>();
  const normalizedAddress = address.toLowerCase();

  React.useEffect(() => {
    if (!enabled || !normalizedAddress || Number(config.chain.id) !== 125) return;
    const controller = new AbortController();
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const load = async() => {
      attempts++;
      try {
        const response = await fetch(`${ config.app.basePath }/node-api/contract-origin?address=${ encodeURIComponent(normalizedAddress) }`, {
          signal: controller.signal,
        });
        if (response.ok) {
          const body = await response.json() as unknown;
          if (!controller.signal.aborted && isResult(body)) setStored({ address: normalizedAddress, result: body });
        } else if (
          response.status === 503 && attempts < 3 && !controller.signal.aborted
        ) {
          retryTimer = setTimeout(() => void load(), 10_000);
        }
      } catch { /* Origin is supplementary to the address card. */ }
    };

    void load();
    return () => {
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [ normalizedAddress, enabled ]);

  return stored?.address === normalizedAddress ? stored.result : undefined;
}
