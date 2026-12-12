import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The sign-in return page is a client component: its title is set here. */
export const metadata: Metadata = { title: 'Email sign-in' };

export default function AuthCallbackLayout({ children }: { children: ReactNode }) {
  return children;
}
