'use client';

/**
 * Page `result`: phase 3 of the send sheet. The sent transfer followed to its final state, or a send that failed
 * before a hash; each says what happened to the funds. On the desktop it is a state of the send card.
 */
import { useEffect } from 'react';
import { X } from 'lucide-react';
import { Button, ButtonPair, IconDisc, Notice, Spinner } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { TransferSuccess } from '@/components/TransferSuccess';
import { useLocale } from '@/providers/LocaleProvider';
import type { Locale } from '@/lib/locale';
import type { SubmittedTransfer } from '../useSendForm';
import { submittedTransfersRepository } from '@/platform/storage/repositories';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useSendFlow } from '../SendFlowProvider';
import { recipientDisplay, shortAddress } from '../sendEntry';

type FailureWords = Readonly<{
  network: string;
  insufficient: string;
  nonce: string;
  unknown: string;
}>;

const RESULT_WORDS: Readonly<Record<Locale, FailureWords>> = {
  en: {
    network: 'The network could not be reached. Nothing was sent.',
    insufficient: 'Not enough PAX to pay the network fee.',
    nonce: 'The transaction order changed. Review the transfer and try again.',
    unknown: 'The transfer could not be sent. Nothing left your wallet.',
  },
  es: {
    network: 'No se pudo acceder a la red. No se envió nada.',
    insufficient: 'No hay suficiente PAX para pagar la comisión de red.',
    nonce: 'Cambió el orden de las transacciones. Revisa la transferencia e inténtalo de nuevo.',
    unknown: 'No se pudo enviar la transferencia. Nada salió de tu cartera.',
  },
  fr: {
    network: 'Le réseau est inaccessible. Rien n’a été envoyé.',
    insufficient: 'Pas assez de PAX pour payer les frais de réseau.',
    nonce: 'L’ordre des transactions a changé. Vérifiez le transfert et réessayez.',
    unknown: 'Le transfert n’a pas pu être envoyé. Rien n’a quitté votre portefeuille.',
  },
  de: {
    network: 'Das Netzwerk war nicht erreichbar. Es wurde nichts gesendet.',
    insufficient: 'Nicht genug PAX für die Netzwerkgebühr.',
    nonce:
      'Die Transaktionsreihenfolge hat sich geändert. Prüfe die Überweisung und versuche es erneut.',
    unknown: 'Die Überweisung konnte nicht gesendet werden. Nichts hat deine Wallet verlassen.',
  },
  pt: {
    network: 'Não foi possível acessar a rede. Nada foi enviado.',
    insufficient: 'PAX insuficiente para pagar a taxa da rede.',
    nonce: 'A ordem das transações mudou. Confira a transferência e tente novamente.',
    unknown: 'Não foi possível enviar a transferência. Nada saiu da sua carteira.',
  },
  ar: {
    network: 'تعذر الوصول إلى الشبكة. لم يتم إرسال شيء.',
    insufficient: 'رصيد PAX غير كافٍ لدفع رسوم الشبكة.',
    nonce: 'تغير ترتيب المعاملات. راجع التحويل وحاول مجددًا.',
    unknown: 'تعذر إرسال التحويل. لم يغادر شيء محفظتك.',
  },
  it: {
    network: 'Impossibile raggiungere la rete. Non è stato inviato nulla.',
    insufficient: 'PAX insufficienti per pagare la commissione di rete.',
    nonce: 'L’ordine delle transazioni è cambiato. Controlla il trasferimento e riprova.',
    unknown: 'Impossibile inviare il trasferimento. Nulla è uscito dal tuo portafoglio.',
  },
  hi: {
    network: 'नेटवर्क से संपर्क नहीं हो सका। कुछ भी नहीं भेजा गया।',
    insufficient: 'नेटवर्क शुल्क के लिए पर्याप्त PAX नहीं है।',
    nonce: 'लेनदेन का क्रम बदल गया। ट्रांसफ़र की समीक्षा करें और फिर कोशिश करें।',
    unknown: 'ट्रांसफ़र नहीं भेजा जा सका। आपके वॉलेट से कुछ भी नहीं गया।',
  },
  ja: {
    network: 'ネットワークに接続できませんでした。何も送信されていません。',
    insufficient: 'ネットワーク手数料を支払うPAXが不足しています。',
    nonce: '取引の順序が変わりました。送金を確認して、もう一度お試しください。',
    unknown: '送金できませんでした。ウォレットから資産は移動していません。',
  },
  ko: {
    network: '네트워크에 연결할 수 없습니다. 아무것도 전송되지 않았습니다.',
    insufficient: '네트워크 수수료를 지불할 PAX가 부족합니다.',
    nonce: '거래 순서가 변경되었습니다. 송금을 확인하고 다시 시도하세요.',
    unknown: '송금을 보낼 수 없습니다. 지갑에서 아무것도 빠져나가지 않았습니다.',
  },
};

export function sendFailureMessage(failure: string, locale: Locale): string {
  const words = RESULT_WORDS[locale];
  for (const messages of Object.values(RESULT_WORDS)) {
    for (const reason of ['network', 'insufficient', 'nonce', 'unknown'] as const) {
      if (failure === messages[reason]) return words[reason];
    }
  }
  if (/insufficient funds|not enough pax|insufficient balance|insufficient_funds/i.test(failure))
    return words.insufficient;
  if (/nonce|replacement|replaced|underpriced/i.test(failure)) return words.nonce;
  if (
    /network|gateway|fetch|timeout|timed out|unreachable|connection|offline|rpc|503|502|504/i.test(
      failure
    )
  )
    return words.network;
  return words.unknown;
}

