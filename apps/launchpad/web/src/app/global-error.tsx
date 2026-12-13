'use client';

import { useEffect } from 'react';
import { clientCrash } from '@/core/app-foundation/client-crash';

// This document replaces the root layout. It cannot assume its fonts, CSS or providers loaded.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { clientCrash(error, 'global'); }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#0b0b0e', color: '#f5f5f7', fontFamily: 'Manrope, system-ui, sans-serif' }}>
        <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 20, boxSizing: 'border-box' }}>
          <section role="alert" style={{ maxWidth: 360, textAlign: 'center' }}>
            <h1 style={{ fontSize: 32, letterSpacing: '-0.05em', color: '#44e8c8', margin: 0 }}>incipio</h1>
            <p style={{ margin: '16px 0 28px', lineHeight: 1.5 }}>We couldn’t load this page.</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{ border: 0, borderRadius: 10, background: '#44e8c8', color: '#06201b', cursor: 'pointer', font: 'inherit', fontWeight: 700, padding: '14px 24px' }}
              >
                Reload
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" style={{ background: '#19191f', color: 'inherit', textDecoration: 'none', fontWeight: 600, borderRadius: 10, padding: '14px 24px' }}>
                Home
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
