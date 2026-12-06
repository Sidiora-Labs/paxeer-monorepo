import type { Locale } from './index';
import { useLocale } from '@/providers/LocaleProvider';

const en = {
  title: 'Fingerprint and face unlock',
  description: 'Use a strong biometric to unlock this device wallet.',
  reason: 'Unlock your wallet',
  covered: 'Wallet locked',
  enabled: 'Fingerprint and face unlock is on',
  disabled: 'Fingerprint and face unlock is off',
  unavailable: 'Biometric unlock is unavailable. Use your PIN.',
  failed: 'Could not change biometric unlock. Try again.',
};

export type NativeMessages = typeof en;

export const NATIVE_MESSAGES: Readonly<Record<Locale, NativeMessages>> = {
  en,
  es: {
    title: 'Desbloqueo con huella y rostro',
    description: 'Usa biometría fuerte para desbloquear esta cartera del dispositivo.',
    reason: 'Desbloquea tu cartera',
    covered: 'Cartera bloqueada',
    enabled: 'Desbloqueo con huella y rostro activado',
    disabled: 'Desbloqueo con huella y rostro desactivado',
    unavailable: 'El desbloqueo biométrico no está disponible. Usa tu PIN.',
    failed: 'No se pudo cambiar el desbloqueo biométrico. Inténtalo de nuevo.',
  },
  fr: {
    title: 'Déverrouillage par empreinte et visage',
    description: 'Utilisez une biométrie forte pour déverrouiller ce portefeuille sur l’appareil.',
    reason: 'Déverrouillez votre portefeuille',
    covered: 'Portefeuille verrouillé',
    enabled: 'Déverrouillage par empreinte et visage activé',
    disabled: 'Déverrouillage par empreinte et visage désactivé',
    unavailable: 'Le déverrouillage biométrique est indisponible. Utilisez votre PIN.',
    failed: 'Impossible de modifier le déverrouillage biométrique. Réessayez.',
  },
  de: {
    title: 'Mit Fingerabdruck und Gesicht entsperren',
    description: 'Entsperre diese Geräte-Wallet mit starker Biometrie.',
    reason: 'Wallet entsperren',
    covered: 'Wallet gesperrt',
    enabled: 'Entsperren mit Fingerabdruck und Gesicht aktiviert',
    disabled: 'Entsperren mit Fingerabdruck und Gesicht deaktiviert',
    unavailable: 'Biometrisches Entsperren ist nicht verfügbar. Verwende deine PIN.',
    failed: 'Biometrisches Entsperren konnte nicht geändert werden. Versuche es erneut.',
  },
  pt: {
    title: 'Desbloqueio por impressão digital e rosto',
    description: 'Use biometria forte para desbloquear esta carteira no dispositivo.',
    reason: 'Desbloqueie a sua carteira',
    covered: 'Carteira bloqueada',
    enabled: 'Desbloqueio por impressão digital e rosto ativado',
    disabled: 'Desbloqueio por impressão digital e rosto desativado',
    unavailable: 'O desbloqueio biométrico está indisponível. Use o seu PIN.',
    failed: 'Não foi possível alterar o desbloqueio biométrico. Tente novamente.',
  },
  ar: {
    title: 'فتح القفل بالبصمة والوجه',
    description: 'استخدم قياسات حيوية قوية لفتح محفظة هذا الجهاز.',
    reason: 'افتح محفظتك',
    covered: 'المحفظة مقفلة',
    enabled: 'تم تفعيل فتح القفل بالبصمة والوجه',
    disabled: 'تم إيقاف فتح القفل بالبصمة والوجه',
    unavailable: 'فتح القفل بالقياسات الحيوية غير متاح. استخدم رمز PIN.',
    failed: 'تعذر تغيير فتح القفل بالقياسات الحيوية. حاول مرة أخرى.',
  },
  it: {
    title: 'Sblocco con impronta e volto',
    description: 'Usa una biometria forte per sbloccare questo portafoglio sul dispositivo.',
    reason: 'Sblocca il tuo portafoglio',
    covered: 'Portafoglio bloccato',
    enabled: 'Sblocco con impronta e volto attivato',
    disabled: 'Sblocco con impronta e volto disattivato',
    unavailable: 'Lo sblocco biometrico non è disponibile. Usa il PIN.',
    failed: 'Impossibile modificare lo sblocco biometrico. Riprova.',
  },
  hi: {
    title: 'फ़िंगरप्रिंट और चेहरे से अनलॉक',
    description: 'इस डिवाइस वॉलेट को अनलॉक करने के लिए मज़बूत बायोमेट्रिक का उपयोग करें।',
    reason: 'अपना वॉलेट अनलॉक करें',
    covered: 'वॉलेट लॉक है',
    enabled: 'फ़िंगरप्रिंट और चेहरे से अनलॉक चालू है',
    disabled: 'फ़िंगरप्रिंट और चेहरे से अनलॉक बंद है',
    unavailable: 'बायोमेट्रिक अनलॉक उपलब्ध नहीं है। अपना PIN इस्तेमाल करें।',
    failed: 'बायोमेट्रिक अनलॉक बदला नहीं जा सका। फिर से कोशिश करें।',
  },
  ja: {
    title: '指紋・顔認証でロック解除',
    description: '強力な生体認証でこのデバイスのウォレットをロック解除します。',
    reason: 'ウォレットをロック解除',
    covered: 'ウォレットはロックされています',
    enabled: '指紋・顔認証でのロック解除を有効にしました',
    disabled: '指紋・顔認証でのロック解除を無効にしました',
    unavailable: '生体認証を利用できません。PINを使用してください。',
    failed: '生体認証の設定を変更できませんでした。もう一度お試しください。',
  },
  ko: {
    title: '지문 및 얼굴로 잠금 해제',
    description: '강력한 생체 인증으로 이 기기의 지갑을 잠금 해제합니다.',
    reason: '지갑 잠금 해제',
    covered: '지갑이 잠겼습니다',
    enabled: '지문 및 얼굴 잠금 해제가 켜졌습니다',
    disabled: '지문 및 얼굴 잠금 해제가 꺼졌습니다',
    unavailable: '생체 인증을 사용할 수 없습니다. PIN을 사용하세요.',
    failed: '생체 인증 설정을 변경할 수 없습니다. 다시 시도하세요.',
  },
};

export function getNativeMessages(locale: Locale): NativeMessages {
  return NATIVE_MESSAGES[locale];
}

export function useNativeMessages(): NativeMessages {
  let locale: Locale = 'en';
  try {
    locale = useLocale().locale;
  } catch {
    /* English outside the locale provider. */
  }
  return getNativeMessages(locale);
}
