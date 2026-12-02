import type { Locale } from '@/lib/locale';

interface ContactsWording {
  duplicate: string;
  edit: string;
  checksum: string;
  ownAccount: string;
  send: string;
  noChanges: string;
  added: string;
  updated: string;
  deleted: string;
  deleteTitle: string;
  deleteMessage: string;
}

export const contactsWording: Record<Locale, ContactsWording> = {
  en: {
    noChanges: 'No changes',
    added: '{name} added',
    updated: '{name} updated',
    deleted: '{name} deleted',
    deleteTitle: 'Delete {name}?',
    deleteMessage:
      '{address}. The contact leaves your address book. Nothing is sent and no funds move.',
    duplicate: '{name} already uses this address',
    edit: 'Edit {name}',
    checksum: 'This address has a typing error (checksum). Check it and try again',
    ownAccount: 'This is one of your accounts',
    send: 'Send to {name}',
  },
  es: {
    noChanges: 'Sin cambios',
    added: 'Se añadió a {name}',
    updated: 'Se actualizó a {name}',
    deleted: 'Se eliminó a {name}',
    deleteTitle: '¿Eliminar a {name}?',
    deleteMessage:
      '{address}. El contacto se elimina de tu libreta de direcciones. No se envía nada ni se mueven fondos.',
    duplicate: '{name} ya usa esta dirección',
    edit: 'Editar {name}',
    checksum:
      'Esta dirección tiene un error de escritura (suma de comprobación). Revísala e inténtalo de nuevo',
    ownAccount: 'Esta es una de tus cuentas',
    send: 'Enviar a {name}',
  },
  fr: {
    noChanges: 'Aucune modification',
    added: '{name} ajouté',
    updated: '{name} mis à jour',
    deleted: '{name} supprimé',
    deleteTitle: 'Supprimer {name} ?',
    deleteMessage:
      '{address}. Le contact quitte votre carnet d’adresses. Rien n’est envoyé et aucun fonds n’est déplacé.',
    duplicate: '{name} utilise déjà cette adresse',
    edit: 'Modifier {name}',
    checksum:
      'Cette adresse contient une faute de frappe (somme de contrôle). Vérifiez-la et réessayez',
    ownAccount: 'Il s’agit de l’un de vos comptes',
    send: 'Envoyer à {name}',
  },
  de: {
    noChanges: 'Keine Änderungen',
    added: '{name} hinzugefügt',
    updated: '{name} aktualisiert',
    deleted: '{name} gelöscht',
    deleteTitle: '{name} löschen?',
    deleteMessage:
      '{address}. Der Kontakt wird aus deinem Adressbuch entfernt. Es wird nichts gesendet und kein Guthaben bewegt.',
    duplicate: '{name} verwendet diese Adresse bereits',
    edit: '{name} bearbeiten',
    checksum:
      'Diese Adresse enthält einen Tippfehler (Prüfsumme). Prüfe sie und versuche es erneut',
    ownAccount: 'Dies ist eines deiner Konten',
    send: 'An {name} senden',
  },
  pt: {
    noChanges: 'Sem alterações',
    added: '{name} adicionado',
    updated: '{name} atualizado',
    deleted: '{name} excluído',
    deleteTitle: 'Excluir {name}?',
    deleteMessage:
      '{address}. O contato sai da sua agenda. Nada é enviado e nenhum saldo é movimentado.',
    duplicate: '{name} já usa este endereço',
    edit: 'Editar {name}',
    checksum:
      'Este endereço tem um erro de digitação (soma de verificação). Confira e tente novamente',
    ownAccount: 'Esta é uma das suas contas',
    send: 'Enviar para {name}',
  },
  ar: {
    noChanges: 'لا تغييرات',
    added: 'تمت إضافة {name}',
    updated: 'تم تحديث {name}',
    deleted: 'تم حذف {name}',
    deleteTitle: 'حذف {name}؟',
    deleteMessage:
      '{address}. تتم إزالة جهة الاتصال من دفتر عناوينك. لا يتم إرسال أي شيء ولا تتحرك أي أموال.',
    duplicate: '{name} يستخدم هذا العنوان بالفعل',
    edit: 'تعديل {name}',
    checksum: 'يوجد خطأ كتابي في هذا العنوان (المجموع الاختباري). تحقّق منه وحاول مرة أخرى',
    ownAccount: 'هذا أحد حساباتك',
    send: 'إرسال إلى {name}',
  },
  it: {
    noChanges: 'Nessuna modifica',
    added: '{name} aggiunto',
    updated: '{name} aggiornato',
    deleted: '{name} eliminato',
    deleteTitle: 'Eliminare {name}?',
    deleteMessage:
      '{address}. Il contatto viene rimosso dalla tua rubrica. Non viene inviato nulla e nessun fondo viene spostato.',
    duplicate: '{name} usa già questo indirizzo',
    edit: 'Modifica {name}',
    checksum: 'Questo indirizzo contiene un errore di battitura (checksum). Controllalo e riprova',
    ownAccount: 'Questo è uno dei tuoi account',
    send: 'Invia a {name}',
  },
  hi: {
    noChanges: 'कोई बदलाव नहीं',
    added: '{name} जोड़ा गया',
    updated: '{name} अपडेट किया गया',
    deleted: '{name} हटाया गया',
    deleteTitle: '{name} को हटाएँ?',
    deleteMessage:
      '{address}. संपर्क आपकी पता पुस्तिका से हट जाता है। कुछ भी नहीं भेजा जाता और कोई धन नहीं जाता।',
    duplicate: '{name} पहले से इस पते का उपयोग करता है',
    edit: '{name} में बदलाव करें',
    checksum: 'इस पते में टाइपिंग की गलती है (चेकसम)। जाँचें और फिर कोशिश करें',
    ownAccount: 'यह आपके खातों में से एक है',
    send: '{name} को भेजें',
  },
  ja: {
    noChanges: '変更なし',
    added: '{name} を追加しました',
    updated: '{name} を更新しました',
    deleted: '{name} を削除しました',
    deleteTitle: '{name} を削除しますか？',
    deleteMessage: '{address}。連絡先がアドレス帳から削除されます。送信や資金の移動はありません。',
    duplicate: '{name} がすでにこのアドレスを使用しています',
    edit: '{name} を編集',
    checksum: 'このアドレスには入力ミスがあります（チェックサム）。確認してもう一度お試しください',
    ownAccount: 'これはあなたのアカウントの一つです',
    send: '{name} に送信',
  },
  ko: {
    noChanges: '변경 사항 없음',
    added: '{name} 추가됨',
    updated: '{name} 수정됨',
    deleted: '{name} 삭제됨',
    deleteTitle: '{name} 님을 삭제할까요?',
    deleteMessage:
      '{address}. 연락처가 주소록에서 삭제됩니다. 아무것도 전송되지 않으며 자금도 이동하지 않습니다.',
    duplicate: '{name} 님이 이미 이 주소를 사용하고 있습니다',
    edit: '{name} 수정',
    checksum: '이 주소에 입력 오류가 있습니다(체크섬). 확인 후 다시 시도하세요',
    ownAccount: '내 계정 중 하나입니다',
    send: '{name} 님에게 보내기',
  },
};

export function contactText(template: string, name: string): string {
  return template.replaceAll('{name}', () => name.trim());
}
