'use client';

/** Page `to`: the recipient field (paste, scan, clear) over the own accounts, recent recipients and contacts. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ethers } from 'ethers';
import type { Locale } from '@/lib/locale';
import { fetchDomainDetail, pnsConfigured } from '@/lib/pns';
import { toast } from '@/components/ui/use-toast';
import { ScanLine, X } from 'lucide-react';
import {
  Avatar,
  Button,
  IconButton,
  ListGroup,
  ListRow,
  Notice,
  PastePill,
  Spinner,
  TextField,
} from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { getAvatarPath } from '@/lib/avatar';
import { loadRecentRecipients } from '@/lib/recentRecipients';
import { validateEvmAddress } from '@/lib/txValidation';
import { useContacts } from '@/hooks/useContacts';
import { useLocale } from '@/providers/LocaleProvider';
import { QrScanner } from '@/components/QrScanner';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useFrameInfo, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { CHAIN_MISMATCH, SCANNER_OVERLAY, useSendFlow, type SendFlow } from '../SendFlowProvider';
import { fill, recipientSections, shortAddress, type RecipientEntry } from '../sendEntry';

const WORDING = {
  en: {
    unavailable: 'Names are not available. Enter an address instead.',
    failed: 'The name could not be looked up. Try again.',
    placeholder: 'Address or name',
    sendingTo: 'Sending to {name}',
    missing: 'No address found for this name',
    self: 'This is your current account',
  },
  es: {
    unavailable: 'Los nombres no están disponibles. Introduce una dirección.',
    failed: 'No se pudo consultar el nombre. Inténtalo de nuevo.',
    placeholder: 'Dirección o nombre',
    sendingTo: 'Enviando a {name}',
    missing: 'No se encontró ninguna dirección para este nombre',
    self: 'Esta es tu cuenta actual',
  },
  ar: {
    unavailable: 'الأسماء غير متاحة. أدخل عنوانًا بدلاً من ذلك.',
    failed: 'تعذر البحث عن الاسم. حاول مرة أخرى.',
    placeholder: 'العنوان أو الاسم',
    sendingTo: 'الإرسال إلى {name}',
    missing: 'لم يتم العثور على عنوان لهذا الاسم',
    self: 'هذا هو حسابك الحالي',
  },
  fr: {
    unavailable: 'Les noms ne sont pas disponibles. Saisissez une adresse.',
    failed: 'La recherche du nom a échoué. Réessayez.',
    placeholder: 'Adresse ou nom',
    sendingTo: 'Envoi à {name}',
    missing: 'Aucune adresse trouvée pour ce nom',
    self: 'Ceci est votre compte actuel',
  },
  de: {
    unavailable: 'Namen sind nicht verfügbar. Gib eine Adresse ein.',
    failed: 'Der Name konnte nicht abgefragt werden. Versuche es erneut.',
    placeholder: 'Adresse oder Name',
    sendingTo: 'Senden an {name}',
    missing: 'Keine Adresse für diesen Namen gefunden',
    self: 'Dies ist dein aktuelles Konto',
  },
  pt: {
    unavailable: 'Os nomes não estão disponíveis. Introduza um endereço.',
    failed: 'Não foi possível consultar o nome. Tente novamente.',
    placeholder: 'Endereço ou nome',
    sendingTo: 'A enviar para {name}',
    missing: 'Nenhum endereço encontrado para este nome',
    self: 'Esta é a sua conta atual',
  },
  it: {
    unavailable: 'I nomi non sono disponibili. Inserisci un indirizzo.',
    failed: 'Impossibile cercare il nome. Riprova.',
    placeholder: 'Indirizzo o nome',
    sendingTo: 'Invio a {name}',
    missing: 'Nessun indirizzo trovato per questo nome',
    self: 'Questo è il tuo conto attuale',
  },
  hi: {
    unavailable: 'नाम उपलब्ध नहीं हैं। इसके बजाय पता दर्ज करें।',
    failed: 'नाम खोजा नहीं जा सका। फिर से कोशिश करें।',
    placeholder: 'पता या नाम',
    sendingTo: '{name} को भेज रहे हैं',
    missing: 'इस नाम के लिए कोई पता नहीं मिला',
    self: 'यह आपका मौजूदा खाता है',
  },
  ja: {
    unavailable: '名前は利用できません。代わりにアドレスを入力してください。',
    failed: '名前を検索できませんでした。もう一度お試しください。',
    placeholder: 'アドレスまたは名前',
    sendingTo: '{name} に送信',
    missing: 'この名前のアドレスが見つかりません',
    self: 'これは現在のアカウントです',
  },
  ko: {
    unavailable: '이름을 사용할 수 없습니다. 주소를 입력하세요.',
    failed: '이름을 조회하지 못했습니다. 다시 시도하세요.',
    placeholder: '주소 또는 이름',
    sendingTo: '{name}에게 보내기',
    missing: '이 이름의 주소를 찾을 수 없습니다',
    self: '현재 사용 중인 계정입니다',
  },
} satisfies Record<
  Locale,
  {
    placeholder: string;
    sendingTo: string;
    missing: string;
    self: string;
    unavailable: string;
    failed: string;
  }
>;

export function applyRecipientPaste(
  text: string,
  flow: SendFlow,
  contacts: readonly { address: string; name: string }[],
  invalidMessage: string
): boolean {
  const address = text.trim();
  const label =
    flow.state.accounts.find((entry) => entry.address.toLowerCase() === address.toLowerCase())
      ?.name ||
    contacts.find((entry) => entry.address.toLowerCase() === address.toLowerCase())?.name;
  flow.setRecipient(address, label);
  try {
    validateEvmAddress(address);
    return true;
  } catch {
    flow.setRecipientError(invalidMessage);
    return false;
  }
}

export function RecipientStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const active = useFrameInfo()?.isTop ?? true;
  const { t, p, locale } = useLocale();
  const words = WORDING[locale];
  const { contacts } = useContacts();
  const recent = useMemo(() => loadRecentRecipients(), []);
  const closeScanner = useRef<(() => void) | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(flow);
  latest.current = flow;
  const [showScanError, setShowScanError] = useState(true);
  const [focusNext, setFocusNext] = useState(0);
  const [draft, setDraft] = useState<{ context: string; text: string; address?: string } | null>(
    null
  );
  const [lookup, setLookup] = useState<
    | ({
        context: string;
        query: string;
      } & (
        | { status: 'resolved'; address: string }
        | { status: 'missing' | 'failed'; address: null }
      ))
    | null
  >(null);
  const context = flow?.state.context ?? '';
  const currentTo = flow?.state.form.to ?? '';
  const value =
    draft?.context === context && (draft.text === currentTo || draft.address === currentTo)
      ? draft.text
      : currentTo;
  const query = value.trim();
  const isName = Boolean(query && !/^0x/i.test(query) && !ethers.isAddress(query));
  const namesEnabled = pnsConfigured();
  const found =
    namesEnabled && lookup?.context === context && lookup.query === query ? lookup : null;

  useEffect(() => {
    if (!isName || !active || !namesEnabled) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const detail = await fetchDomainDetail(query, { requireConfigured: true });
        if (cancelled || latest.current?.state.context !== context) return;
        const resolved = detail?.resolved_address?.hash;
        const address =
          resolved && ethers.isAddress(resolved) && resolved !== ethers.ZeroAddress
            ? resolved.toLowerCase()
            : null;
        setLookup(
          address
            ? { context, query, status: 'resolved', address }
            : { context, query, status: 'missing', address: null }
        );
        if (address) {
          setDraft({ context, text: value, address });
          latest.current.setRecipient(address, query);
        }
      } catch {
        if (cancelled || latest.current?.state.context !== context) return;
        setLookup({ context, query, status: 'failed', address: null });
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, isName, context, value, active, namesEnabled]);

  useEffect(() => {
    if (!active) setShowScanError(false);
  }, [active]);

  useEffect(() => {
    if (focusNext) box.current?.querySelector<HTMLButtonElement>('[data-recipient-next]')?.focus();
  }, [focusNext]);
  const leaveScanner = () => {
    const close = closeScanner.current;
    closeScanner.current = null;
    if (close) close();
    else window.history.back();
  };
  useShellHeader(
    {
      variant: 'sheet-pushed',
      title: flow?.state.selectedToken
        ? fill(t.send.titleToken, { symbol: flow.state.selectedToken.symbol })
        : t.send.title,
    },
    [flow?.state.selectedToken?.symbol, t.send.title, t.send.titleToken]
  );
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { accounts, activeAccount, scanError } = flow.state;
  const sections = recipientSections(
    {
      accounts: accounts.map((account) => ({ address: account.address, name: account.name })),
      activeAddress: activeAccount?.address,
      recent,
      contacts,
    },
    value.startsWith('0x') && value.length >= 42 ? '' : value
  );
  const empty = !sections.accounts.length && !sections.recent.length && !sections.contacts.length;
  const error =
    isName && !namesEnabled
      ? words.unavailable
      : isName && found?.status === 'failed'
        ? words.failed
        : isName && found?.status === 'missing'
          ? words.missing
          : flow.recipientError || (showScanError ? scanError : '');
  const recipient = isName ? (found?.address ?? '') : value.trim();
  const account = accounts.find((entry) => entry.address.toLowerCase() === recipient.toLowerCase());
  const contact = contacts.find((entry) => entry.address.toLowerCase() === recipient.toLowerCase());
  const label = account?.name || contact?.name || flow.recipientLabel;
  const self = Boolean(
    recipient && activeAccount?.address.toLowerCase() === recipient.toLowerCase()
  );
  const hint =
    !error && label && ethers.isAddress(recipient)
      ? `${fill(words.sendingTo, { name: label })} · ${shortAddress(recipient)}`
      : undefined;

  const edit = (text: string, name?: string) => {
    setShowScanError(false);
    setLookup(null);
    setDraft(null);
    flow.setRecipient(text, name);
  };
  const choose = (entry: RecipientEntry) => {
    edit(entry.address, entry.name);
    flow.push('to/amount');
  };
  const next = () => {
    if (isName && !recipient) return;
    try {
      validateEvmAddress(recipient);
    } catch {
      flow.setRecipientError(t.send.invalidRecipient);
      return;
    }
    setShowScanError(false);
    flow.setRecipient(recipient, label);
    flow.push('to/amount');
  };
  const paste = async () => {
    let text: string;
    try {
      text = (await navigator.clipboard.readText()).trim();
    } catch {
      toast({ title: t.send.pasteFailed, variant: 'warning' });
      return;
    }
    if (latest.current?.state.context !== context || latest.current.state.form.to !== currentTo)
      return;
    setShowScanError(false);
    setLookup(null);
    setDraft(null);
    if (applyRecipientPaste(text, flow, contacts, t.send.invalidRecipient)) {
      setFocusNext((value) => value + 1);
    }
  };
  const row = (entry: RecipientEntry) => (
    <ListRow
      className="bg-pax-raised-card"
      key={`${entry.kind}:${entry.address}`}
      size={72}
      leading={
        entry.kind === 'account' ? (
          <Avatar
            size={40}
            name={entry.name}
            art={<img src={getAvatarPath(entry.address)} alt="" />}
          />
        ) : (
          <Avatar size={40} name={entry.name} initials={entry.initials} />
        )
      }
      title={entry.name}
      sub={<span className="font-mono">{shortAddress(entry.address)}</span>}
      onClick={() => choose(entry)}
    />
  );

  return (
    <div
      ref={box}
      data-send-step="recipient"
      className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      {flow.notice && flow.notice !== CHAIN_MISMATCH && <Notice tone="error">{flow.notice}</Notice>}
      {flow.notice === CHAIN_MISMATCH && <Notice tone="warning">{flow.notice}</Notice>}
      <TextField
        id="send-recipient"
        variant="autosize"
        label={t.send.recipientLabel}
        hideLabel
        placeholder={words.placeholder}
        value={value}
        rows={1}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="next"
        onChange={(event) => edit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            next();
          }
        }}
        error={error || undefined}
        hint={hint}
        aria-describedby={self ? 'send-recipient-self' : undefined}
        trailing={
          value ? (
            <IconButton
              label={t.send.clear}
              glyph={16}
              onClick={() => {
                edit('');
                box.current
                  ?.querySelector<HTMLTextAreaElement>('#send-recipient')
                  ?.focus({ preventScroll: true });
              }}
            >
              <X aria-hidden="true" />
            </IconButton>
          ) : (
            <span className="flex items-center">
              <PastePill onPaste={() => void paste()}>{t.send.paste}</PastePill>
              <IconButton
                label={t.send.scan}
                onClick={() => {
                  closeScanner.current = shell.openOverlay(SCANNER_OVERLAY);
                }}
              >
                <ScanLine aria-hidden="true" />
              </IconButton>
            </span>
          )
        }
      />
      {self && (
        <p
          id="send-recipient-self"
          aria-live="polite"
          className={cn('text-pax-warning', TYPE.footnote)}
        >
          {words.self}
        </p>
      )}
      {sections.accounts.length > 0 && (
        <ListGroup eyebrow={p.myAccounts}>{sections.accounts.map(row)}</ListGroup>
      )}
      {sections.recent.length > 0 && (
        <ListGroup eyebrow={p.recent}>{sections.recent.map(row)}</ListGroup>
      )}
      {sections.contacts.length > 0 && (
        <ListGroup eyebrow={p.contacts}>{sections.contacts.map(row)}</ListGroup>
      )}
      {empty && (
        <p className={cn('px-1 text-center text-pax-secondary', TYPE.callout)}>
          {value ? t.send.emptyRecipients : t.send.noRecipients}
        </p>
      )}
      <ShellPinnedActions>
        <Button
          data-recipient-next=""
          variant="primary"
          size="block"
          disabled={!value.trim() || (isName && !recipient)}
          onClick={next}
        >
          {value.trim() ? t.send.next : t.send.enterAddress}
        </Button>
      </ShellPinnedActions>
      <QrScanner
        open={shell.location.overlay === SCANNER_OVERLAY}
        onClose={leaveScanner}
        onScan={(data) => {
          setShowScanError(true);
          flow.scan(data);
        }}
        presentation={shell.interface}
      />
    </div>
  );
}
