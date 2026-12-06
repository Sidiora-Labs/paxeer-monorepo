import type { Locale } from './index';

export interface SlippageMessages {
  veryHigh: string;
  range: string;
}

export const SLIPPAGE_MESSAGES = {
  en: {
    veryHigh: 'High slippage ({percent}%) may result in unfavorable swap rates or front-running.',
    range: 'Enter 0.01% to 49.99%',
  },
  es: {
    veryHigh: 'Un deslizamiento alto ({percent}%) puede dar lugar a tipos de cambio desfavorables o a operaciones anticipadas (front-running).',
    range: 'Introduce entre 0.01% y 49.99%',
  },
  fr: {
    veryHigh: 'Un glissement élevé ({percent}%) peut entraîner des taux de change défavorables ou des transactions anticipées (front-running).',
    range: 'Saisissez une valeur entre 0.01% et 49.99%',
  },
  de: {
    veryHigh: 'Hohe Slippage ({percent}%) kann zu ungünstigen Tauschkursen oder Front-Running führen.',
    range: 'Geben Sie 0.01% bis 49.99% ein',
  },
  pt: {
    veryHigh: 'Uma derrapagem alta ({percent}%) pode resultar em taxas de troca desfavoráveis ou em operações antecipadas (front-running).',
    range: 'Insira entre 0.01% e 49.99%',
  },
  ar: {
    veryHigh: 'قد يؤدي الانزلاق المرتفع ({percent}%) إلى أسعار مبادلة غير مواتية أو استباق المعاملات.',
    range: 'أدخل قيمة من 0.01% إلى 49.99%',
  },
  it: {
    veryHigh: 'Uno slippage elevato ({percent}%) può comportare tassi di scambio sfavorevoli o operazioni anticipate (front-running).',
    range: 'Inserisci un valore da 0.01% a 49.99%',
  },
  hi: {
    veryHigh: 'अधिक स्लिपेज ({percent}%) के कारण प्रतिकूल स्वैप दरें या फ्रंट-रनिंग हो सकती है।',
    range: '0.01% से 49.99% तक दर्ज करें',
  },
  ja: {
    veryHigh: '高いスリッページ（{percent}%）は、不利なスワップレートやフロントランニングにつながる可能性があります。',
    range: '0.01%から49.99%を入力してください',
  },
  ko: {
    veryHigh: '높은 슬리피지({percent}%)는 불리한 스왑 환율이나 선행매매를 초래할 수 있습니다.',
    range: '0.01%에서 49.99% 사이로 입력하세요',
  },
} satisfies Record<Locale, SlippageMessages>;

export function getSlippageMessages(locale: Locale): SlippageMessages {
  return SLIPPAGE_MESSAGES[locale];
}
