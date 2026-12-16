import type { Locale } from './index';

export const TX_NOT_FOUND_MESSAGES: Record<Locale, { notFoundBody: string }> = {
  en: { notFoundBody: 'This transaction was not found on the network.' },
  es: { notFoundBody: 'No se encontró esta transacción en la red.' },
  fr: { notFoundBody: 'Cette transaction est introuvable sur le réseau.' },
  de: { notFoundBody: 'Diese Transaktion wurde im Netzwerk nicht gefunden.' },
  pt: { notFoundBody: 'Esta transação não foi encontrada na rede.' },
  ar: { notFoundBody: 'لم يتم العثور على هذه المعاملة على الشبكة.' },
  it: { notFoundBody: 'Questa transazione non è stata trovata sulla rete.' },
  hi: { notFoundBody: 'यह लेनदेन नेटवर्क पर नहीं मिला।' },
  ja: { notFoundBody: 'このトランザクションはネットワーク上で見つかりませんでした。' },
  ko: { notFoundBody: '네트워크에서 이 거래를 찾을 수 없습니다.' },
};