export function storedTransferDetails(transfer: SubmittedTransfer) {
  const saved =
    submittedTransfersRepository.read()[`${transfer.chainId}:${transfer.sender.toLowerCase()}`];
  const retained =
    saved &&
    typeof saved === 'object' &&
    !Array.isArray(saved) &&
    saved.hash === transfer.hash &&
    saved.recipient === transfer.recipient
      ? saved
      : null;
  const recipientLabel =
    'recipientLabel' in transfer && typeof transfer.recipientLabel === 'string'
      ? transfer.recipientLabel
      : typeof retained?.recipientLabel === 'string'
        ? retained.recipientLabel
        : undefined;
  return {
    amount: transfer.amount,
    symbol: transfer.symbol,
    recipient: recipientDisplay(transfer.recipient, recipientLabel),
  };
}

export function SendFailureResult({
  failure,
  amount,
  symbol,
  recipient,
  desktop,
  onClose,
  onRetry,
}: {
  failure: string;
  amount: string;
  symbol: string;
  recipient: string;
  desktop: boolean;
  onClose(): void;
  onRetry(): void;
}) {
  const { t, locale } = useLocale();
  return (
    <div
      data-send-step="failed"
      className="flex flex-col items-center gap-4 px-4 pb-6 pt-6 desktop:px-0 desktop:pt-0"
    >
      <IconDisc role="danger" size={desktop ? 56 : 40}>
        <X aria-hidden="true" />
      </IconDisc>
      <h2 className={cn('text-center text-pax-strong', TYPE.headline)}>{t.send.failedTitle}</h2>
      <p className={cn('-mt-2 text-center text-pax-secondary', TYPE.rowSub)}>
        {t.send.fundsNotSent}
      </p>
      <p className={cn('text-center text-pax-primary tabular-nums', TYPE.rowSubStrong)}>
        {`${amount} ${symbol} · `}
        <span className="font-mono">{shortAddress(recipient)}</span>
      </p>
      <Notice tone="error" className="w-full">
        {sendFailureMessage(failure, locale)}
      </Notice>
      <div className="w-full self-stretch">
        <ShellPinnedActions>
          <ButtonPair className="self-stretch">
            <Button variant="secondary" size="block" onClick={onClose}>
              {t.common.close}
            </Button>
            <Button variant="primary" size="block" onClick={onRetry}>
              {t.send.tryAgain}
            </Button>
          </ButtonPair>
        </ShellPinnedActions>
      </div>
    </div>
  );
}

function PinnedHost({ children }: { children: React.ReactNode }) {
  return <ShellPinnedActions>{children}</ShellPinnedActions>;
}

export function ResultStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const { t, locale } = useLocale();
  const desktop = shell.interface === 'desktop';
  useShellHeader({ variant: 'sheet-pushed', hidden: true }, []);
  const transfer = flow?.state.form.transfer ?? null;
  const empty = flow !== null && flow.resolved && !transfer && !flow.failure;
  /* A result page without a transfer (a reload after Done) goes back to the token step. */
  useEffect(() => {
    if (empty) shell.pop();
  }, [empty, shell]);
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { form, selectedToken: token, activeAccount } = flow.state;

  if (transfer) {
    const details = storedTransferDetails(transfer);
    return (
      <TransferSuccess
        fromLabel={recipientDisplay(
          transfer.sender,
          activeAccount?.address.toLowerCase() === transfer.sender.toLowerCase()
            ? activeAccount.name
            : undefined
        )}
        fromAmount={details.amount}
        fromSymbol={details.symbol}
        toLabel={details.recipient}
        transfer={transfer}
        locale={locale}
        networkFee={flow.sentFee?.amountPax}
        submissionWarning={form.error || undefined}
        onDone={(terminal) => flow.finish(terminal)}
        onTerminalChange={flow.setTerminal}
        onRetry={flow.retry}
        actionsHost={PinnedHost}
        iconSize={desktop ? 56 : 40}
        labels={{
          waitingConnection: t.send.waitingConnection,
          done: t.common.done,
          close: t.common.close,
          retry: t.send.tryAgain,
          copy: t.send.copyHash,
          explorer: t.send.viewInExplorer,
          explorerLink: t.send.viewInExplorer,
          from: t.send.from,
          to: t.send.to,
          amount: t.send.amountLabel,
          titles: {
            submitted: t.send.resultSubmitted,
            pending: t.send.resultPending,
            unknown: t.send.resultUnknown,
            replaced: t.send.resultReplaced,
            reverted: t.send.resultReverted,
            included: t.send.resultIncluded,
            receipted: t.send.resultIncluded,
            completed: t.send.sendCompleted,
          },
          funds: {
            submitted: t.send.fundsSubmitted,
            pending: t.send.fundsSubmitted,
            receipted: t.send.fundsSubmitted,
            included: t.send.fundsSubmitted,
            unknown: t.send.fundsUnknown,
            replaced: t.send.fundsReplaced,
            reverted: t.send.fundsReverted,
            completed: t.send.fundsCompleted,
          },
        }}
      />
    );
  }
  if (!flow.failure) return <Spinner size={32} className="mx-auto mt-10" />;
  return (
    <SendFailureResult
      failure={flow.failure}
      amount={form.amount}
      symbol={token?.symbol ?? ''}
      recipient={form.to}
      desktop={desktop}
      onClose={() => flow.finish(false)}
      onRetry={flow.retry}
    />
  );
}
