import type { Locale } from '@/lib/locale';
import { SURFACE_ROUTES, type SurfaceId } from '@/surfaces/routes';

export interface DiscoverMessages {
  readonly recent: string;
  readonly trending: string;
  readonly clear: string;
  readonly available: string;
  readonly taken: string;
  readonly checking: string;
  readonly nameUnavailable: string;
  readonly rankings: string;
  readonly rankingsHint: string;
  readonly explorerHint: string;
  readonly webData: string;
  readonly apps: string;
  readonly tokens: string;
  readonly names: string;
  readonly showMore: string;
  readonly showLess: string;
  readonly open: string;
  readonly featured: string;
}

export const DISCOVER_MESSAGES: Readonly<Record<Locale, DiscoverMessages>> = {
  en: {
    recent: 'Recent',
    trending: 'Trending tokens',
    clear: 'Clear',
    available: 'Available · {price} PAX',
    taken: '{name}.pax is taken',
    checking: 'Checking…',
    nameUnavailable: 'Name service unavailable',
    rankings: 'Token rankings',
    rankingsHint: 'Ranked tokens with price, 24h change and volume',
    explorerHint: 'Blocks, transactions and tokens · Opens in a new tab',
    webData: 'Search the web and pay per request',
    apps: 'Apps',
    tokens: 'Tokens',
    names: 'Names',
    showMore: 'Show more',
    showLess: 'Show less',
    open: 'Open',
    featured: 'Featured apps',
  },
  es: {
    recent: 'Recientes',
    trending: 'Tokens en tendencia',
    clear: 'Borrar',
    available: 'Disponible · {price} PAX',
    taken: '{name}.pax ya está registrado',
    checking: 'Comprobando…',
    nameUnavailable: 'Servicio de nombres no disponible',
    rankings: 'Clasificación de tokens',
    rankingsHint: 'Tokens por precio, cambio en 24 h y volumen',
    explorerHint: 'Bloques, transacciones y tokens · Se abre en una pestaña nueva',
    webData: 'Busca en la web y paga por solicitud',
    apps: 'Aplicaciones',
    tokens: 'Tokens',
    names: 'Nombres',
    showMore: 'Mostrar más',
    showLess: 'Mostrar menos',
    open: 'Abrir',
    featured: 'Aplicaciones destacadas',
  },
  fr: {
    recent: 'Récents',
    trending: 'Jetons en tendance',
    clear: 'Effacer',
    available: 'Disponible · {price} PAX',
    taken: '{name}.pax est déjà pris',
    checking: 'Vérification…',
    nameUnavailable: 'Service de noms indisponible',
    rankings: 'Classement des jetons',
    rankingsHint: 'Jetons classés par prix, variation sur 24 h et volume',
    explorerHint: 'Blocs, transactions et jetons · Ouvre un nouvel onglet',
    webData: 'Recherchez sur le web et payez par requête',
    apps: 'Applications',
    tokens: 'Jetons',
    names: 'Noms',
    showMore: 'Afficher plus',
    showLess: 'Afficher moins',
    open: 'Ouvrir',
    featured: 'Applications à la une',
  },
  de: {
    recent: 'Zuletzt gesucht',
    trending: 'Beliebte Token',
    clear: 'Löschen',
    available: 'Verfügbar · {price} PAX',
    taken: '{name}.pax ist vergeben',
    checking: 'Wird geprüft…',
    nameUnavailable: 'Namensdienst nicht verfügbar',
    rankings: 'Token-Rangliste',
    rankingsHint: 'Token nach Preis, 24-Stunden-Änderung und Volumen',
    explorerHint: 'Blöcke, Transaktionen und Token · Öffnet einen neuen Tab',
    webData: 'Im Web suchen und pro Anfrage bezahlen',
    apps: 'Apps',
    tokens: 'Token',
    names: 'Namen',
    showMore: 'Mehr anzeigen',
    showLess: 'Weniger anzeigen',
    open: 'Öffnen',
    featured: 'Empfohlene Apps',
  },
  pt: {
    recent: 'Recentes',
    trending: 'Tokens em destaque',
    clear: 'Limpar',
    available: 'Disponível · {price} PAX',
    taken: '{name}.pax já está registado',
    checking: 'A verificar…',
    nameUnavailable: 'Serviço de nomes indisponível',
    rankings: 'Classificação de tokens',
    rankingsHint: 'Tokens por preço, variação em 24 h e volume',
    explorerHint: 'Blocos, transações e tokens · Abre num novo separador',
    webData: 'Pesquise na web e pague por pedido',
    apps: 'Aplicações',
    tokens: 'Tokens',
    names: 'Nomes',
    showMore: 'Mostrar mais',
    showLess: 'Mostrar menos',
    open: 'Abrir',
    featured: 'Aplicações em destaque',
  },
  ar: {
    recent: 'الأخيرة',
    trending: 'الرموز الرائجة',
    clear: 'مسح',
    available: 'متاح · {price} PAX',
    taken: 'الاسم {name}.pax محجوز',
    checking: 'جارٍ التحقق…',
    nameUnavailable: 'خدمة الأسماء غير متاحة',
    rankings: 'ترتيب الرموز',
    rankingsHint: 'الرموز حسب السعر والتغير خلال 24 ساعة والحجم',
    explorerHint: 'الكتل والمعاملات والرموز · يفتح في علامة تبويب جديدة',
    webData: 'ابحث في الويب وادفع لكل طلب',
    apps: 'التطبيقات',
    tokens: 'الرموز',
    names: 'الأسماء',
    showMore: 'عرض المزيد',
    showLess: 'عرض أقل',
    open: 'فتح',
    featured: 'تطبيقات مميزة',
  },
  it: {
    recent: 'Recenti',
    trending: 'Token di tendenza',
    clear: 'Cancella',
    available: 'Disponibile · {price} PAX',
    taken: '{name}.pax è già registrato',
    checking: 'Verifica…',
    nameUnavailable: 'Servizio nomi non disponibile',
    rankings: 'Classifica dei token',
    rankingsHint: 'Token per prezzo, variazione in 24 ore e volume',
    explorerHint: 'Blocchi, transazioni e token · Si apre in una nuova scheda',
    webData: 'Cerca sul web e paga per richiesta',
    apps: 'App',
    tokens: 'Token',
    names: 'Nomi',
    showMore: 'Mostra di più',
    showLess: 'Mostra di meno',
    open: 'Apri',
    featured: 'App in evidenza',
  },
  hi: {
    recent: 'हाल की खोजें',
    trending: 'लोकप्रिय टोकन',
    clear: 'मिटाएँ',
    available: 'उपलब्ध · {price} PAX',
    taken: '{name}.pax पहले से पंजीकृत है',
    checking: 'जाँच जारी…',
    nameUnavailable: 'नाम सेवा उपलब्ध नहीं है',
    rankings: 'टोकन रैंकिंग',
    rankingsHint: 'कीमत, 24 घंटे के बदलाव और मात्रा के अनुसार टोकन',
    explorerHint: 'ब्लॉक, लेनदेन और टोकन · नए टैब में खुलता है',
    webData: 'वेब पर खोजें और हर अनुरोध के लिए भुगतान करें',
    apps: 'ऐप',
    tokens: 'टोकन',
    names: 'नाम',
    showMore: 'और दिखाएँ',
    showLess: 'कम दिखाएँ',
    open: 'खोलें',
    featured: 'चुनिंदा ऐप',
  },
  ja: {
    recent: '最近の検索',
    trending: '注目のトークン',
    clear: 'クリア',
    available: '利用可能 · {price} PAX',
    taken: '{name}.pax は登録済みです',
    checking: '確認中…',
    nameUnavailable: '名前サービスを利用できません',
    rankings: 'トークンランキング',
    rankingsHint: '価格、24時間の変動率、取引量によるトークンの順位',
    explorerHint: 'ブロック、取引、トークン · 新しいタブで開きます',
    webData: 'ウェブを検索し、リクエストごとに支払う',
    apps: 'アプリ',
    tokens: 'トークン',
    names: '名前',
    showMore: 'もっと表示',
    showLess: '表示を減らす',
    open: '開く',
    featured: 'おすすめのアプリ',
  },
  ko: {
    recent: '최근 검색',
    trending: '인기 토큰',
    clear: '지우기',
    available: '사용 가능 · {price} PAX',
    taken: '{name}.pax은 이미 등록되어 있습니다',
    checking: '확인 중…',
    nameUnavailable: '이름 서비스를 사용할 수 없습니다',
    rankings: '토큰 순위',
    rankingsHint: '가격, 24시간 변동 및 거래량에 따른 토큰 순위',
    explorerHint: '블록, 거래 및 토큰 · 새 탭에서 열립니다',
    webData: '웹을 검색하고 요청당 결제하세요',
    apps: '앱',
    tokens: '토큰',
    names: '이름',
    showMore: '더 보기',
    showLess: '간략히 보기',
    open: '열기',
    featured: '추천 앱',
  },
};

