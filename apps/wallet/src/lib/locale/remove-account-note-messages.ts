import type { Locale } from './index';

interface RemoveAccountNoteMessages {
  readonly title: string;
  readonly remove: string;
  readonly reAdd: string;
  readonly phraseLoss: string;
  readonly keyLoss: string;
}

export const REMOVE_ACCOUNT_NOTE_MESSAGES = {
  en: {
    title: 'Remove account?',
    remove: 'Remove',
    reAdd: 'This account can be re-added from your recovery phrase',
    phraseLoss:
      'This removes the recovery phrase from this device. Without your written phrase these funds are lost.',
    keyLoss:
      'This removes the private key from this device. Without a copy of the key these funds are lost.',
  },
  es: {
    title: '¿Eliminar cuenta?',
    remove: 'Eliminar',
    reAdd: 'Puedes volver a añadir esta cuenta con tu frase de recuperación',
    phraseLoss:
      'Esto elimina la frase de recuperación de este dispositivo. Sin una copia escrita de la frase, perderás estos fondos.',
    keyLoss:
      'Esto elimina la clave privada de este dispositivo. Sin una copia de la clave, perderás estos fondos.',
  },
  fr: {
    title: 'Supprimer le compte ?',
    remove: 'Supprimer',
    reAdd: 'Ce compte peut être ajouté à nouveau à partir de votre phrase de récupération',
    phraseLoss:
      'Cette action supprime la phrase de récupération de cet appareil. Sans une copie écrite de votre phrase, ces fonds seront perdus.',
    keyLoss:
      'Cette action supprime la clé privée de cet appareil. Sans une copie de la clé, ces fonds seront perdus.',
  },
  de: {
    title: 'Konto entfernen?',
    remove: 'Entfernen',
    reAdd: 'Dieses Konto kann mit deiner Wiederherstellungsphrase wieder hinzugefügt werden',
    phraseLoss:
      'Dadurch wird die Wiederherstellungsphrase von diesem Gerät entfernt. Ohne deine aufgeschriebene Phrase gehen diese Guthaben verloren.',
    keyLoss:
      'Dadurch wird der private Schlüssel von diesem Gerät entfernt. Ohne eine Kopie des Schlüssels gehen diese Guthaben verloren.',
  },
  pt: {
    title: 'Remover conta?',
    remove: 'Remover',
    reAdd: 'Esta conta pode ser adicionada novamente usando sua frase de recuperação',
    phraseLoss:
      'Isso remove a frase de recuperação deste dispositivo. Sem uma cópia escrita da frase, esses fundos serão perdidos.',
    keyLoss:
      'Isso remove a chave privada deste dispositivo. Sem uma cópia da chave, esses fundos serão perdidos.',
  },
  ar: {
    title: 'إزالة الحساب؟',
    remove: 'إزالة',
    reAdd: 'يمكن إضافة هذا الحساب مجددًا باستخدام عبارة الاسترداد الخاصة بك',
    phraseLoss:
      'سيؤدي هذا إلى إزالة عبارة الاسترداد من هذا الجهاز. بدون نسخة مكتوبة من العبارة، ستفقد هذه الأموال.',
    keyLoss:
      'سيؤدي هذا إلى إزالة المفتاح الخاص من هذا الجهاز. بدون نسخة من المفتاح، ستفقد هذه الأموال.',
  },
  it: {
    title: 'Rimuovere il conto?',
    remove: 'Rimuovi',
    reAdd: 'Questo conto può essere aggiunto di nuovo usando la tua frase di recupero',
    phraseLoss:
      'Questa azione rimuove la frase di recupero da questo dispositivo. Senza una copia scritta della frase, questi fondi andranno persi.',
    keyLoss:
      'Questa azione rimuove la chiave privata da questo dispositivo. Senza una copia della chiave, questi fondi andranno persi.',
  },
  hi: {
    title: 'खाता हटाएँ?',
    remove: 'हटाएँ',
    reAdd: 'इस खाते को आपके रिकवरी वाक्यांश से फिर से जोड़ा जा सकता है',
    phraseLoss:
      'इससे इस डिवाइस से रिकवरी वाक्यांश हट जाएगा। वाक्यांश की लिखित प्रति के बिना ये धनराशियाँ खो जाएँगी।',
    keyLoss:
      'इससे इस डिवाइस से निजी कुंजी हट जाएगी। कुंजी की प्रति के बिना ये धनराशियाँ खो जाएँगी।',
  },
  ja: {
    title: 'アカウントを削除しますか？',
    remove: '削除',
    reAdd: 'このアカウントはリカバリーフレーズから再追加できます',
    phraseLoss:
      'このデバイスからリカバリーフレーズが削除されます。書き留めたフレーズがない場合、これらの資金は失われます。',
    keyLoss:
      'このデバイスから秘密鍵が削除されます。鍵のコピーがない場合、これらの資金は失われます。',
  },
  ko: {
    title: '계정을 삭제할까요?',
    remove: '삭제',
    reAdd: '이 계정은 복구 구문으로 다시 추가할 수 있습니다',
    phraseLoss:
      '이 기기에서 복구 구문이 삭제됩니다. 적어 둔 복구 구문이 없으면 이 자금을 잃게 됩니다.',
    keyLoss: '이 기기에서 개인 키가 삭제됩니다. 키 사본이 없으면 이 자금을 잃게 됩니다.',
  },
} as const satisfies Readonly<Record<Locale, RemoveAccountNoteMessages>>;
