import Link from 'next/link';
import type { ReactNode } from 'react';
import './docs.css';

/**
 * The frame of /docs: the way back and the page. The index is the documentation's navigation, so the
 * documents' navigation column belongs to the document pages (see doc-article.tsx), not to this frame.
 */
export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="sl-documents bg-canvas">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <div className="mb-7">
          <Link
            prefetch={false}
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-text-faint transition-colors duration-fast hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path
                d="M9 2L4 7l5 5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Back to Sidiora
          </Link>
        </div>

        {children}
      </div>
    </div>
  );
}
