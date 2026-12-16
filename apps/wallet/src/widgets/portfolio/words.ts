'use client';

/**
 * The wording of the Wallet tab and the token page (catalogue group `portfolio`).
 * Outside a locale provider (the unit cases) the English group is used.
 */

import { en, type MessageCatalog } from '@/lib/locale/messages';
import type { Locale } from '@/lib/locale';
import { useLocale } from '@/providers/LocaleProvider';

const homeWords = {
  amountUnavailable: 'Amount unavailable',
  priceUnavailable: 'Price unavailable',
  unpricedTokens: 'Excludes {n} tokens without a price',
  unknownPrecision: 'Excludes {n} tokens with unknown precision',
  changeExclusions: 'Change excludes {n} tokens without price history',
  historyEmpty: 'No value history yet',
  historyFailed: 'Value history did not load.',
  historyRange: 'Value history range',
  nativeHistory: 'PAX value history',
  rangeDay: '1D',
  rangeWeek: '1W',
  rangeMonth: '1M',
  rangeYear: '1Y',
  rangeAll: 'All',
};

const localizedHomeWords: Readonly<Record<Locale, typeof homeWords>> = {
  en: homeWords,
  es: {
    ...homeWords,
    amountUnavailable: 'Importe no disponible',
    priceUnavailable: 'Precio no disponible',
    unpricedTokens: 'Excluye {n} tokens sin precio',
    unknownPrecision: 'Excluye {n} tokens con precisión desconocida',
    changeExclusions: 'El cambio excluye {n} tokens sin historial de precios',
    historyEmpty: 'Aún no hay historial de valor',
    historyFailed: 'No se pudo cargar el historial de valor.',
    historyRange: 'Periodo del historial de valor',
    nativeHistory: 'Historial de valor de PAX',
    rangeAll: 'Todo',
  },
  fr: {
    ...homeWords,
    amountUnavailable: 'Montant indisponible',
    priceUnavailable: 'Prix indisponible',
    unpricedTokens: 'Exclut {n} tokens sans prix',
    unknownPrecision: 'Exclut {n} tokens de précision inconnue',
    changeExclusions: 'La variation exclut {n} tokens sans historique de prix',
    historyEmpty: 'Aucun historique de valeur pour le moment',
    historyFailed: 'L’historique de valeur n’a pas pu être chargé.',
    historyRange: 'Période de l’historique de valeur',
    nativeHistory: 'Historique de valeur de PAX',
    rangeAll: 'Tout',
  },
  de: {
    ...homeWords,
    amountUnavailable: 'Betrag nicht verfügbar',
    priceUnavailable: 'Preis nicht verfügbar',
    unpricedTokens: 'Ohne {n} Token ohne Preis',
    unknownPrecision: 'Ohne {n} Token mit unbekannter Genauigkeit',
    changeExclusions: 'Änderung ohne {n} Token ohne Preisverlauf',
    historyEmpty: 'Noch kein Wertverlauf',
    historyFailed: 'Wertverlauf konnte nicht geladen werden.',
    historyRange: 'Zeitraum des Wertverlaufs',
    nativeHistory: 'PAX-Wertverlauf',
    rangeAll: 'Alle',
  },
  pt: {
    ...homeWords,
    amountUnavailable: 'Valor indisponível',
    priceUnavailable: 'Preço indisponível',
    unpricedTokens: 'Exclui {n} tokens sem preço',
    unknownPrecision: 'Exclui {n} tokens com precisão desconhecida',
    changeExclusions: 'A variação exclui {n} tokens sem histórico de preços',
    historyEmpty: 'Ainda não há histórico de valor',
    historyFailed: 'Não foi possível carregar o histórico de valor.',
    historyRange: 'Período do histórico de valor',
    nativeHistory: 'Histórico de valor de PAX',
    rangeAll: 'Tudo',
  },
  ar: {
    ...homeWords,
    amountUnavailable: 'المبلغ غير متاح',
    priceUnavailable: 'السعر غير متاح',
    unpricedTokens: 'يستثني {n} من الرموز دون سعر',
    unknownPrecision: 'يستثني {n} من الرموز بدقة غير معروفة',
    changeExclusions: 'التغير يستثني {n} من الرموز دون سجل أسعار',
    historyEmpty: 'لا يوجد سجل للقيمة بعد',
    historyFailed: 'تعذر تحميل سجل القيمة.',
    historyRange: 'فترة سجل القيمة',
    nativeHistory: 'سجل قيمة PAX',
    rangeAll: 'الكل',
  },
  it: {
    ...homeWords,
    amountUnavailable: 'Importo non disponibile',
    priceUnavailable: 'Prezzo non disponibile',
    unpricedTokens: 'Esclude {n} token senza prezzo',
    unknownPrecision: 'Esclude {n} token con precisione sconosciuta',
    changeExclusions: 'La variazione esclude {n} token senza storico dei prezzi',
    historyEmpty: 'Nessuno storico del valore disponibile',
    historyFailed: 'Impossibile caricare lo storico del valore.',
    historyRange: 'Periodo dello storico del valore',
    nativeHistory: 'Storico del valore di PAX',
    rangeAll: 'Tutto',
  },
  hi: {
    ...homeWords,
    amountUnavailable: 'राशि उपलब्ध नहीं है',
    priceUnavailable: 'कीमत उपलब्ध नहीं है',
    unpricedTokens: 'बिना कीमत वाले {n} टोकन शामिल नहीं हैं',
    unknownPrecision: 'अज्ञात परिशुद्धता वाले {n} टोकन शामिल नहीं हैं',
    changeExclusions: 'बदलाव में बिना कीमत इतिहास वाले {n} टोकन शामिल नहीं हैं',
    historyEmpty: 'अभी मूल्य का इतिहास नहीं है',
    historyFailed: 'मूल्य का इतिहास लोड नहीं हुआ।',
    historyRange: 'मूल्य इतिहास की अवधि',
    nativeHistory: 'PAX मूल्य का इतिहास',
    rangeAll: 'सभी',
  },
  ja: {
    ...homeWords,
    amountUnavailable: '数量を取得できません',
    priceUnavailable: '価格を取得できません',
    unpricedTokens: '価格のないトークン{n}件を除外',
    unknownPrecision: '精度が不明なトークン{n}件を除外',
    changeExclusions: '価格履歴のないトークン{n}件を変動額から除外',
    historyEmpty: '評価額の履歴はまだありません',
    historyFailed: '評価額の履歴を読み込めませんでした。',
    historyRange: '評価額履歴の期間',
    nativeHistory: 'PAX評価額の履歴',
    rangeAll: 'すべて',
  },
  ko: {
    ...homeWords,
    amountUnavailable: '수량을 사용할 수 없습니다',
    priceUnavailable: '가격을 사용할 수 없습니다',
    unpricedTokens: '가격이 없는 토큰 {n}개 제외',
    unknownPrecision: '정밀도를 알 수 없는 토큰 {n}개 제외',
    changeExclusions: '변동액에서 가격 내역이 없는 토큰 {n}개 제외',
    historyEmpty: '아직 평가액 내역이 없습니다',
    historyFailed: '평가액 내역을 불러오지 못했습니다.',
    historyRange: '평가액 내역 기간',
    nativeHistory: 'PAX 평가액 내역',
    rangeAll: '전체',
  },
};

export type PortfolioWords = MessageCatalog['portfolio'] & typeof homeWords;
export const AMOUNT_UNAVAILABLE = homeWords.amountUnavailable;

const fallbackWords: PortfolioWords = { ...en.portfolio, ...homeWords };
const wordsByCatalog = new WeakMap<MessageCatalog['portfolio'], Map<Locale, PortfolioWords>>();

export function usePortfolioWords(): PortfolioWords {
  // `useLocale` reads its context first and throws only after it, so the hook order holds either way.
  try {
    const { t, locale } = useLocale();
    let wordsByLocale = wordsByCatalog.get(t.portfolio);
    if (!wordsByLocale) {
      wordsByLocale = new Map();
      wordsByCatalog.set(t.portfolio, wordsByLocale);
    }
    let words = wordsByLocale.get(locale);
    if (!words) {
      words = { ...t.portfolio, ...localizedHomeWords[locale] };
      wordsByLocale.set(locale, words);
    }
    return words;
  } catch {
    return fallbackWords;
  }
}

/** Fills `{name}` slots of a catalogue text. */
export function fill(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{(\w+)\}/g, (slot, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : slot
  );
}
