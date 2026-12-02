'use client';

/**
 * The layers above the desktop page: a sheet presented as a dialog or alertdialog (its pages
 * are the dialog's pages, with a back control), a sheet presented as a popover at its anchor,
 * and the shell's discard prompt. The overlay kit does the layer work (portal, scrim, focus
 * trap and return, Escape, the page made inert); this host maps the shell location onto it.
 *
 * Closing: a dialog that starts at its sheet's root closes the sheet (a dirty sheet asks first,
 * through the shell's discard prompt); a dialog above other frames of its sheet pops. While a
 * flow holds the shell (`holds`), an alertdialog cannot be closed by Escape, the scrim or its
 * close control.
 *
 * A route of the alertdialog form (a review the view answers itself, with Cancel and Confirm in
 * its pinned row) is drawn as `role="alertdialog"`: no close control, no scrim close, focus on
 * the first button of the view's pinned row; Escape cancels unless a flow holds the shell.
 */
import { useId, useRef } from 'react';
import { AlertDialog, Dialog, Popover } from '@/components/ui/overlay';
import { ModalLayer } from '@/components/ui/overlay/ModalLayer';
import { OVERLAY } from '@/components/ui/overlay/styles';
import type { ShellFrame } from '../navigator';
import { useShellChrome, useShellCore } from '../useShell';
import { desktopAnchor } from './anchors';
import { routeTitle, useDesktopCopy } from './copy';
import { DesktopFrame } from './DesktopFrame';
import { DESKTOP_MEASURE, type DesktopModal, type DesktopScene } from './presentation';
import { useDesktopScene } from './useDesktopScene';

/** First focus of a route alertdialog: the first button of the view's pinned row, else of the panel. */
export function alertFocus(panel: HTMLElement): HTMLElement | null {
  return (
    panel.querySelector<HTMLElement>('[data-shell-pinned] button:not([disabled])') ??
    panel.querySelector<HTMLElement>('button:not([disabled])')
  );
}

function RouteAlertDialog(p: { modal: DesktopModal; title: string; onDismiss(): void }) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { modal } = p;
  return (
    <ModalLayer
      open
      role="alertdialog"
      dismissOnScrim={false}
      onDismiss={p.onDismiss}
      labelledBy={titleId}
      widthClass={OVERLAY.dialogWidth[modal.width]}
      panelClassName="pt-6"
      fallbackFocus={titleRef}
      initialFocus={alertFocus}
      data-overlay="alertdialog"
    >
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className={`px-6 pb-4 ${OVERLAY.alertTitle}`}>
        {p.title}
      </h2>
      <div className={OVERLAY.dialogBody}>
        <ModalFrames modal={modal} />
      </div>
    </ModalLayer>
  );
}

function ModalFrames({ modal }: { modal: DesktopModal }) {
  return (
    <div data-shell-dialog={modal.form} data-shell-sheet={modal.frame.route.name}>
      {modal.frames.map((frame: ShellFrame, index) => (
        <DesktopFrame
          key={frame.id}
          frame={frame}
          kind={frame.id === modal.sheetId ? 'sheet-root' : 'sheet-page'}
          isTop={index === modal.frames.length - 1}
          sheetId={modal.sheetId}
          shown={index === modal.frames.length - 1}
        />
      ))}
    </div>
  );
}

export function DesktopOverlayLayers({ scene }: { scene: DesktopScene }): JSX.Element | null {
  const core = useShellCore();
  const chrome = useShellChrome();
  const copy = useDesktopCopy();
  const { modal, popover } = scene;
  const held = core.holds.length > 0;

  const close = (how: 'close-sheet' | 'pop') => (how === 'close-sheet' ? core.closeSheet() : core.pop());

  const popoverAnchor = popover ? desktopAnchor(popover.anchor) : null;

  return (
    <>
      {modal && modal.form === 'alertdialog' ? (
        <RouteAlertDialog
          modal={modal}
          title={chrome.headers[modal.frame.id]?.title || routeTitle(modal.frame.route, copy)}
          onDismiss={() => {
            if (!held) close(modal.close);
          }}
        />
      ) : modal ? (
        <Dialog
          open
          title={chrome.headers[modal.frame.id]?.title || routeTitle(modal.frame.route, copy)}
          width={modal.width}
          onBack={modal.canGoBack ? () => core.pop() : undefined}
          onClose={() => close(modal.close)}
        >
          <ModalFrames modal={modal} />
        </Dialog>
      ) : null}
      {popover && popoverAnchor ? (
        <Popover
          open
          anchor={popoverAnchor}
          width={DESKTOP_MEASURE.popover}
          align="end"
          label={chrome.headers[popover.frame.id]?.title || routeTitle(popover.frame.route, copy)}
          onClose={() => close(popover.close)}
        >
          <div data-shell-popover={popover.frame.route.name} data-shell-sheet={popover.frame.route.name}>
            <DesktopFrame
              frame={popover.frame}
              kind={popover.kind}
              isTop
              sheetId={popover.sheetId}
              shown
            />
          </div>
        </Popover>
      ) : null}
      <AlertDialog
        open={scene.discard}
        title={copy.desktop.discardTitle}
        cancelLabel={copy.desktop.discardKeep}
        actionLabel={copy.desktop.discardAction}
        tone="destructive"
        onAction={() => core.resolveDiscard(true)}
        onClose={() => core.resolveDiscard(false)}
      >
        <p>{copy.desktop.discardBody}</p>
      </AlertDialog>
    </>
  );
}

export function DesktopOverlayHost(): JSX.Element | null {
  const scene = useDesktopScene();
  return <DesktopOverlayLayers scene={scene} />;
}
