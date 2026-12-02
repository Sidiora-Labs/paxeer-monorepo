'use client';

/**
 * The network fee explanation (overlay `send-fee-info`), opened from the fee line and the review's fee row:
 * a sheet on a phone, a 320 popover on the fee line on the desktop.
 */
import { useRef, type RefObject } from 'react';
import { Fuel } from 'lucide-react';
import { FactsCard, IconDisc, Sheet } from '@/components/ui';
import { Popover } from '@/components/ui/overlay';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { useFrameInfo, useShell } from '@/widgets/shell/useShell';
import { FEE_INFO_OVERLAY } from '../SendFlowProvider';
import type { FeePreview } from '../sendState';
import { fill } from '../sendEntry';
import type { Locale } from '@/lib/locale';

type FinishWords = Readonly<{
  feeBody: string;
  gasLimit: string;
  maxFeePerGas: string;
  feeUnavailableTitle: string;
  feeUnavailableBody: string;
  fundsTitle: string;
}>;

export const SEND_FINISH_WORDS: Readonly<Record<Locale, FinishWords>> = {
  en: {
    feeBody:
      'The network fee pays validators to include your transfer. It is estimated now and charged in PAX.',
    gasLimit: 'Gas limit',
    maxFeePerGas: 'Max fee per gas',
    feeUnavailableTitle: 'Fee unavailable',
    feeUnavailableBody: 'Network fee could not be estimated',
    fundsTitle: 'Not enough PAX',
  },
  es: {
    feeBody:
      'La comisión de red paga a los validadores por incluir tu transferencia. Se estima ahora y se cobra en PAX.',
    gasLimit: 'Límite de gas',
    maxFeePerGas: 'Comisión máxima por gas',
    feeUnavailableTitle: 'Comisión no disponible',
    feeUnavailableBody: 'No se pudo estimar la comisión de red',
    fundsTitle: 'No hay suficiente PAX',
  },
  fr: {
    feeBody:
      'Les frais de réseau rémunèrent les validateurs pour inclure votre transfert. Ils sont estimés maintenant et facturés en PAX.',
    gasLimit: 'Limite de gaz',
    maxFeePerGas: 'Frais maximum par gaz',
    feeUnavailableTitle: 'Frais indisponibles',
    feeUnavailableBody: 'Les frais de réseau n’ont pas pu être estimés',
    fundsTitle: 'Pas assez de PAX',
  },
  de: {
    feeBody:
      'Die Netzwerkgebühr bezahlt Validatoren für die Aufnahme deiner Überweisung. Sie wird jetzt geschätzt und in PAX berechnet.',
    gasLimit: 'Gaslimit',
    maxFeePerGas: 'Maximale Gebühr pro Gas',
    feeUnavailableTitle: 'Gebühr nicht verfügbar',
    feeUnavailableBody: 'Die Netzwerkgebühr konnte nicht geschätzt werden',
    fundsTitle: 'Nicht genug PAX',
  },
  pt: {
    feeBody:
      'A taxa de rede paga aos validadores para incluir sua transferência. É estimada agora e cobrada em PAX.',
    gasLimit: 'Limite de gás',
    maxFeePerGas: 'Taxa máxima por gás',
    feeUnavailableTitle: 'Taxa indisponível',
    feeUnavailableBody: 'Não foi possível estimar a taxa de rede',
    fundsTitle: 'PAX insuficiente',
  },
  ar: {
    feeBody: 'تدفع رسوم الشبكة للمدققين مقابل تضمين تحويلك. تُقدّر الآن وتُحصّل بعملة PAX.',
    gasLimit: 'حد الغاز',
    maxFeePerGas: 'الحد الأقصى للرسوم لكل غاز',
    feeUnavailableTitle: 'الرسوم غير متاحة',
    feeUnavailableBody: 'تعذر تقدير رسوم الشبكة',
    fundsTitle: 'رصيد PAX غير كافٍ',
  },
  it: {
    feeBody:
      'La commissione di rete remunera i validatori per includere il tuo trasferimento. Viene stimata ora e addebitata in PAX.',
    gasLimit: 'Limite di gas',
    maxFeePerGas: 'Commissione massima per gas',
    feeUnavailableTitle: 'Commissione non disponibile',
    feeUnavailableBody: 'Impossibile stimare la commissione di rete',
    fundsTitle: 'PAX insufficienti',
  },
  hi: {
    feeBody:
      'नेटवर्क शुल्क सत्यापनकर्ताओं को आपका ट्रांसफ़र शामिल करने के लिए दिया जाता है। इसका अनुमान अभी लगाया जाता है और भुगतान PAX में होता है।',
    gasLimit: 'गैस सीमा',
    maxFeePerGas: 'प्रति गैस अधिकतम शुल्क',
    feeUnavailableTitle: 'शुल्क उपलब्ध नहीं',
    feeUnavailableBody: 'नेटवर्क शुल्क का अनुमान नहीं लगाया जा सका',
    fundsTitle: 'पर्याप्त PAX नहीं',
  },
  ja: {
    feeBody:
      'ネットワーク手数料は送金を含める検証者に支払われます。現在の推定額で、PAXで請求されます。',
    gasLimit: 'ガス上限',
    maxFeePerGas: 'ガスあたりの最大手数料',
    feeUnavailableTitle: '手数料を取得できません',
    feeUnavailableBody: 'ネットワーク手数料を推定できませんでした',
    fundsTitle: 'PAXが不足しています',
  },
  ko: {
    feeBody:
      '네트워크 수수료는 송금을 포함하는 검증자에게 지급됩니다. 현재 추정되며 PAX로 청구됩니다.',
    gasLimit: '가스 한도',
    maxFeePerGas: '가스당 최대 수수료',
    feeUnavailableTitle: '수수료를 사용할 수 없습니다',
    feeUnavailableBody: '네트워크 수수료를 추정할 수 없습니다',
    fundsTitle: 'PAX가 부족합니다',
  },
};

