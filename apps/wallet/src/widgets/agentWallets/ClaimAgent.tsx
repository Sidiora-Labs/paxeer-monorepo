'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { assertAgentDid } from '@sidioralabs/paxeer-wallet-core/agents';
import { Button, TextField } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { getAgentWalletsMessages } from '@/lib/locale/agent-wallets-messages';
import { AGENT_VALIDATION_MESSAGES } from '@/lib/locale/agent-validation-messages';
import type { AgentWalletRuntime } from './AgentWalletsWidget';

class ClaimExpiredError extends Error {}

export function parseAgentClaim(code: string, now = Math.floor(Date.now() / 1000)) {
  if (code.length > 4096) throw new Error('Invalid claim code');
  const value: unknown = JSON.parse(code);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid claim code');
  const claim = value as Record<string, unknown>;
  if (
    Object.keys(claim).some((key) => !['did', 'expires', 'signature'].includes(key)) ||
    typeof claim.did !== 'string' ||
    typeof claim.expires !== 'string' ||
    !/^\d{1,12}$/.test(claim.expires) ||
    typeof claim.signature !== 'string' ||
    !/^[0-9a-f]{128}$/i.test(claim.signature)
  )
    throw new Error('Invalid claim code');
  assertAgentDid(claim.did);
  if (BigInt(claim.expires) <= BigInt(now)) throw new ClaimExpiredError('Claim expired');
  if (BigInt(claim.expires) > BigInt(now + 300)) throw new Error('Invalid claim code');
  return { did: claim.did, expires: claim.expires, signature: claim.signature };
}

export function ClaimAgent({ runtime }: { runtime: AgentWalletRuntime }) {
  const { locale } = useLocale();
  const words = getAgentWalletsMessages(locale);
  const validation = AGENT_VALIDATION_MESSAGES[locale];
  const [code, setCode] = useState('');
  const claimErrorId = useId();
  const [, revalidate] = useState(0);
  let parsedClaim: ReturnType<typeof parseAgentClaim> | undefined;
  let claimError: string | undefined;
  if (code) {
    try {
      parsedClaim = parseAgentClaim(code);
    } catch (error) {
      claimError =
        error instanceof ClaimExpiredError ? validation.claimExpired : validation.claimInvalid;
    }
  }
  const expires = parsedClaim?.expires;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(
      () => revalidate((value) => value + 1),
      Number(expires) * 1000 - Date.now()
    );
    return () => clearTimeout(timer);
  }, [expires]);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'claimed' | 'failed' | 'cameraFailed' | null>(null);
  const running = useRef(false);
  const scannerId = useId().replace(/:/g, '');
  useEffect(() => {
    if (!scanning) return;
    let disposed = false;
    let stop: (() => Promise<void>) | undefined;
    void import('html5-qrcode')
      .then(async ({ Html5Qrcode }) => {
        if (disposed) return;
        const scanner = new Html5Qrcode(scannerId);
        stop = async () => {
          if (scanner.isScanning) await scanner.stop();
          scanner.clear();
        };
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 8, qrbox: { width: 240, height: 240 } },
          (text) => {
            if (disposed) return;
            setCode(text);
            setStatus(null);
            setScanning(false);
          },
          () => {}
        );
        if (disposed) await stop();
      })
      .catch(() => {
        if (!disposed) {
          setStatus('cameraFailed');
          setScanning(false);
        }
      });
    return () => {
      disposed = true;
      void stop?.().catch(() => {});
    };
  }, [scanning, scannerId]);
  async function claim() {
    if (running.current || !runtime.isCurrent()) return;
    let parsed;
    try {
      parsed = parseAgentClaim(code);
    } catch {
      revalidate((value) => value + 1);
      return;
    }
    running.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const result = await runtime.owner.claim(parsed.did, {
        expires: parsed.expires,
        signature: parsed.signature,
      });
      if (result.did !== parsed.did || result.owner_user_id !== runtime.ownerUserId)
        throw new Error('Claim owner mismatch');
      setCode('');
      setStatus('claimed');
    } catch {
      setStatus('failed');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void claim();
      }}
    >
      <p>
        {words.ownerId}:{' '}
        <span className="break-all" dir="ltr">
          {runtime.ownerUserId}
        </span>
      </p>
      <p>{words.claimHelp}</p>
      <TextField
        label={words.claimCode}
        name="claimCode"
        value={code}
        onChange={(event) => {
          setCode(event.target.value);
          setStatus(null);
        }}
        maxLength={4096}
        disabled={busy}
        aria-invalid={claimError ? true : undefined}
        aria-describedby={claimError ? claimErrorId : undefined}
      />
      {claimError && (
        <p id={claimErrorId} role="alert" className="text-sm text-pax-danger">
          {claimError}
        </p>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={() => setScanning(!scanning)}
      >
        {scanning ? words.stopScan : words.scan}
      </Button>
      {scanning && <div id={scannerId} />}
      <Button type="submit" disabled={busy || !parsedClaim}>
        {words.claim}
      </Button>
      {status && <p role={status === 'claimed' ? 'status' : 'alert'}>{words[status]}</p>}
    </form>
  );
}
