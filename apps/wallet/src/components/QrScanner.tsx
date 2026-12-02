'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { SwitchCamera, X } from 'lucide-react';
import { Button, IconButton, Notice, PinnedActions, SheetHeader } from '@/components/ui';
import { ModalPanel } from '@/components/ui/primitives';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { Dialog } from '@/components/ui/overlay';
import type { Html5Qrcode } from 'html5-qrcode';
import { parseEip681 } from '@/lib/eip681';
import { validateEvmAddress } from '@/lib/txValidation';
import { toast } from '@/components/ui/use-toast';
import type { Locale } from '@/lib/locale';
import type { Interface } from '@/theme/interface';

const WORDING = {
  en: 'This code is not a wallet address',
  es: 'Este código no es una dirección de monedero',
  ar: 'هذا الرمز ليس عنوان محفظة',
  fr: 'Ce code n’est pas une adresse de portefeuille',
  de: 'Dieser Code ist keine Wallet-Adresse',
  pt: 'Este código não é um endereço de carteira',
  it: 'Questo codice non è un indirizzo del portafoglio',
  hi: 'यह कोड वॉलेट का पता नहीं है',
  ja: 'このコードはウォレットアドレスではありません',
  ko: '이 코드는 지갑 주소가 아닙니다',
} satisfies Record<Locale, string>;

export function useWalletQrReader(onScan: (data: string) => void, onClose: () => void) {
  const { locale } = useLocale();
  return useCallback(
    (data: string): boolean => {
      try {
        const parsed = parseEip681(data);
        if (!parsed) throw new Error();
        validateEvmAddress(parsed.address);
      } catch {
        toast({ title: WORDING[locale], variant: 'warning' });
        return false;
      }
      onScan(data);
      onClose();
      return true;
    },
    [locale, onScan, onClose]
  );
}

/** Side of the scan window. */
const QR_BOX = 242;

/** Corner brackets of the scan window, drawn as strokes. */
function Brackets() {
  const arm = 'M4 36V16a12 12 0 0 1 12-12h20';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 242 242"
      className="pointer-events-none absolute inset-section text-pax-primary"
      fill="none"
      stroke="currentColor"
      strokeWidth={4}
      strokeLinecap="round"
    >
      <path d={arm} />
      <path d={arm} transform="rotate(90 121 121)" />
      <path d={arm} transform="rotate(180 121 121)" />
      <path d={arm} transform="rotate(270 121 121)" />
    </svg>
  );
}

interface QrScannerProps {
  open: boolean;
  onClose: () => void;
  onScan: (data: string) => void;
  /** The desktop shows the scanner as a 420 dialog with a 372 camera; a phone as a page sheet. */
  presentation?: Interface;
}

/** Close control of the scanner: a 32 disc inside a 44 target. */
function CloseDisc({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <IconButton label={label} onClick={onClose} className="text-pax-primary">
      <span
        aria-hidden="true"
        className="flex size-close-disc items-center justify-center rounded-full bg-pax-raised-control"
      >
        <X className="size-4" />
      </span>
    </IconButton>
  );
}

