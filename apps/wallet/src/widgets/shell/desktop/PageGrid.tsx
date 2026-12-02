'use client';

/**
 * The page grid of the desktop interface: a centred track of at most the grid width with the
 * desktop gutter on both sides. `wide` uses the whole track; `form` a centred column of the
 * page's form width (480 by default, 420 or 512 when the route says so); `prose` a centred
 * reading column. The top padding follows the layout (a form sits lower, under the header);
 * every page keeps 48 below its content.
 */
import type { CSSProperties, ReactNode } from 'react';
import type { DesktopLayout } from '@/domains/shell';
import type { DesktopWidth } from '../registerShellRoute';
import { DESKTOP_VAR } from './presentation';

export function columnWidth(layout: DesktopLayout, width: DesktopWidth = 480): string | undefined {
  if (layout === 'form') return DESKTOP_VAR.form[width];
  if (layout === 'prose') return DESKTOP_VAR.prose;
  return undefined;
}

export function PageGrid(p: {
  layout: DesktopLayout;
  children: ReactNode;
  width?: DesktopWidth;
}): JSX.Element {
  const track: CSSProperties = { maxWidth: DESKTOP_VAR.gridMax };
  const column: CSSProperties = { maxWidth: columnWidth(p.layout, p.width) };
  return (
    <div
      data-page-grid=""
      data-page-layout={p.layout}
      className={`mx-auto w-full min-w-0 px-gutter-desktop pb-12 ${p.layout === 'form' ? 'pt-8 lg:pt-form-top' : 'pt-8'}`}
      style={track}
    >
      <div data-page-column={p.layout} className="mx-auto w-full min-w-0" style={column}>
        {p.layout === 'prose' ? (
          <div className="mx-auto min-w-0" style={{ maxWidth: DESKTOP_VAR.measure }}>
            {p.children}
          </div>
        ) : (
          p.children
        )}
      </div>
    </div>
  );
}
