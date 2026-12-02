import type { Locale } from '@/lib/locale';

interface ContactsWording {
  duplicate: string;
  edit: string;
  checksum: string;
  ownAccount: string;
  send: string;
}

export const contactsWording: Record<Locale, ContactsWording> = {
  en: {
    duplicate: '{name} already uses this address',
    edit: 'Edit {name}',
    checksum: 'This address has a typing error (checksum). Check it and try again',
    ownAccount: 'This is one of your accounts',
    send: 'Send to {name}',
  },
  es: {
    duplicate: '{name} ya usa esta dirección',
    edit: 'Editar {name}',
    checksum:
      'Esta dirección tiene un error de escritura (suma de comprobación). Revísala e inténtalo de nuevo',
    ownAccount: 'Esta es una de tus cuentas',
    send: 'Enviar a {name}',
  },
  fr: {
    duplicate: '{name} utilise déjà cette adresse',
    edit: 'Modifier {name}',
    checksum:
      'Cette adresse contient une faute de frappe (somme de contrôle). Vérifiez-la et réessayez',
    ownAccount: 'Il s’agit de l’un de vos comptes',
    send: 'Envoyer à {name}',
  },
  de: {
    duplicate: '{name} verwendet diese Adresse bereits',
    edit: '{name} bearbeiten',
    checksum:
      'Diese Adresse enthält einen Tippfehler (Prüfsumme). Prüfe sie und versuche es erneut',
    ownAccount: 'Dies ist eines deiner Konten',
    send: 'An {name} senden',
  },
  pt: {
    duplicate: '{name} já usa este endereço',
    edit: 'Editar {name}',
    checksum:
      'Este endereço tem um erro de digitação (soma de verificação). Confira e tente novamente',
    ownAccount: 'Esta é uma das suas contas',
    send: 'Enviar para {name}',
  },
  ar: {
    duplicate: '{name} يستخدم هذا العنوان بالفعل',
    edit: 'تعديل {name}',
    checksum: 'يوجد خطأ كتابي في هذا العنوان (المجموع الاختباري). تحقّق منه وحاول مرة أخرى',
    ownAccount: 'هذا أحد حساباتك',
    send: 'إرسال إلى {name}',
  },
  it: {
    duplicate: '{name} usa già questo indirizzo',
    edit: 'Modifica {name}',
    checksum: 'Questo indirizzo contiene un errore di battitura (checksum). Controllalo e riprova',
    ownAccount: 'Questo è uno dei tuoi account',
    send: 'Invia a {name}',
  },
  hi: {
    duplicate: '{name} पहले से इस पते का उपयोग करता है',
    edit: '{name} में बदलाव करें',
    checksum: 'इस पते में टाइपिंग की गलती है (चेकसम)। जाँचें और फिर कोशिश करें',
    ownAccount: 'यह आपके खातों में से एक है',
    send: '{name} को भेजें',
  },
  ja: {
    duplicate: '{name} がすでにこのアドレスを使用しています',
    edit: '{name} を編集',
    checksum: 'このアドレスには入力ミスがあります（チェックサム）。確認してもう一度お試しください',
    ownAccount: 'これはあなたのアカウントの一つです',
    send: '{name} に送信',
  },
  ko: {
    duplicate: '{name} 님이 이미 이 주소를 사용하고 있습니다',
    edit: '{name} 수정',
    checksum: '이 주소에 입력 오류가 있습니다(체크섬). 확인 후 다시 시도하세요',
    ownAccount: '내 계정 중 하나입니다',
    send: '{name} 님에게 보내기',
  },
};

export function contactText(template: string, name: string): string {
  return template.replace('{name}', name);
}
