'use client';

/**
 * The desktop interface of the shell: skip link, header, the page bar slot, `main` with the
 * page region on the page grid, footer; above them the overlay host (dialogs, popovers, the
 * discard prompt), the toast stack, the command palette and the What's New dialog. It shows
 * the same shell location as the phone layout (the same frames, the same views, through
 * `FrameContent presentation="bare"`); it never mounts a provider of its own.
 */
import dynamic from 'next/dynamic';
// Installs the palette's one shortcut listener before its chunk loads (keys pressed early are queued).
import '@/widgets/shell/desktop/palette/registry';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import { WhatsNewModal } from '../kit';
import { useDesktopCopy } from './copy';
import { DesktopOverlayLayers } from './DesktopOverlayHost';
import { DesktopPageRegion } from './DesktopPageRegion';
import { PageBarSlot } from './PageBar';
import { DESKTOP_VAR } from './presentation';
import { FOCUS } from './styles';
import { ToastStack } from './ToastStack';
import { useDesktopScene } from './useDesktopScene';

const CommandPalette = dynamic(() => import('./palette/CommandPalette'), { ssr: false });

/** Id of the main landmark (the skip link's target). */
export const MAIN_ID = 'shell-main';

export default function DesktopShellLayout(): JSX.Element {
  const copy = useDesktopCopy();
  const scene = useDesktopScene();
  return (
    <div
      data-shell-root=""
      data-shell-interface="desktop"
      data-shell-desktop=""
      data-shell-page-route={scene.page.frame.route.name}
      className="flex min-h-dvh w-full min-w-0 flex-col bg-pax-page text-pax-primary"
    >
      <a
        href={`#${MAIN_ID}`}
        data-skip-link=""
        className={`sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:inline-flex focus:h-hit focus:items-center focus:rounded-full focus:bg-pax-fill focus:px-5 focus:text-callout focus:font-semibold focus:text-pax-on-fill ${FOCUS}`}
        style={{ zIndex: DESKTOP_VAR.zToast }}
      >
        {copy.desktop.skipToContent}
      </a>
      <DesktopHeader variant="full" />
      <PageBarSlot />
      <main
        id={MAIN_ID}
        tabIndex={-1}
        data-shell-main=""
        data-ui="page-landmark"
        className="w-full min-w-0 flex-1 outline-none"
      >
        <DesktopPageRegion scene={scene} />
      </main>
      <DesktopFooter variant="full" />
      <DesktopOverlayLayers scene={scene} />
      <ToastStack />
      <CommandPalette />
      <WhatsNewModal />
    </div>
  );
}
