import type { Metadata } from 'next';
import { Search } from 'lucide-react';
import { Button } from '@/ui/primitives';

export const metadata: Metadata = { title: 'Page not found' };

/**
 * A server component so the page can name itself. The panel repeats the markup of the panel
 * EmptyState: its icon prop takes a component, which cannot cross into a client component.
 */
export default function NotFound() {
  return (
    <div className="mx-auto w-full max-w-120 px-4 py-4">
      <div className="flex w-full min-w-0 flex-col items-center justify-center gap-3 p-8 text-center">
        <Search aria-hidden="true" className="size-6 text-text-faint" />
        <div className="flex flex-col gap-1">
          <h1 className="text-[length:var(--sl-text-card-title)] leading-[var(--sl-leading-md)] font-semibold text-text">Page not found</h1>
          <p className="max-w-96 text-sm text-text-muted">We couldn&apos;t find that page</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="secondary" href="/">Go home</Button>
        </div>
      </div>
    </div>
  );
}
