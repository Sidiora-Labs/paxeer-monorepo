'use client';

import { useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Button, TextField } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { announceRpcChanged, validateRpcEndpoint } from '@/lib/constants';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useLocale } from '@/providers/LocaleProvider';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export function RpcPage({
  showHeading,
  pinned,
}: SettingsPageProps & {
  /** Places the Save / Use default actions; the shell page passes its pinned area. */
  pinned?: (actions: ReactNode) => ReactNode;
}) {
  const { p, t } = useLocale();
  const [customRpc, setCustomRpc] = useState(() => preferencesRepository.read().customRpc ?? '');
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const handleSave = async () => {
    setTesting(true);
    setSaved(false);
    setStatus('');
    setError('');
    try {
      const result = await validateRpcEndpoint(customRpc);
      preferencesRepository.update((current) => ({
        ...current,
        customRpc: result.url,
      }));
      setCustomRpc(result.url);
      announceRpcChanged();
      setStatus(
        t.settings.rpcConnected.replace('{id}', String(result.chainId)).replace('{ms}', String(result.latencyMs))
      );
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'RPC validation failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleReset = () => {
    preferencesRepository.update((current) => ({ ...current, customRpc: null }));
    setCustomRpc('');
    setError('');
    setStatus(t.settings.rpcUsingDefault);
    announceRpcChanged();
  };

  const actions = (
    <div className="flex flex-col items-stretch">
      <Button
        variant="primary"
        size="block"
        onClick={handleSave}
        loading={testing}
        disabled={!customRpc.trim() || testing}
      >
        {testing ? (
          p.testingRpc
        ) : saved ? (
          <span className="inline-flex items-center gap-2">
            <Check aria-hidden="true" className="h-4 w-4" />
            {t.settings.saved}
          </span>
        ) : (
          t.settings.saveRpc
        )}
      </Button>
      <Button
        variant="text"
        size="block"
        className="mt-2"
        onClick={handleReset}
        disabled={!preferencesRepository.read().customRpc}
      >
        {p.defaultRpc}
      </Button>
    </div>
  );

  return (
    <SettingsPageFrame title={t.settings.customRpc} showHeading={showHeading} pinnedPad={Boolean(pinned)}>
      <div className="flex flex-col">
        <TextField
          id="custom-rpc"
          type="url"
          name="custom-rpc"
          autoComplete="url"
          label={t.settings.customRpc}
          hideLabel
          aria-describedby="custom-rpc-hint"
          aria-invalid={Boolean(error)}
          value={customRpc}
          onChange={(e) => setCustomRpc(e.target.value)}
          placeholder={t.settings.rpcPlaceholder}
        />
        <p id="custom-rpc-hint" className={`mt-2 px-1 text-pax-subtle ${TYPE.footnote}`}>
          {t.settings.rpcHint}
        </p>
        {status && (
          <p className={`mt-2 px-1 text-pax-success ${TYPE.footnote}`} role="status">
            {status}
          </p>
        )}
        {error && (
          <p className={`mt-2 px-1 text-pax-error ${TYPE.footnote}`} role="alert">
            {error}
          </p>
        )}
      </div>
      {pinned ? pinned(actions) : actions}
    </SettingsPageFrame>
  );
}