export type DiscoverAppTarget =
  | { kind: 'external'; url: string }
  | { kind: 'explorer' }
  | { kind: 'names' }
  | { kind: 'surface'; href: string };

export interface DiscoverApp {
  id: string;
  title: string;
  sub: string;
  /** Artwork under the wallet's public path, or a surface glyph drawn by the view. */
  art?: string;
  surface?: SurfaceId;
  target: DiscoverAppTarget;
  /** Opens outside the wallet in a new tab. */
  leaves: boolean;
  /** Two-line description on a featured card. */
  about?: string;
}

export function appLeavesWallet(app: DiscoverApp, browser: boolean): boolean {
  return !browser && (app.target.kind === 'external' || app.target.kind === 'explorer');
}

export const DISCOVER_APPS: readonly DiscoverApp[] = [
  {
    id: 'explorer',
    title: 'PaxScan',
    sub: 'Explorer for the Paxeer network',
    art: '/wallet/paxscan.svg',
    target: { kind: 'explorer' },
    leaves: true,
  },
  {
    id: 'names',
    title: 'PNS',
    sub: '.pax names on Paxeer Network',
    art: '/wallet/pns.svg',
    target: { kind: 'names' },
    leaves: false,
  },
  {
    id: 'sidiora',
    title: 'Sidiora DEX',
    sub: 'app.hyperpax.xyz',
    art: '/wallet/sidiora_swap_icon.svg',
    target: { kind: 'external', url: 'https://app.hyperpax.xyz' },
    leaves: true,
  },
  ...SURFACE_ROUTES.map((route) => ({
    id: `surface-${route.id}`,
    title: route.label,
    sub: route.id === 'web-data' ? DISCOVER_MESSAGES.en.webData : route.description,
    surface: route.id,
    target: { kind: 'surface', href: route.href } as DiscoverAppTarget,
    leaves: false,
  })),
];

