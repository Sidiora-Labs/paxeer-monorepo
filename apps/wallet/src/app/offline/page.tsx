import type { Metadata } from 'next';
import { WifiOff } from 'lucide-react';
import { StatusPage } from '@/components/onboarding/StatusPage';
import { en } from '@/lib/locale/messages';
import { RetryConnection } from './RetryConnection';

export const metadata: Metadata = {
  title: 'Offline - Paxeer Wallet',
};

/**
 * Service-worker fallback page: renders without providers and without network (inline glyph, no font
 * file), so it reads the English wording group directly.
 */
export default function OfflinePage() {
  const copy = en.onboarding;
  return (
    <StatusPage
      view="offline"
      role="warning"
      glyph={<WifiOff />}
      title={copy.offlineTitle}
      message={copy.offlineBody}
      action={<RetryConnection>{copy.tryAgain}</RetryConnection>}
    />
  );
}