export function QrScanner({ open, onClose, onScan, presentation = 'phone' }: QrScannerProps) {
  const { p, t } = useLocale();
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lifecycle = useRef<Promise<void>>(Promise.resolve());
  const session = useRef(0);
  const [error, setError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [restartToken, setRestartToken] = useState(0);
  const hasScannedRef = useRef(false);

  const read = useWalletQrReader(onScan, onClose);
  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  }, [read]);

  const stopScanner = useCallback(async (scanner = scannerRef.current) => {
    if (!scanner) return;
    try {
      const state = scanner.getState();
      if (state === 2 || state === 3) await scanner.stop();
      scanner.clear();
    } catch {
      // A pending camera start is stopped by its own completion handler.
    } finally {
      if (scannerRef.current === scanner) scannerRef.current = null;
    }
  }, []);

  useEffect(() => {
    session.current += 1;
    hasScannedRef.current = false;
    setError('');
    if (!open) {
      void stopScanner();
      return;
    }
    let cancelled = false;
    const startScanner = async () => {
      await stopScanner();
      if (cancelled) return;
      let scanner: Html5Qrcode | null = null;
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled || !document.getElementById('qr-scanner-region')) return;
        scanner = new Html5Qrcode('qr-scanner-region', { verbose: false });
        scannerRef.current = scanner;
        const camera = scanner;
        await camera.start(
          { facingMode },
          {
            fps: 15,
            qrbox: (width: number, height: number) => {
              const side = Math.floor(Math.min(QR_BOX, width, height));
              return { width: side, height: side };
            },
            disableFlip: false,
          },
          (decodedText: string) => {
            if (cancelled || hasScannedRef.current) return;
            if (!readRef.current(decodedText)) return;
            hasScannedRef.current = true;
            void stopScanner(camera);
          },
          () => {}
        );
        if (cancelled) await stopScanner(camera);
      } catch (problem: unknown) {
        if (scanner) await stopScanner(scanner);
        if (cancelled) return;
        const message =
          problem instanceof Error ? `${problem.name} ${problem.message}` : String(problem);
        setError(
          /NotFoundError|no camera|not supported|not defined/i.test(message)
            ? p.cameraMissing
            : p.cameraDenied
        );
      }
    };
    const timer = window.setTimeout(() => {
      lifecycle.current = lifecycle.current.then(startScanner);
    }, 150);
    return () => {
      cancelled = true;
      session.current += 1;
      window.clearTimeout(timer);
      void stopScanner();
    };
  }, [open, facingMode, restartToken, stopScanner, p.cameraDenied, p.cameraMissing]);

  const handleFlipCamera = () => {
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleRetry = () => {
    setError('');
    hasScannedRef.current = false;
    setRestartToken((value) => value + 1);
  };

  const handleFileImport = useCallback(() => {
    const currentSession = session.current;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || currentSession !== session.current || hasScannedRef.current) return;
      let scanner: Html5Qrcode | null = null;
      try {
        await lifecycle.current;
        await stopScanner();
        const { Html5Qrcode } = await import('html5-qrcode');
        if (currentSession !== session.current || hasScannedRef.current) return;
        scanner = new Html5Qrcode('qr-file-scan', { verbose: false });
        const result = await scanner.scanFile(file, false);
        if (currentSession !== session.current || hasScannedRef.current) return;
        hasScannedRef.current = readRef.current(result);
      } catch {
        if (currentSession === session.current) {
          readRef.current('');
        }
      } finally {
        scanner?.clear();
        if (currentSession === session.current && !hasScannedRef.current) {
          setRestartToken((value) => value + 1);
        }
      }
    };
    input.click();
  }, [stopScanner]);

  if (!open) return null;

  const notice = error ? (
    <Notice
      tone={error === p.qrNotFound ? 'warning' : 'error'}
      title={error === p.cameraDenied || error === p.cameraMissing ? p.scanQr : undefined}
      className="w-full"
      action={
        error === p.cameraMissing ? undefined : { label: t.common.retry, onClick: handleRetry }
      }
    >
      {error}
    </Notice>
  ) : (
    <p className={cn('text-center text-pax-secondary', TYPE.callout)}>{p.scanInstruction}</p>
  );
  const camera = (
    <div className="relative w-full overflow-hidden rounded-16 bg-pax-raised-card">
      <div id="qr-scanner-region" className="aspect-square w-full" />
      <Brackets />
    </div>
  );
  const flip = (
    <IconButton label={p.switchCamera} onClick={handleFlipCamera}>
      <SwitchCamera aria-hidden="true" />
    </IconButton>
  );

  if (presentation === 'desktop') {
    return (
      <Dialog
        open
        onClose={onClose}
        title={p.scanQr}
        width={420}
        labels={{ close: t.common.close, back: t.common.back }}
        footer={
          <Button variant="secondary" size="block" onClick={handleFileImport}>
            {t.send.chooseImage}
          </Button>
        }
      >
        <div data-scanner="desktop" className="flex flex-col items-center gap-4">
          <div id="qr-file-scan" className="hidden" />
          {camera}
          <div className="flex w-full items-start gap-2">
            <div className="min-w-0 flex-1">{notice}</div>
            {flip}
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <ModalPanel
      onDismiss={onClose}
      aria-label={p.scanQr}
      tabIndex={-1}
      className="pax-scanner fixed inset-0 z-page-sheet mx-auto flex max-w-column flex-col overflow-hidden bg-pax-raised-sheet pt-[var(--safe-area-top)] outline-hidden"
    >
      {/* Hidden container for file-based QR scanning */}
      <div id="qr-file-scan" className="hidden" />
      <SheetHeader
        title={p.scanQr}
        leading={<CloseDisc label={t.send.closeScanner} onClose={onClose} />}
        trailing={flip}
      />
      <div
        data-scanner="phone"
        className="flex flex-1 flex-col items-center justify-center gap-4 px-4"
      >
        <div className="w-full max-w-sm">{camera}</div>
        <div className="w-full max-w-sm">{notice}</div>
      </div>
      <div className="pb-[var(--safe-area-bottom)]">
        <PinnedActions variant="inline">
          <Button variant="secondary" size="block" onClick={handleFileImport}>
            {t.send.chooseImage}
          </Button>
        </PinnedActions>
      </div>
    </ModalPanel>
  );
}
