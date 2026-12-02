'use client';

import Link from 'next/link';
import { UserRound } from 'lucide-react';
import { IconDisc } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { useAccountWords } from './accountPageTitle';

/**
 * Signed-out state of the account pages: disc 80, the title line and the sign-in link.
 * Kit gap 6.48: the empty state has no link action, so the primary is a Next link here.
 */
export function AccountSignedOut({ title }: { title: string }) {
  const words = useAccountWords();
  return (
    <div data-account-signed-out="" className="flex flex-col items-center px-4 pt-4 text-center">
      <IconDisc role="accent" size={80}>
        <UserRound aria-hidden="true" className="size-icon-40" />
      </IconDisc>
      <p className={`mt-6 text-pax-off-white ${TYPE.title3}`}>{title}</p>
      <Link
        href="/"
        className={`mt-6 inline-flex h-button min-w-30 items-center justify-center rounded-full bg-pax-accent px-6 text-pax-on-accent ${TYPE.button}`}
      >
        {words.signInToWallet}
      </Link>
    </div>
  );
}
