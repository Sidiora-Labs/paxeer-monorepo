'use client';

/** Root page of the send sheet: choose the token to send. It runs the flow's hooks for every page. */
import { useEffect, useRef, useState } from 'react';
import { formatUnits } from 'ethers';
import type { Locale } from '@/lib/locale';
import { usePortfolioQuery } from '@/lib/queries';
import { useContacts } from '@/hooks/useContacts';
import { validateEvmAddress } from '@/lib/txValidation';
import type { ShellRoute } from '@/domains/shell';
import {
  EmptyState,
  ListGroup,
  ListRow,
  Notice,
  RowCardSkeleton,
  SearchField,
  TokenLogo,
} from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { useFrameInfo, useShell, useShellHeader } from '@/widgets/shell/useShell';
import { CHAIN_MISMATCH, useSendFlowRoot } from '../SendFlowProvider';
import { fiatValue, fill, filterTokens, matchEntryToken, tokenKey } from '../sendEntry';

type SendRoute = Extract<ShellRoute, { name: 'send' }>;

/** Search shows above this many tokens. */
const SEARCH_FROM = 5;

const WORDING = {
  en: {
    empty: 'No tokens to send',
    lessThan: '<{amount}',
    failed: 'Balances could not be loaded',
    sendingTo: 'Sending to {name}',
  },
  es: {
    empty: 'No hay tokens para enviar',
    lessThan: '<{amount}',
    failed: 'No se pudieron cargar los saldos',
    sendingTo: 'Enviando a {name}',
  },
  ar: {
    empty: 'لا توجد رموز لإرسالها',
    lessThan: '<{amount}',
    failed: 'تعذر تحميل الأرصدة',
    sendingTo: 'الإرسال إلى {name}',
  },
  fr: {
    empty: 'Aucun jeton à envoyer',
    lessThan: '<{amount}',
    failed: 'Impossible de charger les soldes',
    sendingTo: 'Envoi à {name}',
  },
  de: {
    empty: 'Keine Token zum Senden',
    lessThan: '<{amount}',
    failed: 'Guthaben konnten nicht geladen werden',
    sendingTo: 'Senden an {name}',
  },
  pt: {
    empty: 'Nenhum token para enviar',
    lessThan: '<{amount}',
    failed: 'Não foi possível carregar os saldos',
    sendingTo: 'A enviar para {name}',
  },
  it: {
    empty: 'Nessun token da inviare',
    lessThan: '<{amount}',
    failed: 'Impossibile caricare i saldi',
    sendingTo: 'Invio a {name}',
  },
  hi: {
    empty: 'भेजने के लिए कोई टोकन नहीं',
    lessThan: '<{amount}',
    failed: 'शेष राशि लोड नहीं हो सकी',
    sendingTo: '{name} को भेज रहे हैं',
  },
  ja: {
    empty: '送信できるトークンがありません',
    lessThan: '<{amount}',
    failed: '残高を読み込めませんでした',
    sendingTo: '{name} に送信',
  },
  ko: {
    empty: '보낼 토큰이 없습니다',
    lessThan: '<{amount}',
    failed: '잔액을 불러올 수 없습니다',
    sendingTo: '{name}에게 보내기',
  },
} satisfies Record<Locale, { empty: string; lessThan: string; failed: string; sendingTo: string }>;

