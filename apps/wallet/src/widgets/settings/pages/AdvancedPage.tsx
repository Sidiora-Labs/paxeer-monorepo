'use client';

import { useEffect, useState } from 'react';
import { ListRow, Notice, SegmentedControl, TextField } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useLocale } from '@/providers/LocaleProvider';
import { SettingsGroup } from '../SettingsGroup';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export function parseCustomNonce(value: string): number | null {
  if (value === '' || /[^0-9]/.test(value)) return null;
  const nonce = Number(value);
  return Number.isSafeInteger(nonce) ? nonce : null;
}

const FEE_PATTERN = /^\d+(?:\.\d{1,9})?$/;
const FEE_MODES = [
  { value: 'auto', label: 'feeAuto' },
  { value: 'economy', label: 'feeEconomy' },
  { value: 'priority', label: 'feePriority' },
  { value: 'custom', label: 'feeCustom' },
] as const;

export function AdvancedPage({ showHeading }: SettingsPageProps) {
  const { t } = useLocale();
  const initial = preferencesRepository.read();
  const [devMode, setDevMode] = useState(initial.developerMode);
  const [showHexData, setShowHexData] = useState(initial.showHexData);
  const storedNonce = initial.customNonce;
  const [nonceMode, setNonceMode] = useState<'auto' | 'manual'>(
    storedNonce !== null ? 'manual' : 'auto'
  );
  const [customNonce, setCustomNonce] = useState(storedNonce !== null ? String(storedNonce) : '');
  const nonceInvalid = customNonce !== '' && parseCustomNonce(customNonce) === null;
  useEffect(() => {
    if (storedNonce !== null && parseCustomNonce(String(storedNonce)) === null) {
      preferencesRepository.update((current) => ({ ...current, customNonce: null }));
    }
  }, [storedNonce]);
  const [feeMode, setFeeMode] = useState(initial.feeMode);
  const [maxFee, setMaxFee] = useState(initial.customMaxFeeGwei ?? '');
  const [priorityFee, setPriorityFee] = useState(initial.customPriorityFeeGwei ?? '');
  const [feeTouched, setFeeTouched] = useState({
    customMaxFeeGwei: false,
    customPriorityFeeGwei: false,
  });

  const handleNonceModeChange = (mode: 'auto' | 'manual') => {
    setNonceMode(mode);
    if (mode === 'auto') {
      setCustomNonce('');
      preferencesRepository.update((current) => ({ ...current, customNonce: null }));
    }
  };

  const handleNonceChange = (value: string) => {
    setCustomNonce(value);
    preferencesRepository.update((current) => ({
      ...current,
      customNonce: parseCustomNonce(value),
    }));
  };

  const handleFeeMode = (mode: typeof feeMode) => {
    setFeeMode(mode);
    preferencesRepository.update((current) => ({ ...current, feeMode: mode }));
  };

  const handleCustomFee = (field: 'customMaxFeeGwei' | 'customPriorityFeeGwei', value: string) => {
    const normalized = value.replace(/[^\d.]/g, '');
    if (field === 'customMaxFeeGwei') setMaxFee(normalized);
    else setPriorityFee(normalized);
    if (normalized === '' || FEE_PATTERN.test(normalized)) {
      preferencesRepository.update((current) => ({
        ...current,
        [field]: normalized || null,
      }));
    }
  };

  const feeError = (field: 'customMaxFeeGwei' | 'customPriorityFeeGwei', value: string) =>
    feeTouched[field] && value !== '' && !FEE_PATTERN.test(value)
      ? t.settings.feeInvalid
      : undefined;

  return (
    <SettingsPageFrame title={t.settings.advanced} showHeading={showHeading}>
      <SettingsGroup>
        <ListRow
          kind="toggle"
          title={t.settings.developerMode}
          checked={devMode}
          onCheckedChange={(developerMode) => {
            setDevMode(developerMode);
            preferencesRepository.update((current) => ({ ...current, developerMode }));
          }}
        />
      </SettingsGroup>

      {devMode && (
        <div className="flex flex-col gap-4" data-settings-row="fee">
          <SettingsGroup
            eyebrow={t.settings.transactionFee}
            role="radiogroup"
            footnote={t.settings.transactionFeeNote}
          >
            {FEE_MODES.map((mode) => (
              <ListRow
                key={mode.value}
                kind="radio"
                name="fee-mode"
                title={t.settings[mode.label]}
                checked={feeMode === mode.value}
                onCheckedChange={() => handleFeeMode(mode.value)}
              />
            ))}
          </SettingsGroup>
          {feeMode === 'custom' && (
            <div className="flex flex-col gap-4">
              <TextField
                label={t.settings.maxFeeGwei}
                inputMode="decimal"
                value={maxFee}
                error={feeError('customMaxFeeGwei', maxFee)}
                onBlur={() => setFeeTouched((current) => ({ ...current, customMaxFeeGwei: true }))}
                onChange={(event) => handleCustomFee('customMaxFeeGwei', event.target.value)}
              />
              <TextField
                label={t.settings.priorityFeeGwei}
                inputMode="decimal"
                value={priorityFee}
                error={feeError('customPriorityFeeGwei', priorityFee)}
                onBlur={() =>
                  setFeeTouched((current) => ({ ...current, customPriorityFeeGwei: true }))
                }
                onChange={(event) => handleCustomFee('customPriorityFeeGwei', event.target.value)}
              />
            </div>
          )}
        </div>
      )}

      {devMode && (
        <section
          className="flex flex-col gap-3"
          aria-label={t.settings.customNonce}
          data-settings-row="nonce"
        >
          <h3 className={`px-1 text-pax-subtle ${TYPE.eyebrow}`}>{t.settings.nonce}</h3>
          <SegmentedControl
            label={t.settings.customNonce}
            value={nonceMode}
            options={[
              { value: 'auto', label: t.settings.feeAuto },
              { value: 'manual', label: t.settings.nonceManual },
            ]}
            onChange={handleNonceModeChange}
          />
          {nonceMode === 'manual' && (
            <>
              <TextField
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                label={t.settings.customNonce}
                hideLabel
                aria-label={t.settings.customNonce}
                aria-invalid={nonceInvalid}
                aria-describedby={nonceInvalid ? 'custom-nonce-error' : undefined}
                value={customNonce}
                onChange={(e) => handleNonceChange(e.target.value)}
                placeholder={t.settings.customNoncePlaceholder}
              />
              {nonceInvalid && (
                <p
                  id="custom-nonce-error"
                  role="alert"
                  className={`px-1 text-pax-warning ${TYPE.footnote}`}
                >
                  {t.settings.nonceInvalid}
                </p>
              )}
              <Notice tone="warning">{t.settings.customNonceWarning}</Notice>
            </>
          )}
          {nonceMode === 'auto' && (
            <p className={`px-1 text-pax-mid ${TYPE.footnote}`}>{t.settings.nonceAutoNote}</p>
          )}
          {nonceMode === 'manual' && (
            <p className={`px-1 text-pax-mid ${TYPE.footnote}`}>{t.settings.nonceManualNote}</p>
          )}
        </section>
      )}
      {devMode && (
        <div data-settings-row="hex">
          <SettingsGroup>
            <ListRow
              kind="toggle"
              title={t.settings.showHexData}
              checked={showHexData}
              onCheckedChange={(next) => {
                setShowHexData(next);
                preferencesRepository.update((current) => ({ ...current, showHexData: next }));
              }}
            />
          </SettingsGroup>
        </div>
      )}
    </SettingsPageFrame>
  );
}
