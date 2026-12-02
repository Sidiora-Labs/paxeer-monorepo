'use client';

import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { Button, ButtonPair, Dialog, TextField } from '@/components/ui';
import { FOCUS, FOCUS_INSET, TYPE } from '@/components/ui/kit-styles';
import { announceRpcChanged, PAXEER_CONFIG, RPC_CHANGED_EVENT } from '@/lib/constants';
import {
  networkForChainId,
  rootNetwork,
  virtualNetwork,
  VIRTUAL_CHAIN_ID_BASE,
  type Network,
} from '@/lib/networks';
import { ShellCoreContext } from '@/widgets/shell/context';
import { preferencesRepository } from '@/platform/storage/repositories';

function useNetworkPreferences() {
  const [preferences, setPreferences] = useState(() => preferencesRepository.read());
  useEffect(() => {
    const refresh = () => setPreferences(preferencesRepository.read());
    window.addEventListener(RPC_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(RPC_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  return preferences;
}

export function useActiveNetwork() {
  const preferences = useNetworkPreferences();
  return networkForChainId(preferences.activeChainId, preferences.networks);
}

function parseVirtualId(input: string): number {
  let value = input.trim();
  if (!/^\d+$/.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error('Enter a virtual chain ID or an explorer chain URL.');
    }
    const explorer = new URL(PAXEER_CONFIG.explorerBase);
    const prefix = `${explorer.pathname.replace(/\/+$/, '')}/chains/`;
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.origin !== explorer.origin ||
      !url.pathname.startsWith(prefix)
    ) {
      throw new Error('Use a chain URL from the configured explorer.');
    }
    value = url.pathname.slice(prefix.length).replace(/\/$/, '');
  }
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1 || id > 4294967295) {
    throw new Error('Virtual chain ID must be an integer from 1 to 4294967295.');
  }
  return id;
}

/** The words of the switcher; the settings page passes the catalogue's, English stands in alone. */
export interface NetworkSwitcherLabels {
  region: string;
  networks: string;
  active: string;
  /** `{id}` is replaced. */
  chainId: string;
  /** `{name}` is replaced. */
  remove: string;
  /** `{name}` is replaced. */
  removeTitle: string;
  removeNote: string;
  removeAction: string;
  cancel: string;
  addTitle: string;
  addField: string;
  addAction: string;
  checking: string;
  atLimit: string;
  switched: string;
  removed: string;
  /** `{name}` is replaced. */
  added: string;
}

const ENGLISH: NetworkSwitcherLabels = {
  region: 'Wallet networks',
  networks: 'Networks',
  active: 'Active',
  chainId: 'Chain ID {id}',
  remove: 'Remove {name}',
  removeTitle: 'Remove {name}?',
  removeNote: 'You can add it again later with its chain ID.',
  removeAction: 'Remove',
  cancel: 'Cancel',
  addTitle: 'Add a network',
  addField: 'Virtual chain ID or explorer chain URL',
  addAction: 'Add network',
  checking: 'Checking network…',
  atLimit: 'Remove a network before adding another.',
  switched: 'Network switched',
  removed: 'Network removed',
  added: '{name} added. Select it to switch networks.',
};

export function removeSavedNetwork(chainId: number): void {
  preferencesRepository.update((current) => ({
    ...current,
    networks: current.networks.filter((network) => network.chainId !== chainId),
    activeChainId:
      current.activeChainId === chainId ? rootNetwork().chainId : current.activeChainId,
  }));
  if (preferencesRepository.read().networks.some((network) => network.chainId === chainId)) {
    throw new Error('The network could not be removed on this device.');
  }
  announceRpcChanged();
}

export interface NetworkSwitcherProps {
  labels?: NetworkSwitcherLabels;
  onSwitched?(): void;
  onRequestRemove?(network: Network): void;
}

export function NetworkSwitcher({
  labels = ENGLISH,
  onSwitched,
  onRequestRemove,
}: NetworkSwitcherProps) {
  const preferences = useNetworkPreferences();
  const active = networkForChainId(preferences.activeChainId, preferences.networks);
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  // Inside the shell a toast confirms and the dialog is an overlay of the history (Escape and
  // back close it); outside the shell (send flow fallback, tests) the dialog stands alone.
  const shell = useContext(ShellCoreContext);
  const [removing, setRemoving] = useState<Network | null>(null);
  const closeOverlay = useRef<(() => void) | null>(null);
  const overlay = shell?.location.overlay ?? null;
  useEffect(() => {
    if (removing && closeOverlay.current && overlay !== 'remove-network') {
      closeOverlay.current = null;
      setRemoving(null);
    }
  }, [overlay, removing]);
  const askRemove = (network: Network) => {
    if (onRequestRemove) {
      onRequestRemove(network);
      return;
    }
    if (shell) closeOverlay.current = shell.openOverlay('remove-network');
    setRemoving(network);
  };
  const closeRemove = () => {
    const close = closeOverlay.current;
    closeOverlay.current = null;
    setRemoving(null);
    close?.();
  };

  const switchNetwork = (chainId: number) => {
    try {
      preferencesRepository.update((current) => ({ ...current, activeChainId: chainId }));
      if (preferencesRepository.read().activeChainId !== chainId) {
        throw new Error('The active network could not be saved on this device.');
      }
      announceRpcChanged();
      setError('');
      setStatus(labels.switched);
      onSwitched?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not switch networks.');
    }
  };

  const removeNetwork = (chainId: number) => {
    try {
      removeSavedNetwork(chainId);
      setError('');
      setStatus(labels.removed);
      shell?.toast({ title: labels.removed });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove the network.');
    }
  };

  const addNetwork = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (adding) return;
    setAdding(true);
    setError('');
    setStatus('');
    try {
      const id = parseVirtualId(input);
      const network = virtualNetwork(VIRTUAL_CHAIN_ID_BASE + id, `Virtual chain ${id}`);
      const response = await fetch(network.rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}.`);
      const payload = (await response.json()) as {
        jsonrpc?: unknown;
        id?: unknown;
        result?: unknown;
        error?: unknown;
      };
      if (
        payload.jsonrpc !== '2.0' ||
        payload.id !== 1 ||
        payload.error ||
        typeof payload.result !== 'string' ||
        !/^0x[0-9a-f]+$/i.test(payload.result)
      ) {
        throw new Error('RPC returned an invalid eth_chainId response.');
      }
      const reportedChainId = Number.parseInt(payload.result, 16);
      if (reportedChainId !== network.chainId) {
        throw new Error(`RPC reports chain ${reportedChainId}; expected chain ${network.chainId}.`);
      }
      preferencesRepository.update((current) => {
        if (current.networks.some((saved) => saved.chainId === network.chainId)) {
          throw new Error('This network is already saved.');
        }
        if (current.networks.length >= 32) throw new Error(labels.atLimit);
        return { ...current, networks: [...current.networks, network] };
      });
      if (
        !preferencesRepository.read().networks.some((saved) => saved.chainId === network.chainId)
      ) {
        throw new Error('The network could not be saved on this device.');
      }
      announceRpcChanged();
      setInput('');
      setStatus(labels.added.replace('{name}', network.name));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add the network.');
    } finally {
      setAdding(false);
    }
  };

  const networks = [rootNetwork(), ...preferences.networks];
  const atLimit = preferences.networks.length >= 32;
  return (
    <section aria-label={labels.region} className="flex w-full flex-col">
      <h3 className={`mb-3 px-1 text-pax-subtle ${TYPE.eyebrow}`}>{labels.networks}</h3>
      <ul className="flex flex-col gap-px overflow-hidden rounded-inset bg-pax-surface">
        {networks.map((network) => {
          const selected = active.chainId === network.chainId;
          return (
            <li
              key={network.chainId}
              data-chain-id={network.chainId}
              className="flex min-h-18 items-center bg-pax-card pr-2"
            >
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => switchNetwork(network.chainId)}
                className={`flex min-h-18 min-w-0 flex-1 items-center gap-3 self-stretch pl-4 text-left transition-colors duration-fast active:bg-pax-control ${FOCUS_INSET}`}
              >
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-pax-light ${TYPE.body}`}>
                    {network.name}
                    {selected ? <span className="sr-only">{` · ${labels.active}`}</span> : null}
                  </span>
                  <span className={`block truncate text-pax-subtle ${TYPE.rowSub}`}>
                    {labels.chainId.replace('{id}', String(network.chainId))}
                  </span>
                </span>
              </button>
              {network.kind === 'virtual' && (
                <button
                  type="button"
                  aria-label={labels.remove.replace('{name}', network.name)}
                  onClick={() => askRemove(network)}
                  className={`flex size-hit shrink-0 items-center justify-center rounded-full text-pax-subtle active:bg-pax-control ${FOCUS}`}
                >
                  <Trash2 aria-hidden="true" className="size-glyph" />
                </button>
              )}
              <span className="flex w-9 shrink-0 items-center justify-center" aria-hidden="true">
                {selected ? (
                  <Check
                    data-network-check=""
                    className="size-glyph text-pax-accent"
                    strokeWidth={2}
                  />
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <h3 className={`mb-3 mt-6 px-1 text-pax-subtle ${TYPE.eyebrow}`}>{labels.addTitle}</h3>
      <form onSubmit={addNetwork} className="flex flex-col gap-4" data-settings-row="add-network">
        <TextField
          id="virtual-chain-id"
          label={labels.addField}
          hideLabel
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="1 or https://…/chains/1"
          required
          maxLength={512}
          disabled={atLimit}
          aria-invalid={Boolean(error)}
          hint={atLimit ? labels.atLimit : undefined}
        />
        <Button
          type="submit"
          variant="secondary"
          size="block"
          loading={adding}
          disabled={adding || !input.trim()}
        >
          {adding ? labels.checking : labels.addAction}
        </Button>
      </form>
      {error && (
        <p role="alert" className={`mt-2 px-1 text-pax-error ${TYPE.footnote}`}>
          {error}
        </p>
      )}
      {status && (
        <p role="status" className={`mt-2 px-1 text-pax-subtle ${TYPE.footnote}`}>
          {status}
        </p>
      )}
      <Dialog
        open={removing !== null}
        onClose={closeRemove}
        title={removing ? labels.removeTitle.replace('{name}', removing.name) : ''}
        description={labels.removeNote}
      >
        <ButtonPair destructive>
          <Button variant="secondary" onClick={closeRemove}>
            {labels.cancel}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const target = removing;
              closeRemove();
              if (target) removeNetwork(target.chainId);
            }}
          >
            {labels.removeAction}
          </Button>
        </ButtonPair>
      </Dialog>
    </section>
  );
}
