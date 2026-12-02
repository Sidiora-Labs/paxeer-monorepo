'use client';

import { useLocale, type Locale } from '@/providers/LocaleProvider';

interface PwaCopy {
  restart: string;
  ready: string;
  blocked: string;
  failed: string;
}

const COPY: Record<Locale, PwaCopy> = {
  en: {
    ready: 'Update ready',
    restart: 'Restart',
    blocked: 'Notifications are blocked in your browser settings',
    failed: 'Could not turn on notifications',
  },
  es: {
    ready: 'Actualización lista',
    restart: 'Reiniciar',
    blocked: 'Las notificaciones están bloqueadas en la configuración del navegador',
    failed: 'No se pudieron activar las notificaciones',
  },
  ar: {
    ready: 'التحديث جاهز',
    restart: 'إعادة التشغيل',
    blocked: 'الإشعارات محظورة في إعدادات المتصفح',
    failed: 'تعذّر تشغيل الإشعارات',
  },
  fr: {
    ready: 'Mise à jour prête',
    restart: 'Redémarrer',
    blocked: 'Les notifications sont bloquées dans les paramètres du navigateur',
    failed: 'Impossible d’activer les notifications',
  },
  de: {
    ready: 'Update bereit',
    restart: 'Neu starten',
    blocked: 'Mitteilungen sind in den Browsereinstellungen blockiert',
    failed: 'Mitteilungen konnten nicht aktiviert werden',
  },
  pt: {
    ready: 'Atualização pronta',
    restart: 'Reiniciar',
    blocked: 'As notificações estão bloqueadas nas definições do navegador',
    failed: 'Não foi possível ativar as notificações',
  },
  it: {
    ready: 'Aggiornamento pronto',
    restart: 'Riavvia',
    blocked: 'Le notifiche sono bloccate nelle impostazioni del browser',
    failed: 'Impossibile attivare le notifiche',
  },
  hi: {
    ready: 'अपडेट तैयार है',
    restart: 'फिर से शुरू करें',
    blocked: 'आपके ब्राउज़र की सेटिंग में सूचनाएँ ब्लॉक हैं',
    failed: 'सूचनाएँ चालू नहीं हो सकीं',
  },
  ja: {
    ready: '更新の準備ができました',
    restart: '再起動',
    blocked: 'ブラウザーの設定で通知がブロックされています',
    failed: '通知を有効にできませんでした',
  },
  ko: {
    ready: '업데이트 준비 완료',
    restart: '다시 시작',
    blocked: '브라우저 설정에서 알림이 차단되어 있습니다',
    failed: '알림을 켤 수 없습니다',
  },
};

export function usePwaCopy(): PwaCopy {
  try {
    return COPY[useLocale().locale];
  } catch {
    return COPY.en;
  }
}
