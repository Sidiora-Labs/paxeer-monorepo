'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { Html5Qrcode } from 'html5-qrcode';
import { Button, TextField } from '@/components/ui';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import { useLocale } from '@/providers/LocaleProvider';

export type PairingSource = 'paste' | 'scan' | 'deeplink';

export function pairingUri(value: string): string | null {
  const uri = value.trim();
  if (uri.length > 4096 || /\s/.test(uri)) return null;
  const match = /^wc:([a-f0-9]{64})@2\?([^#]+)$/i.exec(uri);
  if (!match) return null;
  const params = new URLSearchParams(match[2]);
  if (params.getAll('symKey').length !== 1 || !/^[a-f0-9]{64}$/i.test(params.get('symKey') ?? ''))
    return null;
  if (params.getAll('relay-protocol').length !== 1 || params.get('relay-protocol') !== 'irn')
    return null;
  return uri;
}

export function dispatchPairingUri(value: string, source: PairingSource): boolean {
  const uri = pairingUri(value);
  if (!uri) return false;
  window.dispatchEvent(new CustomEvent('paxeer:pairing-uri', { detail: { uri, source } }));
  return true;
}

export function PairDapp({ disabled = false }: { disabled?: boolean }) {
  const { locale } = useLocale();
  const words = CONNECTED_APPS_MESSAGES[locale];
  const [uri, setUri] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<'invalidUri' | 'cameraFailed' | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const cameraId = `pair-camera-${useId().replace(/:/g, '')}`;
  const inputId = useId();
  const lifecycle = useRef(Promise.resolve());

  useEffect(() => {
    if (!scanning || disabled) return;
    let cancelled = false;
    let accepted = false;
    let scanner: Html5Qrcode | undefined;
    const stop = async () => {
      if (!scanner) return;
      try {
        if (scanner.isScanning) await scanner.stop();
      } finally {
        scanner.clear();
      }
    };
    const start = async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled) return;
        scanner = new Html5Qrcode(cameraId, { verbose: false });
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (text) => {
            if (cancelled || accepted) return;
            if (!dispatchPairingUri(text, 'scan')) {
              setError('invalidUri');
              return;
            }
            accepted = true;
            setUri('');
            setError(null);
            setSubmitted(true);
            setScanning(false);
          },
          () => {}
        );
      } catch {
        if (!cancelled) {
          setError('cameraFailed');
          setScanning(false);
        }
      }
    };
    lifecycle.current = lifecycle.current.then(start);
    return () => {
      cancelled = true;
      lifecycle.current = lifecycle.current.then(stop).catch(() => {});
    };
  }, [scanning, disabled, cameraId]);

  return (
    <section aria-label={words.pair} className="flex flex-col gap-3">
      <h3 className="text-pax-primary">{words.pair}</h3>
      <p className="text-sm text-pax-secondary">{words.pairHint}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          setSubmitted(false);
          if (!dispatchPairingUri(uri, 'paste')) {
            setError('invalidUri');
            return;
          }
          setError(null);
          setUri('');
          setScanning(false);
          setSubmitted(true);
        }}
      >
        <TextField
          id={inputId}
          label={words.uri}
          value={uri}
          disabled={disabled}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => {
            setUri(event.target.value);
            setError(null);
            setSubmitted(false);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={disabled || !uri.trim()}>
            {words.pair}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              setError(null);
              setSubmitted(false);
              setScanning((value) => !value);
            }}
          >
            {scanning ? words.stopScan : words.scan}
          </Button>
        </div>
      </form>
      {scanning && !disabled && (
        <div
          id={cameraId}
          className="w-full max-w-sm overflow-hidden rounded-16"
          aria-label={words.scan}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-pax-danger">
          {words[error]}
        </p>
      )}
      {submitted && (
        <p role="status" className="text-sm text-pax-secondary">
          {words.pairSubmitted}
        </p>
      )}
    </section>
  );
}
