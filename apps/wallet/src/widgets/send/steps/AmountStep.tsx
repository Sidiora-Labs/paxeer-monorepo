'use client';

/** Page `to/amount`: the recipient row, the amount, the balance portions and the fee line. */
import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { ethers } from 'ethers';
import type { Locale } from '@/lib/locale';
import { getActiveRpcUrl } from '@/lib/constants';
import { estimateFeeWei, resolveFeeOverrides } from '@/lib/fees';
import {
  AmountEntry,
  Button,
  Chip,
  IconButton,
  ListGroup,
  ListRow,
  Notice,
  Spinner,
} from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { CHAIN_MISMATCH, useSendFlow } from '../SendFlowProvider';
import { fiatValue, fill, recipientDisplay, selectedPortion } from '../sendEntry';
import { readTokenPrecision, type SendableToken } from '../useSendableTokens';
import { FeeInfoSheet, useFeeInfo } from './FeeInfoSheet';

type AmountProblem = 'empty' | 'zero' | 'decimals' | 'insufficient' | 'noToken' | 'invalid';

const WORDING = {
  en: {
    changeRecipient: 'Change recipient',
    zero: 'Enter an amount greater than zero',
    decimals: 'Too many decimals (max {n})',
    noToken: 'Choose a token',
    invalid: 'Enter a valid amount',
    fee: 'Not enough PAX for the fee',
    reserved: 'Network fee kept back',
    estimating: 'Estimating network fee',
    unavailable: 'Network fee could not be estimated',
    flip: 'Switch between token and USD',
  },
  es: {
    changeRecipient: 'Cambiar destinatario',
    zero: 'Introduce un importe mayor que cero',
    decimals: 'Demasiados decimales (máx. {n})',
    noToken: 'Elige un token',
    invalid: 'Introduce un importe válido',
    fee: 'No hay suficiente PAX para la comisión',
    reserved: 'Comisión de red reservada',
    estimating: 'Estimando la comisión de red',
    unavailable: 'No se pudo estimar la comisión de red',
    flip: 'Cambiar entre token y USD',
  },
  ar: {
    changeRecipient: 'تغيير المستلم',
    zero: 'أدخل مبلغًا أكبر من الصفر',
    decimals: 'منازل عشرية كثيرة (الحد {n})',
    noToken: 'اختر رمزًا',
    invalid: 'أدخل مبلغًا صالحًا',
    fee: 'رصيد PAX غير كافٍ للرسوم',
    reserved: 'تم حجز رسوم الشبكة',
    estimating: 'جارٍ تقدير رسوم الشبكة',
    unavailable: 'تعذر تقدير رسوم الشبكة',
    flip: 'التبديل بين الرمز والدولار الأمريكي',
  },
  fr: {
    changeRecipient: 'Changer de destinataire',
    zero: 'Saisissez un montant supérieur à zéro',
    decimals: 'Trop de décimales (max. {n})',
    noToken: 'Choisir un jeton',
    invalid: 'Saisissez un montant valide',
    fee: 'Pas assez de PAX pour les frais',
    reserved: 'Frais de réseau réservés',
    estimating: 'Estimation des frais de réseau',
    unavailable: 'Impossible d’estimer les frais de réseau',
    flip: 'Basculer entre jeton et USD',
  },
  de: {
    changeRecipient: 'Empfänger ändern',
    zero: 'Betrag größer als null eingeben',
    decimals: 'Zu viele Dezimalstellen (max. {n})',
    noToken: 'Token auswählen',
    invalid: 'Gültigen Betrag eingeben',
    fee: 'Nicht genug PAX für die Gebühr',
    reserved: 'Netzwerkgebühr zurückbehalten',
    estimating: 'Netzwerkgebühr wird geschätzt',
    unavailable: 'Netzwerkgebühr konnte nicht geschätzt werden',
    flip: 'Zwischen Token und USD wechseln',
  },
  pt: {
    changeRecipient: 'Alterar destinatário',
    zero: 'Insira um valor maior que zero',
    decimals: 'Demasiadas casas decimais (máx. {n})',
    noToken: 'Escolha um token',
    invalid: 'Insira um valor válido',
    fee: 'PAX insuficiente para a taxa',
    reserved: 'Taxa de rede reservada',
    estimating: 'A estimar a taxa de rede',
    unavailable: 'Não foi possível estimar a taxa de rede',
    flip: 'Alternar entre token e USD',
  },
  it: {
    changeRecipient: 'Cambia destinatario',
    zero: 'Inserisci un importo maggiore di zero',
    decimals: 'Troppe cifre decimali (max {n})',
    noToken: 'Scegli un token',
    invalid: 'Inserisci un importo valido',
    fee: 'PAX insufficienti per la commissione',
    reserved: 'Commissione di rete riservata',
    estimating: 'Stima della commissione di rete',
    unavailable: 'Impossibile stimare la commissione di rete',
    flip: 'Passa tra token e USD',
  },
  hi: {
    changeRecipient: 'प्राप्तकर्ता बदलें',
    zero: 'शून्य से अधिक राशि दर्ज करें',
    decimals: 'बहुत अधिक दशमलव अंक (अधिकतम {n})',
    noToken: 'टोकन चुनें',
    invalid: 'मान्य राशि दर्ज करें',
    fee: 'शुल्क के लिए पर्याप्त PAX नहीं है',
    reserved: 'नेटवर्क शुल्क अलग रखा गया',
    estimating: 'नेटवर्क शुल्क का अनुमान लगाया जा रहा है',
    unavailable: 'नेटवर्क शुल्क का अनुमान नहीं लगाया जा सका',
    flip: 'टोकन और USD के बीच बदलें',
  },
  ja: {
    changeRecipient: '受取人を変更',
    zero: 'ゼロより大きい金額を入力してください',
    decimals: '小数点以下の桁数が多すぎます（最大 {n} 桁）',
    noToken: 'トークンを選択',
    invalid: '有効な金額を入力してください',
    fee: '手数料に必要な PAX が不足しています',
    reserved: 'ネットワーク手数料を確保しました',
    estimating: 'ネットワーク手数料を見積もり中',
    unavailable: 'ネットワーク手数料を見積もれませんでした',
    flip: 'トークンと USD を切り替える',
  },
  ko: {
    changeRecipient: '받는 사람 변경',
    zero: '0보다 큰 금액을 입력하세요',
    decimals: '소수 자릿수가 너무 많습니다 (최대 {n})',
    noToken: '토큰 선택',
    invalid: '올바른 금액을 입력하세요',
    fee: '수수료를 지불할 PAX가 부족합니다',
    reserved: '네트워크 수수료가 확보되었습니다',
    estimating: '네트워크 수수료 계산 중',
    unavailable: '네트워크 수수료를 계산할 수 없습니다',
    flip: '토큰과 USD 간 전환',
  },
} satisfies Record<
  Locale,
  Record<
    | Exclude<AmountProblem, 'empty' | 'insufficient'>
    | 'fee'
    | 'reserved'
    | 'estimating'
    | 'unavailable'
    | 'flip'
    | 'changeRecipient',
    string
  >
