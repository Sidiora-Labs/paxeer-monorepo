import type { Metadata } from 'next';
import { WifiOff } from 'lucide-react';
import { StatusPage } from '@/components/onboarding/StatusPage';
import { FOCUS, PRESS_SCALE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { en } from '@/lib/locale/messages';
import { SHELL_URL } from '@/pwa/caching';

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
            action={
                <a
                    href={SHELL_URL}
                    className={cn(
                        'flex h-button w-full items-center justify-center rounded-full bg-pax-fill px-6 text-body font-semibold text-pax-on-fill',
                        FOCUS,
                        PRESS_SCALE,
                        'motion-reduce:transition-none'
                    )}
                >
                    {copy.tryAgain}
                </a>
            }
        />
    );
}