/** Opens the fee sheet; the returned close is used when the sheet is dismissed. */
export function useFeeInfo() {
  const shell = useShell();
  const close = useRef<(() => void) | null>(null);
  return {
    open() {
      close.current = shell.openOverlay(FEE_INFO_OVERLAY);
    },
    close() {
      const run = close.current;
      close.current = null;
      if (run) run();
      else if (shell.location.overlay === FEE_INFO_OVERLAY) shell.pop();
    },
  };
}

export function FeeInfoSheet({
  fee,
  onClose,
  anchor,
}: {
  fee: FeePreview | 'unavailable' | null;
  onClose: () => void;
  /** The fee line the desktop popover hangs from. */
  anchor?: RefObject<HTMLElement | null>;
}) {
  const shell = useShell();
  const frame = useFrameInfo();
  const { t, locale } = useLocale();
  const words = SEND_FINISH_WORDS[locale];
  const open = shell.location.overlay === FEE_INFO_OVERLAY && (frame?.isTop ?? true);
  const known = fee && fee !== 'unavailable' ? fee : null;
  const facts = (
    <FactsCard
      rows={[
        {
          label: t.send.networkFee,
          value: known ? fill(t.send.upTo, { amount: known.amountPax }) : t.send.unavailable,
        },
        { label: words.gasLimit, value: '—' },
        { label: words.maxFeePerGas, value: '—' },
      ]}
    />
  );
  if (shell.interface === 'desktop' && anchor) {
    return (
      <Popover
        open={open}
        onClose={onClose}
        anchor={anchor}
        width={320}
        label={t.send.feeInfoTitle}
      >
        <div data-send-fee-info="popover" className="flex flex-col gap-3 p-4">
          <p className={cn('text-pax-strong', TYPE.bodyStrong)}>{t.send.feeInfoTitle}</p>
          <p className={cn('text-pax-secondary', TYPE.footnote)}>{words.feeBody}</p>
          {facts}
        </div>
      </Popover>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={t.send.feeInfoTitle}>
      <div className="flex flex-col items-center gap-4 pb-2">
        <IconDisc role="info" size={56}>
          <Fuel aria-hidden="true" />
        </IconDisc>
        <p className={cn('text-center text-pax-secondary', TYPE.callout)}>{words.feeBody}</p>
        {facts}
      </div>
    </Sheet>
  );
}
