import type { Locale } from '@/lib/locale';

interface SettingsWording {
  signOutConfirm: string;
  signOutFailed: string;
  pushBlocked: string;
  pushEnableFailed: string;
  pushDisableFailed: string;
  advancedEmpty: string;
}

const wording: Record<Locale, SettingsWording> = {
  en: {
    signOutConfirm: 'Sign out of this wallet?',
    signOutFailed: 'Could not sign out. Try again.',
    pushBlocked: 'Notifications are blocked in your browser settings',
    pushEnableFailed: 'Could not turn on notifications',
    pushDisableFailed: 'Could not turn off notifications',
    advancedEmpty: 'No advanced settings are available',
  },
  es: {
    signOutConfirm: '¿Cerrar sesión en esta billetera?',
    signOutFailed: 'No se pudo cerrar sesión. Inténtalo de nuevo.',
    pushBlocked: 'Las notificaciones están bloqueadas en la configuración de tu navegador',
    pushEnableFailed: 'No se pudieron activar las notificaciones',
    pushDisableFailed: 'No se pudieron desactivar las notificaciones',
    advancedEmpty: 'No hay ajustes avanzados disponibles',
  },
  fr: {
    signOutConfirm: 'Se déconnecter de ce portefeuille ?',
    signOutFailed: 'Impossible de se déconnecter. Réessayez.',
    pushBlocked: 'Les notifications sont bloquées dans les paramètres de votre navigateur',
    pushEnableFailed: 'Impossible d’activer les notifications',
    pushDisableFailed: 'Impossible de désactiver les notifications',
    advancedEmpty: 'Aucun paramètre avancé n’est disponible',
  },
  de: {
    signOutConfirm: 'Von dieser Wallet abmelden?',
    signOutFailed: 'Abmelden fehlgeschlagen. Versuche es erneut.',
    pushBlocked: 'Benachrichtigungen sind in deinen Browsereinstellungen blockiert',
    pushEnableFailed: 'Benachrichtigungen konnten nicht aktiviert werden',
    pushDisableFailed: 'Benachrichtigungen konnten nicht deaktiviert werden',
    advancedEmpty: 'Keine erweiterten Einstellungen verfügbar',
  },
  pt: {
    signOutConfirm: 'Sair desta carteira?',
    signOutFailed: 'Não foi possível sair. Tente novamente.',
    pushBlocked: 'As notificações estão bloqueadas nas configurações do seu navegador',
    pushEnableFailed: 'Não foi possível ativar as notificações',
    pushDisableFailed: 'Não foi possível desativar as notificações',
    advancedEmpty: 'Nenhuma configuração avançada está disponível',
  },
  ar: {
    signOutConfirm: 'تسجيل الخروج من هذه المحفظة؟',
    signOutFailed: 'تعذر تسجيل الخروج. حاول مرة أخرى.',
    pushBlocked: 'الإشعارات محظورة في إعدادات متصفحك',
    pushEnableFailed: 'تعذر تفعيل الإشعارات',
    pushDisableFailed: 'تعذر إيقاف الإشعارات',
    advancedEmpty: 'لا توجد إعدادات متقدمة متاحة',
  },
  it: {
    signOutConfirm: 'Uscire da questo portafoglio?',
    signOutFailed: 'Impossibile uscire. Riprova.',
    pushBlocked: 'Le notifiche sono bloccate nelle impostazioni del browser',
    pushEnableFailed: 'Impossibile attivare le notifiche',
    pushDisableFailed: 'Impossibile disattivare le notifiche',
    advancedEmpty: 'Nessuna impostazione avanzata disponibile',
  },
  hi: {
    signOutConfirm: 'इस वॉलेट से साइन आउट करें?',
    signOutFailed: 'साइन आउट नहीं हो सका। फिर से कोशिश करें।',
    pushBlocked: 'आपके ब्राउज़र की सेटिंग में सूचनाएँ अवरुद्ध हैं',
    pushEnableFailed: 'सूचनाएँ चालू नहीं हो सकीं',
    pushDisableFailed: 'सूचनाएँ बंद नहीं हो सकीं',
    advancedEmpty: 'कोई उन्नत सेटिंग उपलब्ध नहीं है',
  },
  ja: {
    signOutConfirm: 'このウォレットからサインアウトしますか？',
    signOutFailed: 'サインアウトできませんでした。もう一度お試しください。',
    pushBlocked: 'ブラウザーの設定で通知がブロックされています',
    pushEnableFailed: '通知をオンにできませんでした',
    pushDisableFailed: '通知をオフにできませんでした',
    advancedEmpty: '利用できる詳細設定はありません',
  },
  ko: {
    signOutConfirm: '이 지갑에서 로그아웃하시겠어요?',
    signOutFailed: '로그아웃하지 못했습니다. 다시 시도해 주세요.',
    pushBlocked: '브라우저 설정에서 알림이 차단되어 있습니다',
    pushEnableFailed: '알림을 켜지 못했습니다',
    pushDisableFailed: '알림을 끄지 못했습니다',
    advancedEmpty: '사용 가능한 고급 설정이 없습니다',
  },
};

export function settingsWording(locale: Locale): SettingsWording {
  return wording[locale];
}
