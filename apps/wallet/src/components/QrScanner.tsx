'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { ImagePlus, RotateCcw, SwitchCamera } from 'lucide-react';
import { ModalPanel } from '@/components/ui/primitives';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { useLocale } from '@/providers/LocaleProvider';

interface QrScannerProps {
  open: boolean;
  onClose: () => void;
  onScan: (data: string) => void;
}

export function QrScanner({ open, onClose, onScan }: QrScannerProps) {
  const { p, t } = useLocale();
  const scannerRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [restartToken, setRestartToken] = useState(0);
  const hasScannedRef = useRef(false);

  // Stable refs so the useEffect never restarts due to callback identity changes
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const stopScanner = useCallback(async () => {
    if (scannerRef.current) {
      try {
        const state = scannerRef.current.getState();
        if (state === 2) {
          await scannerRef.current.stop();
        }
        scannerRef.current.clear();
      } catch {
        // Scanner may already be stopped
      }
      scannerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopScanner();
      hasScannedRef.current = false;
      setError('');
      return;
    }

    let cancelled = false;

    const startScanner = async () => {
      const { Html5Qrcode } = await import('html5-qrcode');

      if (cancelled) return;

      await stopScanner();

      const elementId = 'qr-scanner-region';
      if (!document.getElementById(elementId)) return;

      const scanner = new Html5Qrcode(elementId, { verbose: false });
      scannerRef.current = scanner;

      try {
        await scanner.start(
          { facingMode },
          {
            fps: 15,
            qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
              const side = Math.min(viewfinderWidth, viewfinderHeight) * 0.7;
              return { width: Math.floor(side), height: Math.floor(side) };
            },
            disableFlip: false,
          },
          (decodedText: string) => {
            if (hasScannedRef.current) return;
            hasScannedRef.current = true;
            onScanRef.current(decodedText);
            onCloseRef.current();
          },
          () => {
            // QR code not found in frame
          }
        );
        setError('');
      } catch (err: any) {
        if (!cancelled) {
          const msg = typeof err === 'string' ? err : err?.message || 'Camera access denied';
          if (msg.includes('NotAllowedError') || msg.includes('Permission')) {
            setError(p.cameraDenied);
          } else if (msg.includes('NotFoundError') || msg.includes('no camera')) {
            setError(p.cameraMissing);
          } else {
            setError(msg);
          }
        }
      }
    };

    const timer = setTimeout(startScanner, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      stopScanner();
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

  const handleFileImport = useCallback(async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        const scanner = new Html5Qrcode('qr-file-scan', { verbose: false });
        const result = await scanner.scanFile(file, /* showImage= */ false);
        onScanRef.current(result);
        onCloseRef.current();
      } catch {
        setError(p.qrNotFound);
      }
    };
    input.click();
  }, [p.qrNotFound]);

  if (!open) return null;

  return (
    <ModalPanel
      onDismiss={onClose}
      aria-label={p.scanQr}
      tabIndex={-1}
      className="pax-scanner fixed inset-0 z-[60] bg-pax-bg flex flex-col outline-hidden"
    >
      {/* Hidden container for file-based QR scanning */}
      <div id="qr-file-scan" className="hidden" />

      {/* Header */}
      <div className="relative z-10 flex flex-wrap gap-2 items-center justify-between px-4 pt-4 safe-area-pt">
        <button
          onClick={onClose}
          aria-label={t.common.close}
          className="p-2.5 rounded-full bg-pax-control backdrop-blur-xs press-scale"
        >
          <SvgIcon name="x" className="w-5 h-5" />
        </button>
        <h2 className="text-sm font-semibold text-pax-light">{p.scanQr}</h2>
        <div className="flex gap-2">
          <button
            onClick={handleFileImport}
            aria-label={p.importQr}
            className="p-2.5 rounded-full bg-pax-control backdrop-blur-xs press-scale"
          >
            <ImagePlus className="w-5 h-5 text-pax-light" />
          </button>
          <button
            onClick={handleFlipCamera}
            aria-label={p.switchCamera}
            className="p-2.5 rounded-full bg-pax-control backdrop-blur-xs press-scale"
          >
            <SwitchCamera className="w-5 h-5 text-pax-light" />
          </button>
        </div>
      </div>

      {/* Scanner viewport */}
      <div className="flex-1 flex items-center justify-center" ref={containerRef}>
        <div className="relative w-full max-w-sm mx-4">
          <div id="qr-scanner-region" className="rounded-2xl" />
        </div>
      </div>

      {/* Instructions / Error */}
      <div className="px-6 pb-8 safe-area-pb text-center">
        {error ? (
          <div className="bg-pax-error-muted rounded-xl px-4 py-3 wallet-space-y-2">
            <p className="text-xs text-pax-error">{error}</p>
            <button
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 text-xs text-pax-light hover:text-pax-light"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t.common.retry}
            </button>
          </div>
        ) : (
          <p className="text-xs text-pax-muted">{p.scanInstruction}</p>
        )}
      </div>
    </ModalPanel>
  );
}
