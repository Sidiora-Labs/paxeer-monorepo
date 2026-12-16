import type { Locale } from './index';
import type { NotificationCategory } from '@/pwa/notification-preferences';

export type NotificationCategoryMessages = {
  heading: string;
} & Record<NotificationCategory, { title: string; sub: string }>;

export const NOTIFICATION_CATEGORY_MESSAGES: Record<Locale, NotificationCategoryMessages> = {
  en: {
    heading: 'Notification categories',
    tx_received: { title: 'Transaction received', sub: 'When PAX or tokens arrive' },
    tx_sent: {
      title: 'Transaction sent',
      sub: 'When a transfer leaves this wallet, from any device',
    },
    price_alert: { title: 'Price alerts', sub: 'When a token crosses a price you set below' },
    security: {
      title: 'Security alerts',
      sub: 'No security alerts are sent yet; your choice is kept for when they are',
    },
    news: { title: 'Network updates', sub: 'Paxeer announcements and check-in reminders' },
  },
  es: {
    heading: 'Categorías de notificaciones',
    tx_received: { title: 'Transacción recibida', sub: 'Cuando llegan PAX o tokens' },
    tx_sent: {
      title: 'Transacción enviada',
      sub: 'Cuando sale una transferencia de esta cartera, desde cualquier dispositivo',
    },
    price_alert: {
      title: 'Alertas de precio',
      sub: 'Cuando un token cruza un precio que estableces abajo',
    },
    security: {
      title: 'Alertas de seguridad',
      sub: 'Aún no se envían alertas de seguridad; tu elección se guarda para cuando las haya',
    },
    news: { title: 'Novedades de la red', sub: 'Anuncios de Paxeer y recordatorios para volver' },
  },
  fr: {
    heading: 'Catégories de notifications',
    tx_received: { title: 'Transaction reçue', sub: 'Lorsque des PAX ou des jetons arrivent' },
    tx_sent: {
      title: 'Transaction envoyée',
      sub: 'Lorsqu’un transfert quitte ce portefeuille, depuis n’importe quel appareil',
    },
    price_alert: {
      title: 'Alertes de prix',
      sub: 'Lorsqu’un jeton franchit un prix défini ci-dessous',
    },
    security: {
      title: 'Alertes de sécurité',
      sub: 'Aucune alerte de sécurité n’est encore envoyée ; votre choix est conservé pour leur arrivée',
    },
    news: { title: 'Actualités du réseau', sub: 'Annonces Paxeer et rappels pour revenir' },
  },
  de: {
    heading: 'Mitteilungskategorien',
    tx_received: { title: 'Transaktion empfangen', sub: 'Wenn PAX oder Token eingehen' },
    tx_sent: {
      title: 'Transaktion gesendet',
      sub: 'Wenn eine Überweisung diese Wallet verlässt, von einem beliebigen Gerät',
    },
    price_alert: {
      title: 'Preisalarme',
      sub: 'Wenn ein Token einen unten festgelegten Preis überschreitet oder unterschreitet',
    },
    security: {
      title: 'Sicherheitswarnungen',
      sub: 'Es werden noch keine Sicherheitswarnungen gesendet; deine Auswahl bleibt für später gespeichert',
    },
    news: {
      title: 'Netzwerkneuigkeiten',
      sub: 'Paxeer-Ankündigungen und Erinnerungen zum Vorbeischauen',
    },
  },
  pt: {
    heading: 'Categorias de notificações',
    tx_received: { title: 'Transação recebida', sub: 'Quando chegam PAX ou tokens' },
    tx_sent: {
      title: 'Transação enviada',
      sub: 'Quando uma transferência sai desta carteira, de qualquer dispositivo',
    },
    price_alert: {
      title: 'Alertas de preço',
      sub: 'Quando um token cruza um preço definido abaixo',
    },
    security: {
      title: 'Alertas de segurança',
      sub: 'Ainda não são enviados alertas de segurança; sua escolha fica salva para quando forem',
    },
    news: { title: 'Novidades da rede', sub: 'Anúncios da Paxeer e lembretes para voltar' },
  },
  ar: {
    heading: 'فئات الإشعارات',
    tx_received: { title: 'معاملة مستلمة', sub: 'عند وصول PAX أو رموز' },
    tx_sent: { title: 'معاملة مرسلة', sub: 'عندما تغادر حوالة هذه المحفظة من أي جهاز' },
    price_alert: {
      title: 'تنبيهات الأسعار',
      sub: 'عندما يتجاوز رمز سعرًا تحدده أدناه صعودًا أو هبوطًا',
    },
    security: {
      title: 'تنبيهات الأمان',
      sub: 'لا تُرسل تنبيهات أمان بعد؛ يُحفظ اختيارك لحين توفرها',
    },
    news: { title: 'مستجدات الشبكة', sub: 'إعلانات Paxeer وتذكيرات بالعودة' },
  },
  it: {
    heading: 'Categorie di notifiche',
    tx_received: { title: 'Transazione ricevuta', sub: 'Quando arrivano PAX o token' },
    tx_sent: {
      title: 'Transazione inviata',
      sub: 'Quando un trasferimento lascia questo portafoglio, da qualsiasi dispositivo',
    },
    price_alert: {
      title: 'Avvisi di prezzo',
      sub: 'Quando un token attraversa un prezzo impostato qui sotto',
    },
    security: {
      title: 'Avvisi di sicurezza',
      sub: 'Non vengono ancora inviati avvisi di sicurezza; la tua scelta viene conservata per quando saranno disponibili',
    },
    news: { title: 'Novità della rete', sub: 'Annunci Paxeer e promemoria per tornare' },
  },
  hi: {
    heading: 'सूचना श्रेणियाँ',
    tx_received: { title: 'लेनदेन प्राप्त हुआ', sub: 'जब PAX या टोकन आते हैं' },
    tx_sent: {
      title: 'लेनदेन भेजा गया',
      sub: 'जब किसी भी डिवाइस से इस वॉलेट से ट्रांसफ़र भेजा जाता है',
    },
    price_alert: { title: 'कीमत अलर्ट', sub: 'जब कोई टोकन नीचे तय की गई कीमत को पार करता है' },
    security: {
      title: 'सुरक्षा अलर्ट',
      sub: 'अभी सुरक्षा अलर्ट नहीं भेजे जाते; उपलब्ध होने पर आपकी पसंद लागू होगी',
    },
    news: { title: 'नेटवर्क अपडेट', sub: 'Paxeer की घोषणाएँ और वापस आने के रिमाइंडर' },
  },
  ja: {
    heading: '通知の種類',
    tx_received: { title: '取引の受信', sub: 'PAXまたはトークンを受け取ったとき' },
    tx_sent: { title: '取引の送信', sub: 'どの端末からでも、このウォレットから送金されたとき' },
    price_alert: {
      title: '価格アラート',
      sub: 'トークンが以下で設定した価格を上回るか下回ったとき',
    },
    security: {
      title: 'セキュリティアラート',
      sub: 'セキュリティアラートはまだ送信されません。提供開始に備えて設定を保存します',
    },
    news: { title: 'ネットワークの最新情報', sub: 'Paxeerからのお知らせと利用再開のリマインダー' },
  },
  ko: {
    heading: '알림 카테고리',
    tx_received: { title: '거래 수신', sub: 'PAX 또는 토큰을 받았을 때' },
    tx_sent: { title: '거래 전송', sub: '어떤 기기에서든 이 지갑에서 전송이 이루어졌을 때' },
    price_alert: {
      title: '가격 알림',
      sub: '토큰 가격이 아래에서 설정한 가격을 넘거나 내려갔을 때',
    },
    security: {
      title: '보안 알림',
      sub: '아직 보안 알림은 전송되지 않습니다. 알림이 제공될 때를 위해 선택을 저장합니다',
    },
    news: { title: '네트워크 소식', sub: 'Paxeer 공지 및 재방문 알림' },
  },
};
