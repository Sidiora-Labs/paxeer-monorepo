import type { Locale } from './index';

interface DeriveOneTapMessages {
  newAccount: string;
  failed: string;
}

export const DERIVE_ONE_TAP_MESSAGES: Readonly<Record<Locale, DeriveOneTapMessages>> = {
  en: { newAccount: 'New account', failed: 'Could not add an account. Try again.' },
  es: { newAccount: 'Nueva cuenta', failed: 'No se pudo añadir una cuenta. Inténtalo de nuevo.' },
  fr: { newAccount: 'Nouveau compte', failed: 'Impossible d’ajouter un compte. Réessayez.' },
  de: {
    newAccount: 'Neues Konto',
    failed: 'Konto konnte nicht hinzugefügt werden. Versuche es erneut.',
  },
  pt: {
    newAccount: 'Nova conta',
    failed: 'Não foi possível adicionar uma conta. Tente novamente.',
  },
  ar: { newAccount: 'حساب جديد', failed: 'تعذرت إضافة حساب. حاول مرة أخرى.' },
  it: { newAccount: 'Nuovo account', failed: 'Impossibile aggiungere un account. Riprova.' },
  hi: { newAccount: 'नया खाता', failed: 'खाता नहीं जोड़ा जा सका। फिर से कोशिश करें।' },
  ja: {
    newAccount: '新しいアカウント',
    failed: 'アカウントを追加できませんでした。もう一度お試しください。',
  },
  ko: { newAccount: '새 계정', failed: '계정을 추가할 수 없습니다. 다시 시도하세요.' },
};
