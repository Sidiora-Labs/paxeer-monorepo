'use client';

import { useContext, useEffect, useRef } from 'react';
import { ShellCoreContext } from '@/widgets/shell/context';
import { useLocale } from '@/providers/LocaleProvider';
import type { Locale } from '@/lib/locale';
import type { TabRoute } from '@/domains/shell';

/**
 * The four destinations, in order, shared by the phone tab bar and the desktop page links.
 * `labelKey` is a key of the message catalogue; `label` is the text in English.
 */
export const TAB_ITEMS: readonly {
  route: TabRoute;
  labelKey: string;
  label: string;
  icon: string;
}[] = [
  { route: 'portfolio', labelKey: 'nav.portfolio', label: 'Wallet', icon: 'wallet' },
  { route: 'swap', labelKey: 'nav.swap', label: 'Swap', icon: 'swap' },
  { route: 'transactions', labelKey: 'nav.activity', label: 'Activity', icon: 'clock' },
  { route: 'discover', labelKey: 'nav.discover', label: 'Discover', icon: 'compass' },
];

export const SETTINGS_ITEM = { labelKey: 'nav.settings', label: 'Settings', icon: 'settings' };

export function useTabNavigation(): (tab: TabRoute) => void {
  const core = useContext(ShellCoreContext);
  const pendingHome = useRef(false);
  const askedDiscard = useRef(false);
  useEffect(() => {
    if (!pendingHome.current || !core) return;
    if (core.location.overlay === 'discard') {
      askedDiscard.current = true;
      return;
    }
    if (askedDiscard.current && core.location.sheets.length) {
      pendingHome.current = false;
      return;
    }
    if (core.location.tab === 'portfolio' && !core.location.sheets.length) {
      pendingHome.current = false;
      core.popToRoot();
    }
  }, [core]);
  return (tab) => {
    if (!core) return;
    pendingHome.current = tab === 'portfolio';
    askedDiscard.current = false;
    core.switchTab(tab);
    if (tab === 'portfolio' && !core.location.sheets.length) {
      pendingHome.current = false;
      core.popToRoot();
    }
  };
}

const NAV_COPY: Record<Locale, { updateReady: string; restart: string; removeFailed: string }> = {
  it: {
    updateReady: 'Aggiornamento pronto',
    restart: 'Riavvia',
    removeFailed: 'Impossibile rimuovere la rete. Riprova.',
  },
  hi: {
    updateReady: 'अपडेट तैयार है',
    restart: 'फिर से शुरू करें',
    removeFailed: 'नेटवर्क हटाया नहीं जा सका। फिर से कोशिश करें।',
  },
  ja: {
    updateReady: '更新の準備ができました',
    restart: '再起動',
    removeFailed: 'ネットワークを削除できませんでした。もう一度お試しください。',
  },
  ko: {
    updateReady: '업데이트 준비 완료',
    restart: '다시 시작',
    removeFailed: '네트워크를 삭제하지 못했습니다. 다시 시도하세요.',
  },
  en: {
    updateReady: 'Update ready',
    restart: 'Restart',
    removeFailed: 'The network could not be removed. Try again.',
  },
  es: {
    updateReady: 'Actualización lista',
    restart: 'Reiniciar',
    removeFailed: 'No se pudo eliminar la red. Inténtalo de nuevo.',
  },
  ar: {
    updateReady: 'التحديث جاهز',
    restart: 'إعادة التشغيل',
    removeFailed: 'تعذرت إزالة الشبكة. حاول مرة أخرى.',
  },
  fr: {
    updateReady: 'Mise à jour prête',
    restart: 'Redémarrer',
    removeFailed: 'Impossible de supprimer le réseau. Réessayez.',
  },
  de: {
    updateReady: 'Update bereit',
    restart: 'Neu starten',
    removeFailed: 'Das Netzwerk konnte nicht entfernt werden. Versuche es erneut.',
  },
  pt: {
    updateReady: 'Atualização pronta',
    restart: 'Reiniciar',
    removeFailed: 'Não foi possível remover a rede. Tente novamente.',
  },
};

export function useNavigationCopy() {
  let locale: Locale = 'en';
  try {
    locale = useLocale().locale;
  } catch {
    // Standalone navigation uses English without a locale provider.
  }
  return NAV_COPY[locale];
}
