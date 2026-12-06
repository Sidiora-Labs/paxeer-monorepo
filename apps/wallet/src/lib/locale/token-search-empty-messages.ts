import type { Locale } from './index';

export const TOKEN_SEARCH_EMPTY_MESSAGES = {
  en: { noTokensFound: 'No tokens found' },
  es: { noTokensFound: 'No se encontraron tokens' },
  fr: { noTokensFound: 'Aucun jeton trouvé' },
  de: { noTokensFound: 'Keine Token gefunden' },
  pt: { noTokensFound: 'Nenhum token encontrado' },
  ar: { noTokensFound: 'لم يتم العثور على رموز' },
  it: { noTokensFound: 'Nessun token trovato' },
  hi: { noTokensFound: 'कोई टोकन नहीं मिला' },
  ja: { noTokensFound: 'トークンが見つかりません' },
  ko: { noTokensFound: '토큰을 찾을 수 없습니다' },
} as const satisfies Readonly<Record<Locale, { readonly noTokensFound: string }>>;