export function TokenStep({ route }: { route: ShellRoute }) {
  const shell = useShell();
  const flow = useSendFlowRoot(route as SendRoute);
  const { t, locale, formatCurrency, formatNumber } = useLocale();
  const words = WORDING[locale];
  const { tokens } = flow.state;
  const portfolio = usePortfolioQuery(flow.state.activeAccount?.address);
  const tokensLoading = portfolio.isPending;
  const { contacts } = useContacts();
  const frame = useFrameInfo();
  const [chosen, setChosen] = useState<{ context: string; key: string } | null>(null);
  const choice = chosen?.context === flow.state.context ? chosen.key : (route as SendRoute).token;
  const forwarded = useRef<string | null>(null);
  const recipient = (route as SendRoute).to ?? flow.state.form.to;
  const label =
    flow.recipientLabel ||
    flow.state.accounts.find((entry) => entry.address.toLowerCase() === recipient?.toLowerCase())
      ?.name ||
    contacts.find((entry) => entry.address.toLowerCase() === recipient?.toLowerCase())?.name;
  useEffect(() => {
    if (
      !(route as SendRoute).to ||
      !recipient ||
      (route as SendRoute).token ||
      tokensLoading ||
      !flow.resolved ||
      flow.chainMismatch ||
      frame?.isTop === false ||
      tokens.length !== 1 ||
      forwarded.current === flow.state.context
    )
      return;
    try {
      validateEvmAddress(recipient);
    } catch {
      return;
    }
    forwarded.current = flow.state.context;
    setChosen({ context: flow.state.context, key: tokenKey(tokens[0]) });
    flow.chooseToken(tokens[0]);
  }, [recipient, route, tokensLoading, flow, frame?.isTop, tokens]);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  useShellHeader({ variant: 'sheet-root', title: t.send.title }, [t.send.title]);

  const shown = filterTokens(tokens, debounced);
  const mismatch = flow.chainMismatch ? fill(t.send.chainMismatch, { id: flow.chainMismatch }) : '';
  return (
    <div
      data-send-step="token"
      className="flex flex-col gap-4 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      {mismatch && (
        <Notice
          tone="error"
          action={{
            label: t.shell.switchNetwork,
            onClick: () => shell.openSheet({ screen: 'settings', page: 'network' }),
          }}
        >
          {mismatch}
        </Notice>
      )}
      {flow.notice && flow.notice !== CHAIN_MISMATCH && <Notice tone="error">{flow.notice}</Notice>}
      {label && (
        <p data-send-recipient="" className={cn('text-pax-secondary', TYPE.callout)}>
          {fill(words.sendingTo, { name: label })}
        </p>
      )}
      {tokens.length > SEARCH_FROM && (
        <SearchField
          variant="sheet"
          value={query}
          onValueChange={setQuery}
          label={t.send.searchTokens}
          placeholder={t.send.searchTokens}
        />
      )}
      {tokensLoading ? (
        <div
          aria-busy="true"
          aria-label={t.send.loadingTokens}
          className="flex flex-col overflow-hidden rounded-card"
        >
          {[0, 1, 2, 3].map((index) => (
            <RowCardSkeleton key={index} logo={40} className="rounded-none bg-pax-raised-card" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          icon="wallet"
          title={tokens.length === 0 ? words.empty : t.send.emptyTokens}
          action={
            tokens.length === 0
              ? { label: t.nav.receive, onClick: () => shell.openSheet({ screen: 'receive' }) }
              : undefined
          }
        />
      ) : (
        <ListGroup role="radiogroup" label={t.send.title}>
          {shown.map((token) => {
            const value = fiatValue(formatUnits(token.balanceRaw, token.decimals), token.priceUsd);
            const fiat =
              value === null
                ? null
                : value > 0 && value < 0.01
                  ? fill(words.lessThan, { amount: formatCurrency(0.01) })
                  : value >= 1e9
                    ? formatNumber(value, {
                        style: 'currency',
                        currency: 'USD',
                        notation: 'compact',
                        maximumFractionDigits: 2,
                      })
                    : formatCurrency(value);
            const entryToken = matchEntryToken(tokens, choice);
            const selectedToken = entryToken ? (flow.state.selectedToken ?? entryToken) : null;
            const selected = selectedToken ? tokenKey(selectedToken) === tokenKey(token) : false;
            return (
              <div key={tokenKey(token)} data-token={tokenKey(token)} className="contents">
                <ListRow
                  className="bg-pax-raised-card"
                  kind="tick"
                  size={72}
                  checked={selected}
                  leading={
                    <TokenLogo
                      symbol={token.symbol}
                      token={{
                        native: !token.address,
                        address: token.address,
                        icon_url: token.iconUrl,
                      }}
                      size={40}
                    />
                  }
                  title={token.name}
                  sub={
                    <span className="tabular-nums">
                      {`${token.balance} ${token.symbol}`}
                      {fiat ? ` · ${fiat}` : ''}
                    </span>
                  }
                  onClick={() => {
                    setChosen({ context: flow.state.context, key: tokenKey(token) });
                    flow.chooseToken(token);
                  }}
                />
              </div>
            );
          })}
        </ListGroup>
      )}
      {portfolio.isError && (
        <Notice
          tone="warning"
          action={{
            label: t.send.tryAgain,
            onClick: () => {
              void portfolio.refetch();
            },
          }}
        >
          {words.failed}
        </Notice>
      )}
    </div>
  );
}
