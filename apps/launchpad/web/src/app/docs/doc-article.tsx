import Link from 'next/link';
import type { ReactNode } from 'react';
import { DOC_LINKS } from './doc-links';

export type DocHref = (typeof DOC_LINKS)[number]['href'];

/**
 * A document page: the documents' navigation beside the document. From `lg` up the navigation is a
 * column; below it, a compact menu of the documents above the title. The document reads at the
 * prose measure set in docs.css.
 */
export function DocArticle({ href, children }: { href: DocHref; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
      <aside className="min-w-0 lg:w-52 lg:flex-shrink-0">
        <DocsNav current={href} />
      </aside>
      <div className="@container/legal min-w-0 flex-1">
        <article className="prose-legal">{children}</article>
      </div>
    </div>
  );
}

function DocsNav({ current }: { current: DocHref }) {
  return (
    <nav aria-label="Documentation" className="lg:sticky lg:top-[calc(var(--shell-top)+var(--sl-space-4))]">
      <p className="text-base text-text font-semibold mb-3 px-2 max-lg:px-0">
        <Link prefetch={false} href="/docs" className="inline-flex items-center hover:text-text">
          Documentation
        </Link>
      </p>
      <ul className="flex flex-wrap gap-2 lg:flex-col lg:flex-nowrap lg:gap-0.5">
        {DOC_LINKS.map(({ label, href }) => (
          <li key={href} className="max-lg:shrink-0">
            <Link
              prefetch={false}
              href={href}
              aria-current={href === current ? 'page' : undefined}
              className="flex items-center rounded-xs bg-surface-2 px-3 py-1 text-sm font-semibold text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text aria-[current=page]:bg-surface-3 aria-[current=page]:text-text max-lg:min-h-control-height-sm max-lg:whitespace-nowrap lg:rounded-pill lg:bg-transparent lg:px-2 lg:py-1.5 lg:text-xs lg:font-medium lg:hover:bg-surface-2 lg:aria-[current=page]:bg-surface-2"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * A titled part of a document. Its type and spacing come from docs.css. A list row hangs its dash marker
 * in the row's start padding, so the row's text, links and controls run as one line of prose.
 */
export function DocSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="[&_ul]:pl-0 [&_li]:relative [&_li]:ps-4 [&_li]:before:absolute [&_li]:before:start-0 [&_li]:before:content-['–'] [&_li]:before:text-text-faint [&_strong]:text-text">
        {children}
      </div>
    </section>
  );
}

/**
 * A table of a document: rows separated by hairlines, in a box of its own that scrolls sideways when
 * the table is wider than the measure, so the page never does. The box takes keyboard focus to scroll.
 */
export function DocTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sl-docs-table" role="region" aria-label={label} tabIndex={0}>
      <table>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