>;

export function sendAmountProblem(
  amount: string,
  token: SendableToken | null
): AmountProblem | null {
  if (!token || readTokenPrecision(token.decimals) === null) return 'noToken';
  const value = amount.trim();
  if (!value) return 'empty';
  if (!/^(?:\d+|\d*\.\d+)$/.test(value)) return 'invalid';
  if ((value.split('.')[1]?.length ?? 0) > token.decimals) return 'decimals';
  const raw = ethers.parseUnits(value, token.decimals);
  if (raw === 0n) return 'zero';
  return raw > BigInt(token.balanceRaw) ? 'insufficient' : null;
}

function decimal(value: string): { raw: bigint; scale: number } | null {
  if (!/^(?:\d+|\d*\.\d+)$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return { raw: BigInt(`${whole || '0'}${fraction}`), scale: fraction.length };
}

export function tokenAmountFromUsd(
  value: string,
  priceUsd: string,
  decimals: number
): string | null {
  const usd = decimal(value);
  const price = decimal(priceUsd);
  if (!usd || !price || price.raw === 0n || readTokenPrecision(decimals) === null) return null;
  const raw =
    (usd.raw * 10n ** BigInt(price.scale + decimals)) / (price.raw * 10n ** BigInt(usd.scale));
  return ethers.formatUnits(raw, decimals);
}

export function usdAmountFromToken(value: string, priceUsd: string): string | null {
  const token = decimal(value);
  const price = decimal(priceUsd);
  if (!token || !price || price.raw === 0n) return null;
  return ethers.formatUnits(token.raw * price.raw, token.scale + price.scale);
}

export function sendMaxAmount(token: SendableToken, feeWei: string): string {
  const balance = BigInt(token.balanceRaw);
  const spendable = token.address ? balance : balance - BigInt(feeWei);
  return ethers.formatUnits(spendable > 0n ? spendable : 0n, token.decimals);
}
const PORTIONS = [25, 50, 75, 100] as const;

export function AmountStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const { t, locale, formatCurrency } = useLocale();
  const words = WORDING[locale];
  const feeInfo = useFeeInfo();
  const box = useRef<HTMLDivElement>(null);
  const feeLine = useRef<HTMLSpanElement>(null);
  const [shaking, setShaking] = useState(false);
  const exceededBefore = useRef(false);
  const exceeded = Boolean(
    flow && sendAmountProblem(flow.state.form.amount, flow.state.selectedToken) === 'insufficient'
  );
  useEffect(() => {
    if (exceeded && !exceededBefore.current) setShaking(true);
    if (!exceeded) setShaking(false);
    exceededBefore.current = exceeded;
  }, [exceeded]);
  const [touched, setTouched] = useState(false);
  const [fiat, setFiat] = useState<{ context: string; value: string; amount: string } | null>(null);
  const [maxPending, setMaxPending] = useState(false);
  const [maxError, setMaxError] = useState(false);
  const [reserved, setReserved] = useState<{ context: string; amount: string } | null>(null);
  const latest = useRef(flow);
  latest.current = flow;
  useShellHeader({ variant: 'sheet-pushed', title: t.send.amountTitle }, [t.send.amountTitle]);
  useEffect(() => {
    const input = box.current?.querySelector('input');
    if (!input) return;
    input.focus({ preventScroll: true });
  }, [flow === null]);
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { form, selectedToken: token } = flow.state;
  const amount = form.amount;
  const context = `${flow.state.context}:${token?.address ?? 'pax'}`;
  const hasPrice = Boolean(token?.priceUsd && decimal(token.priceUsd)?.raw);
  const inFiat = hasPrice && fiat?.context === context && fiat.amount === amount;
  const input = inFiat ? fiat.value : amount;
  const problem = inFiat && input && !decimal(input) ? 'invalid' : sendAmountProblem(amount, token);
  const problemLabel =
    problem === 'empty'
      ? t.send.enterAmount
      : problem === 'insufficient'
        ? fill(t.send.insufficient, { symbol: token?.symbol ?? 'PAX' })
        : problem === 'decimals'
          ? fill(words.decimals, { n: token?.decimals ?? 0 })
          : problem
            ? words[problem]
            : '';
  const error = problem && (input || touched) ? problemLabel : touched ? form.error : '';
  const value = fiatValue(amount, token?.priceUsd);
  const converted = inFiat
    ? `≈ ${amount || '0'} ${token?.symbol}`
    : !hasPrice
      ? '—'
      : value === null
        ? '—'
        : `≈ ${formatCurrency(value)}`;
  const keptFee = reserved?.context === context && reserved.amount === amount;
  const portion = keptFee ? 100 : selectedPortion(amount, token);
  const missing =
    problemLabel || (flow.shortfall ? words.fee : '') || (maxPending ? words.estimating : '');
  const blocked = Boolean(missing);
  const review = () => {
    setTouched(true);
    if (!blocked) flow.openReview();
  };
  const changeAmount = (next: string) => {
    const convertedAmount = inFiat
      ? tokenAmountFromUsd(next, token!.priceUsd!, token!.decimals)
      : next;
    const tokenAmount = convertedAmount ?? '';
    if (inFiat) setFiat({ context, value: next, amount: tokenAmount });
    form.setAmount(tokenAmount);
    setReserved(null);
    setMaxError(false);
    flow.setNotice('');
  };
  const flip = () => {
    if (inFiat) setFiat(null);
    else {
      const usd = amount ? usdAmountFromToken(amount, token!.priceUsd!) : '';
      if (usd !== null) setFiat({ context, value: usd, amount });
    }
  };
  const portionAmount = async (pct: number) => {
    box.current?.querySelector('input')?.blur();
    if (!token || maxPending) return;
    setMaxError(false);
    setFiat(null);
    setReserved(null);
    flow.setNotice('');
    if (pct !== 100 || token.address) {
      form.applyPercentage(pct, token);
      return;
    }
    setMaxPending(true);
    const preview = flow.feePreview && flow.feePreview !== 'unavailable' ? flow.feePreview : null;
    const provider = preview ? null : new ethers.JsonRpcProvider(getActiveRpcUrl());
    try {
      const feeWei = provider
        ? estimateFeeWei(210_000n, await resolveFeeOverrides(provider)).toString()
        : preview!.feeWei;
      const currentToken = latest.current?.state.selectedToken;
      if (
        latest.current?.state.context !== flow.state.context ||
        !currentToken ||
        currentToken.address !== token.address
      )
        return;
      const maximum = sendMaxAmount(currentToken, feeWei);
      form.setAmount(maximum);
      setReserved({ context, amount: maximum });
    } catch {
      if (latest.current?.state.context === flow.state.context) setMaxError(true);
    } finally {
      provider?.destroy();
      setMaxPending(false);
    }
  };

  const fee = flow.feePreview;
  const footnote = !amount ? (
    t.send.feeWaiting
  ) : fee === null ? (
    t.send.feeEstimating
  ) : fee === 'unavailable' ? (
    <span data-role="fee-unavailable">{words.unavailable}</span>
  ) : (
    <span ref={feeLine} className="inline-flex items-center gap-1">
      {fill(t.send.feeUpTo, { amount: fee.amountPax })}
      <IconButton label={t.send.feeInfo} glyph={16} className="-my-3" onClick={feeInfo.open}>
        <Info aria-hidden="true" />
      </IconButton>
    </span>
  );

  return (
    <div
      data-send-step="amount"
      className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      {maxError && <Notice tone="error">{words.unavailable}</Notice>}
      {flow.notice && (
        <Notice tone={flow.notice === CHAIN_MISMATCH ? 'warning' : 'error'}>{flow.notice}</Notice>
      )}
      <ListGroup>
        <ListRow
          className="bg-pax-raised-card"
          kind="nav"
          label={words.changeRecipient}
          title={t.send.to}
          value={recipientDisplay(form.to, flow.recipientLabel)}
          onClick={() => shell.pop()}
        />
      </ListGroup>
      <div
        ref={box}
        data-send-amount-cell=""
        className={shaking ? 'motion-safe:animate-shake' : undefined}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) setShaking(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            review();
          }
        }}
      >
        <AmountEntry
          id="send-amount"
          enterKeyHint="done"
          describedBy={error ? undefined : 'send-amount-converted'}
          className="[&_[data-ui=amount-entry-field]]:-outline-offset-2"
          value={input}
          onValueChange={changeAmount}
          label={t.send.amountLabel}
          unit={inFiat ? 'USD' : token?.symbol}
          onFlip={hasPrice ? flip : undefined}
          flipLabel={words.flip}
          converted={<span id="send-amount-converted">{converted}</span>}
          error={error || undefined}
        />
      </div>
      <div className="desktop:[&_[data-pinned-actions]]:px-0">
        <ShellPinnedActions
          footnote={
            <div className="flex flex-col items-center gap-1">
              {keptFee && <span data-fee-reserved="">{words.reserved}</span>}
              {footnote}
            </div>
          }
          accessory={
            token ? (
              <div className="flex flex-col items-center gap-2">
                <span className="text-pax-secondary">
                  {fill(t.send.balance, { amount: `${token.balance} ${token.symbol}` })}
                </span>
                <div className="flex gap-2">
                  {PORTIONS.map((pct) => (
                    <Chip
                      key={pct}
                      selected={portion === pct}
                      disabled={maxPending}
                      onClick={() => void portionAmount(pct)}
                    >
                      {pct === 100 ? t.send.max : `${pct}%`}
                    </Chip>
                  ))}
                </div>
              </div>
            ) : undefined
          }
        >
          <Button variant="primary" size="block" disabled={blocked} onClick={review}>
            {missing || t.send.review}
          </Button>
        </ShellPinnedActions>
      </div>
      <FeeInfoSheet fee={fee} onClose={feeInfo.close} anchor={feeLine} />
    </div>
  );
}
