'use client';

/**
 * The layers above the desktop page: a sheet presented as a dialog or alertdialog (its pages
 * are the dialog's pages, with a back control), a sheet presented as a popover at its anchor,
 * and the shell's discard prompt. The overlay kit does the layer work (portal, scrim, focus
 * trap and return, Escape, the page made inert); this host maps the shell location onto it.
 *
 * Closing: a dialog that starts at its sheet's root closes the sheet (a dirty sheet asks first,
 * through the shell's discard prompt); a dialog above other frames of its sheet pops. While a
 * flow holds the shell (`holds`), a route dialog cannot be closed by Escape, the scrim or its
 * close control.
 *
 * A route of the alertdialog form (a review the view answers itself, with Cancel and Confirm in
 * its pinned row) is drawn as `role="alertdialog"`: no close control, no scrim close, focus on
 * the first button of the view's pinned row; Escape cancels unless a flow holds the shell.
 */
import { useId, useLayoutEffect, useRef, type RefObject } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { IconButton } from '@/components/ui/controls';
import { firstField } from '@/components/ui/overlay/layers';
import { AlertDialog, Popover } from '@/components/ui/overlay';
import { ModalLayer } from '@/components/ui/overlay/ModalLayer';
import { OVERLAY } from '@/components/ui/overlay/styles';
import type { ShellFrame } from '../navigator';
import { useShellChrome, useShellCore } from '../useShell';
import { desktopAnchor } from './anchors';
import { routeTitle, useDesktopCopy } from './copy';
import { DesktopFrame, focusDesktopFrame } from './DesktopFrame';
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
      <h2
        id={titleId}
        ref={titleRef}
        tabIndex={-1}
        data-ui="dialog-title"
        className={`px-6 pb-4 ${OVERLAY.alertTitle}`}
      >
        {p.title}
      </h2>
      <div className={OVERLAY.dialogBody}>
        <ModalFrames modal={modal} titleRef={titleRef} />
      </div>
    </ModalLayer>
  );
}

function RouteDialog(p: {
  modal: DesktopModal;
  title: string;
  held: boolean;
  onBack(): void;
  onDismiss(): void;
}) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const copy = useDesktopCopy();
  return (
    <ModalLayer
      open
      role="dialog"
      dismissOnScrim={!p.held}
      onDismiss={p.onDismiss}
      labelledBy={titleId}
      widthClass={OVERLAY.dialogWidth[p.modal.width]}
      fallbackFocus={titleRef}
      initialFocus={() => (body.current ? firstField(body.current) : null) ?? titleRef.current}
      data-overlay="dialog"
    >
      <div className={OVERLAY.dialogHeader} data-overlay-header="">
        {p.modal.canGoBack ? (
          <IconButton
            label={copy.dialog.back}
            onClick={p.onBack}
            disabled={p.held}
            className={OVERLAY.dialogHeaderControl}
          >
            <ChevronLeft aria-hidden="true" />
          </IconButton>
        ) : null}
        <h2
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          data-ui="dialog-title"
          className={OVERLAY.dialogTitle}
        >
          {p.title}
        </h2>
        <IconButton
          label={copy.dialog.close}
          onClick={p.onDismiss}
          disabled={p.held}
          className={`${OVERLAY.dialogHeaderControl} ${OVERLAY.dialogClose}`}
          data-overlay-close=""
        >
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div ref={body} className={OVERLAY.dialogBody} data-overlay-body="">
        <ModalFrames modal={p.modal} titleRef={titleRef} />
      </div>
    </ModalLayer>
  );
}

function ModalFrames({
  modal,
  titleRef,
}: {
  modal: DesktopModal;
  titleRef?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<readonly ShellFrame[]>(modal.frames);
  const focused = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    const body = ref.current;
    if (!body || !titleRef || previous.current.at(-1)?.id === modal.frame.id) return;
    const returning = previous.current.some((frame) => frame.id === modal.frame.id);
    const saved = returning ? focused.current.get(modal.frame.id) : null;
    const frame = body.querySelector<HTMLElement>('[data-desktop-frame]:not([hidden])');
    if (frame) focusDesktopFrame(frame, titleRef.current, saved);
    previous.current = modal.frames;
    for (const id of focused.current.keys()) {
      if (!modal.frames.some((frame) => frame.id === id)) focused.current.delete(id);
    }
  }, [modal.frame.id, modal.frames, titleRef]);
  return (
    <div
      ref={ref}
      data-shell-dialog={modal.form}
      data-shell-sheet={modal.frame.route.name}
      onFocusCapture={(event) => {
        const target = event.target;
        const frame = target.closest<HTMLElement>('[data-desktop-frame]');
        if (frame?.dataset.frameId) focused.current.set(frame.dataset.frameId, target);
      }}
    >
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

  const close = (how: 'close-sheet' | 'pop') =>
    how === 'close-sheet' ? core.closeSheet() : core.pop();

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
        <RouteDialog
          key={modal.sheetId}
          modal={modal}
          title={chrome.headers[modal.frame.id]?.title || routeTitle(modal.frame.route, copy)}
          held={held}
          onBack={() => {
            if (!held) core.pop();
          }}
          onDismiss={() => {
            if (!held) close(modal.close);
          }}
        />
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
          <div
            data-shell-popover={popover.frame.route.name}
            data-shell-sheet={popover.frame.route.name}
          >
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
        title={copy.dialog.discardTitle}
        cancelLabel={copy.dialog.keepEditing}
        actionLabel={copy.dialog.discard}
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
