'use client';

/**
 * The four destinations of the desktop header. Inside the shell a link switches the tab (the
 * current one carries `aria-current="page"` and the underline); outside it the links lead into
 * the wallet at that destination. While a page that is no tab page is shown (Settings and every
 * other sheet drawn as a page) the return tab stays current without naming it as the page.
 */
import { useContext, useMemo, type MouseEvent } from 'react';
import { serializeRoute } from '@/domains/shell';
import { ShellCoreContext } from '@/widgets/shell/context';
import { presentLocation } from '@/widgets/shell/desktop/presentation';
import { desktopPresentation } from '@/widgets/shell/registerShellRoute';
import { useDesktopCopy, type DesktopCopy } from '@/widgets/shell/desktop/copy';
import { FOCUS } from '@/widgets/shell/desktop/styles';
import { TAB_ITEMS, useTabNavigation } from './items';

/** The link's text from the catalogue key of its tab (`nav.<key>`). */
function labelOf(labelKey: string, copy: DesktopCopy): string {
  const key = labelKey.replace(/^nav\./, '') as keyof DesktopCopy['nav'];
  const text = copy.nav[key];
  return typeof text === 'string' ? text : labelKey;
}

export function PageLinks(): JSX.Element | null {
  const core = useContext(ShellCoreContext);
  const copy = useDesktopCopy();
  const navigateTab = useTabNavigation();
  const location = core?.location ?? null;
  const current = useMemo(() => {
    if (!location) return null;
    return presentLocation(location, desktopPresentation).page.origin === 'sheet' ? 'true' : 'page';
  }, [location]);
  return (
    <nav aria-label={copy.desktop.pages} data-page-links="" className="shrink-0">
      <ul className="flex flex-nowrap items-stretch gap-1">
        {TAB_ITEMS.map(({ route, labelKey }) => {
          const isCurrent = route === location?.tab;
          const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
            if (
              !core ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey ||
              event.button !== 0
            )
              return;
            event.preventDefault();
            navigateTab(route);
          };
          return (
            <li key={route} className="flex">
              <a
                href={serializeRoute({ name: route })}
                onClick={onClick}
                aria-current={isCurrent ? (current ?? undefined) : undefined}
                data-page-link={route}
                data-current={isCurrent ? '' : undefined}
                className={`relative flex h-hit items-center whitespace-nowrap rounded-control px-3 text-callout font-medium transition-colors duration-fast ease-standard ${
                  isCurrent ? 'text-pax-primary' : 'text-pax-secondary hover:text-pax-primary'
                } ${FOCUS}`}
              >
                {labelOf(labelKey, copy)}
                <span
                  aria-hidden="true"
                  data-page-link-underline=""
                  className={
                    isCurrent
                      ? 'absolute inset-x-3 bottom-0.5 h-underline rounded-full bg-pax-action-text'
                      : 'hidden'
                  }
                />
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
