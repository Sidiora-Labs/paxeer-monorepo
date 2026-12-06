'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/providers/LocaleProvider';
import { getBrowserMessages } from '@/lib/locale/browser-messages';
import { openExternalUrl, validatedExternalUrl } from '@/lib/security/navigation';
import { Button } from '@/components/ui';
import { useFrameInfo } from '@/widgets/shell/useShell';
import { BrowserChrome, browserAddress, takeBrowserAddress } from './BrowserChrome';
import { StreamCanvas } from './StreamCanvas';
import { useBrowserSession } from './useBrowserSession';

export function BrowserWidget({ initialAddress, visible }: {
  initialAddress?: string;
  visible?: boolean;
} = {}) {
  const { locale } = useLocale();
  const words = getBrowserMessages(locale);
  const frame = useFrameInfo();
  const session = useBrowserSession({ visible: visible ?? frame?.isTop ?? true });
  const [address] = useState(() => initialAddress ?? takeBrowserAddress() ?? '');
  const attempted = useRef(false);
  useEffect(() => {
    if (attempted.current || !address || !session.available || !session.ready || session.paused) return;
    // The canvas ref is installed by the child before this effect starts the session.
    attempted.current = true;
    void session.start(address);
  }, [address, session.available, session.ready, session.paused, session.start]);
  const go = (value: string) => {
    const url = browserAddress(value) ?? value.trim();
    if (session.phase === 'open') session.send({ type: 'nav', action: 'go', url });
    else void session.start(url);
  };
  return <section aria-label={words.title} className="mx-auto w-full max-w-6xl space-y-3 p-gutter">
    <h1 className="text-xl font-semibold text-pax-text">{words.title}</h1>
    <BrowserChrome words={words} state={session.state} initialAddress={address} connected={session.phase === 'open'}
      busy={session.phase === 'starting'} paused={session.paused} available={session.available}
      onGo={go} onInput={session.send} onClose={() => { void session.close(); }} />
    <div aria-live="polite" className="space-y-2 text-sm text-pax-secondary">
      {!session.available ? <>
        <p>{words.unavailable}</p>
        {validatedExternalUrl(address) && <Button onClick={() => openExternalUrl(address)}>
          {words.openOutside}
        </Button>}
      </>
        : session.phase === 'idle' ? <p>{words.start}</p>
          : session.phase === 'starting' ? <p>{words.starting}</p>
            : session.phase === 'closed' ? <p>{words.closed}</p>
              : !session.hasFrame || session.state?.loading ? <p>{words.waiting}</p> : null}
      {session.paused && session.available && <p role="status">{words.paused}</p>}
      {session.pairingOrigin && <p>{words.pairing} <bdi dir="ltr">{session.pairingOrigin}</bdi></p>}
    </div>
    {session.problem && <p role="alert" className="text-sm text-pax-danger">{words[session.problem]}</p>}
    <StreamCanvas words={words} paused={session.paused} connected={session.phase === 'open'}
      setCanvas={session.setCanvas} onInput={session.send} onResize={session.resize} />
  </section>;
}

export default BrowserWidget;
