import type { Locale } from './index';

interface DerivedKeyExportMessages {
  keyWarning: string;
  copied: string;
}

export const DERIVED_KEY_EXPORT_MESSAGES: Readonly<Record<Locale, DerivedKeyExportMessages>> = {
  en: {
    keyWarning:
      'Never share your private key. Anyone with this key controls this account and its funds.',
    copied: 'Copied',
  },
  es: {
    keyWarning:
      'Nunca compartas tu clave privada. Cualquier persona con esta clave controla esta cuenta y sus fondos.',
    copied: 'Copiado',
  },
  fr: {
    keyWarning:
      'Ne partagez jamais votre clé privée. Toute personne possédant cette clé contrôle ce compte et ses fonds.',
    copied: 'Copié',
  },
  de: {
    keyWarning:
      'Teile niemals deinen privaten Schlüssel. Wer diesen Schlüssel besitzt, kontrolliert dieses Konto und sein Guthaben.',
    copied: 'Kopiert',
  },
  pt: {
    keyWarning:
      'Nunca partilhe a sua chave privada. Qualquer pessoa com esta chave controla esta conta e os seus fundos.',
    copied: 'Copiado',
  },
  ar: {
    keyWarning: 'لا تشارك مفتاحك الخاص أبداً. أي شخص يملك هذا المفتاح يتحكم في هذا الحساب وأمواله.',
    copied: 'تم النسخ',
  },
  it: {
    keyWarning:
      'Non condividere mai la tua chiave privata. Chiunque possieda questa chiave controlla questo conto e i suoi fondi.',
    copied: 'Copiato',
  },
  hi: {
    keyWarning:
      'अपनी निजी कुंजी कभी साझा न करें। जिसके पास यह कुंजी है, वह इस खाते और इसके धन को नियंत्रित करता है।',
    copied: 'कॉपी किया गया',
  },
  ja: {
    keyWarning:
      '秘密鍵を絶対に共有しないでください。この鍵を持つ人は、このアカウントとその資金を管理できます。',
    copied: 'コピーしました',
  },
  ko: {
    keyWarning:
      '개인 키를 절대 공유하지 마세요. 이 키를 가진 사람은 이 계정과 자금을 제어할 수 있습니다.',
    copied: '복사됨',
  },
};