function surfaceApp(id: SurfaceId): DiscoverApp {
  const app = DISCOVER_APPS.find((entry) => entry.surface === id);
  if (!app) throw new Error(`Discover app ${id} is missing`);
  return app;
}

/** Featured carousel cards, in order; the names card never shows the apps row's short title. */
export const FEATURED_APPS: readonly DiscoverApp[] = [
  {
    ...surfaceApp('launchpad'),
    about: 'Create a token with its own pool and trade it from the first block.',
  },
  { ...surfaceApp('exchange'), about: 'Trade Paxeer markets with limit orders and margin.' },
  { ...surfaceApp('bridge'), about: 'Move your assets from Paxeer to other networks.' },
  { ...DISCOVER_APPS[0], about: 'Look up blocks, transactions, tokens and addresses.' },
  {
    ...DISCOVER_APPS[1],
    title: 'Paxeer Name Service',
    about: 'Register a .pax name and use it in place of your address.',
  },
];

export const BANNER_SLIDES = [
  { src: '/wallet/1c56896f-202b-4da0-a145-5e469abf0f85.png', alt: 'Paxeer Banner 1' },
  { src: '/wallet/6751fc7c-8b71-48f5-b454-c34299955eb3.png', alt: 'Paxeer Banner 2' },
] as const;

/** Apps matching a query (case-insensitive substring of title or sub). */
export function matchApps(query: string): DiscoverApp[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return DISCOVER_APPS.filter(
    (app) => app.title.toLowerCase().includes(needle) || app.sub.toLowerCase().includes(needle)
  );
}
