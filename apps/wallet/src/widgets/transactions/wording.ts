import type { Locale } from '@/lib/locale';

interface ActivityWords {
  approve: string;
  token: string;
  noLoadedMatch: string;
}

export const ACTIVITY_WORDS: Record<Locale, ActivityWords> = {
  en: { approve: 'Approve', token: 'token', noLoadedMatch: 'No match in loaded activity' },
  es: {
    approve: 'Aprobar',
    token: 'token',
    noLoadedMatch: 'Sin coincidencias en la actividad cargada',
  },
  fr: {
    approve: 'Approuver',
    token: 'jeton',
    noLoadedMatch: 'Aucun résultat dans l’activité chargée',
  },
  de: {
    approve: 'Genehmigen',
    token: 'Token',
    noLoadedMatch: 'Kein Treffer in der geladenen Aktivität',
  },
  pt: {
    approve: 'Aprovar',
    token: 'token',
    noLoadedMatch: 'Sem resultados na atividade carregada',
  },
  ar: { approve: 'الموافقة على', token: 'الرمز', noLoadedMatch: 'لا توجد نتائج في النشاط المحمّل' },
  it: {
    approve: 'Approva',
    token: 'token',
    noLoadedMatch: 'Nessun risultato nell’attività caricata',
  },
  hi: { approve: 'मंज़ूरी दें', token: 'टोकन', noLoadedMatch: 'लोड की गई गतिविधि में कोई मिलान नहीं' },
  ja: {
    approve: '承認',
    token: 'トークン',
    noLoadedMatch: '読み込み済みの履歴に一致する結果はありません',
  },
  ko: { approve: '승인', token: '토큰', noLoadedMatch: '불러온 활동에 일치하는 항목이 없습니다' },
};
