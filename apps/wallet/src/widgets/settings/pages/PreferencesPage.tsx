'use client';

import { useEffect, useRef, useState } from 'react';
import { ListRow, Spinner } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { CURRENCY_RATES_EVENT, ensureRates, getRatesFreshness } from '@/lib/currency';
import { LOCALE_DISPLAY_NAMES } from '@/lib/locale';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useLocale } from '@/providers/LocaleProvider';
import { useDesktopAnchor } from '@/widgets/shell/desktop/anchors';
import { ReadRow, SettingsGroup } from '../SettingsGroup';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

/** Shared exchange-rate state: the Currency list refreshes it after a choice. */
export function useRateStatus() {
  const [rateStatus, setRateStatus] = useState(getRatesFreshness);
  const [refreshing, setRefreshing] = useState(false);
  const refreshRates = async () => {
    setRefreshing(true);
    try {
      await ensureRates();
    } finally {
      setRateStatus(getRatesFreshness());
      setRefreshing(false);
    }
  };
  return { rateStatus, refreshing, refreshRates };
}

export function PreferencesPage({ onOpenPage, showHeading }: SettingsPageProps) {
  const { locale, t } = useLocale();
  const [currency, setCurrency] = useState(() => preferencesRepository.read().currency);
  // A currency chosen in the desktop popover leaves this pane mounted: read it again.
  useEffect(() => {
    const refresh = () => setCurrency(preferencesRepository.read().currency);
    window.addEventListener(CURRENCY_RATES_EVENT, refresh);
    return () => window.removeEventListener(CURRENCY_RATES_EVENT, refresh);
  }, []);
  // On the desktop the currency and language lists open as popovers at the row that opened them.
  const anchor = useRef<HTMLElement | null>(null);
  const currencyRow = useRef<HTMLDivElement>(null);
  const languageRow = useRef<HTMLDivElement>(null);
  useDesktopAnchor('settings', anchor);
  const openAt = (row: HTMLDivElement | null, slug: string) => {
    anchor.current = row;
    onOpenPage?.(slug);
  };
  const { rateStatus, refreshing, refreshRates } = useRateStatus();
  const failed = rateStatus !== 'fresh';
  return (
    <SettingsPageFrame title={t.settings.displayPreferences} showHeading={showHeading}>
      <SettingsGroup>
        <div ref={currencyRow} data-settings-row="currency">
          <ListRow
            title={t.settings.currency}
            value={currency}
            onClick={() => openAt(currencyRow.current, 'preferences/currency')}
          />
        </div>
        <div ref={languageRow} data-settings-row="language">
          <ListRow
            title={t.settings.language}
            value={LOCALE_DISPLAY_NAMES[locale]}
            onClick={() => openAt(languageRow.current, 'preferences/language')}
          />
        </div>
      </SettingsGroup>
      <SettingsGroup
        footnote={
          <span className="flex items-center justify-between gap-2">
            <span>{t.settings.ratesLive}</span>
            {failed ? (
              <button
                type="button"
                aria-label={t.settings.retryRates}
                onClick={() => void refreshRates()}
                disabled={refreshing}
                className={`-my-3 inline-flex min-h-11 items-center gap-2 text-pax-accent disabled:text-pax-mid-dark ${TYPE.rowSubStrong}`}
              >
                {refreshing ? <Spinner size={20} /> : null}
                {t.common.retry}
              </button>
            ) : null}
          </span>
        }
      >
        <ReadRow
          title={t.settings.exchangeRates}
          value={
            refreshing ? (
              <Spinner size={20} />
            ) : (
              <span className={failed ? 'text-pax-error' : undefined}>
                {rateStatus === 'fresh'
                  ? t.settings.rateFresh
                  : rateStatus === 'stale'
                    ? t.settings.rateStale
                    : t.settings.rateUnavailable}
              </span>
            )
          }
        />
      </SettingsGroup>
    </SettingsPageFrame>
  );
}
