import type { Locale } from './index';

type AgentValidationMessages = {
  nameRule: string;
  claimInvalid: string;
  claimExpired: string;
};

export const AGENT_VALIDATION_MESSAGES: Record<Locale, AgentValidationMessages> = {
  en: {
    nameRule: 'Use 1 to 128 letters (A-Z, a-z), digits, hyphens or underscores.',
    claimInvalid: 'This is not a valid claim code.',
    claimExpired: 'This claim code has expired. Ask the agent for a new code.',
  },
  es: {
    nameRule: 'Usa de 1 a 128 letras (A-Z, a-z), dígitos, guiones o guiones bajos.',
    claimInvalid: 'Este código de vinculación no es válido.',
    claimExpired: 'Este código de vinculación ha caducado. Pide al agente un código nuevo.',
  },
  fr: {
    nameRule: 'Utilisez de 1 à 128 lettres (A-Z, a-z), chiffres, tirets ou traits de soulignement.',
    claimInvalid: 'Ce code de rattachement est invalide.',
    claimExpired: 'Ce code de rattachement a expiré. Demandez un nouveau code à l’agent.',
  },
  de: {
    nameRule: 'Verwende 1 bis 128 Buchstaben (A-Z, a-z), Ziffern, Bindestriche oder Unterstriche.',
    claimInvalid: 'Dieser Zuordnungscode ist ungültig.',
    claimExpired: 'Dieser Zuordnungscode ist abgelaufen. Bitte den Agenten um einen neuen Code.',
  },
  pt: {
    nameRule: 'Use de 1 a 128 letras (A-Z, a-z), dígitos, hífens ou sublinhados.',
    claimInvalid: 'Este código de vinculação não é válido.',
    claimExpired: 'Este código de vinculação expirou. Peça um novo código ao agente.',
  },
  ar: {
    nameRule: 'استخدم من 1 إلى 128 حرفًا لاتينيًا (A-Z, a-z) أو رقمًا أو شرطة (-) أو شرطة سفلية (_).',
    claimInvalid: 'رمز المطالبة هذا غير صالح.',
    claimExpired: 'انتهت صلاحية رمز المطالبة هذا. اطلب رمزًا جديدًا من الوكيل.',
  },
  it: {
    nameRule: 'Usa da 1 a 128 lettere (A-Z, a-z), cifre, trattini o trattini bassi.',
    claimInvalid: 'Questo codice di associazione non è valido.',
    claimExpired: 'Questo codice di associazione è scaduto. Chiedi un nuovo codice all’agente.',
  },
  hi: {
    nameRule: '1 से 128 अक्षर (A-Z, a-z), अंक, हाइफ़न या अंडरस्कोर का उपयोग करें।',
    claimInvalid: 'यह दावा कोड मान्य नहीं है।',
    claimExpired: 'इस दावा कोड की समय सीमा समाप्त हो गई है। एजेंट से नया कोड माँगें।',
  },
  ja: {
    nameRule: '1～128文字の英字（A-Z、a-z）、数字、ハイフン、アンダースコアを使用してください。',
    claimInvalid: '有効な申請コードではありません。',
    claimExpired: 'この申請コードは期限切れです。エージェントに新しいコードを依頼してください。',
  },
  ko: {
    nameRule: '영문자(A-Z, a-z), 숫자, 하이픈 또는 밑줄을 1~128자 입력하세요.',
    claimInvalid: '유효한 청구 코드가 아닙니다.',
    claimExpired: '이 청구 코드는 만료되었습니다. 에이전트에게 새 코드를 요청하세요.',
  },
};
