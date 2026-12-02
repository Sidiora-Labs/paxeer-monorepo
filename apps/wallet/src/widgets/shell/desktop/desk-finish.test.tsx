// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { WalletProvider } from '@/wallet/WalletProvider';
import '@/widgets/accounts/shell-route';
import '@/widgets/receive/shell-route';
import type { ShellCore } from '../context';
import { ShellProvider } from '../ShellProvider';
import { useShellCore } from '../useShell';
import { useDesktopCopy, type DesktopCopy } from './copy';
import { focusDesktopFrame } from './DesktopFrame';
import { DesktopOverlayHost } from './DesktopOverlayHost';
import { FOOTER_LINK, HEADER_CIRCLE, HEADER_PILL } from './styles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let shell: ShellCore;
let locale: ReturnType<typeof useLocale>;
let copy: DesktopCopy;
let preferences: ReturnType<typeof preferencesRepository.read>;

function Probe() {
  const core = useShellCore();
  const language = useLocale();
  const wording = useDesktopCopy();
  useLayoutEffect(() => {
    shell = core;
    locale = language;
    copy = wording;
  });
  return null;
}

async function run(action: () => void) {
  await act(async () => action());
}

async function mount() {
  await act(async () => {
    root.render(
      <LocaleProvider>
        <WalletProvider config={null} identity={null}>
          <ShellProvider interface="desktop">
            <Probe />
            <DesktopOverlayHost />
          </ShellProvider>
        </WalletProvider>
      </LocaleProvider>
    );
  });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/');
  document.documentElement.setAttribute('data-interface', 'desktop');
  document.documentElement.setAttribute('data-motion', 'reduced');
  document.documentElement.setAttribute('data-input', 'keyboard');
  preferences = preferencesRepository.read();
  preferencesRepository.write({ ...preferences, language: 'en' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  preferencesRepository.write(preferences);
  document.documentElement.removeAttribute('data-motion');
  document.documentElement.removeAttribute('data-input');
});

async function desktopRouteDialogUsesTheSelectedLanguageForItsControls() {
  await mount();
  await run(() => locale.setLocale('es'));
  await run(() => shell.openSheet({ name: 'receive' }));
  const panel = document.querySelector<HTMLElement>('[data-overlay="dialog"]')!;
  expect(panel).not.toBeNull();
  expect(locale.t.common.close).not.toBe('Close');
  expect(panel.querySelector('[data-overlay-close]')?.getAttribute('aria-label')).toBe(
    locale.t.common.close
  );
  await run(() => shell.pushSheetPage('qr/125'));
  expect(panel.querySelector('[data-overlay-header] button')?.getAttribute('aria-label')).toBe(
    locale.t.common.back
  );
  expect(copy.dialog).toEqual({
    back: locale.t.common.back,
    close: locale.t.common.close,
    discardTitle: locale.t.desktop.discardTitle,
    discard: locale.t.desktop.discardAction,
    keepEditing: locale.t.desktop.discardKeep,
  });
}
test(
  desktopRouteDialogUsesTheSelectedLanguageForItsControls.name,
  desktopRouteDialogUsesTheSelectedLanguageForItsControls
);

async function desktopAddOrConnectTitleTakesFocusWithoutControlStyling() {
  await mount();
  await run(() => shell.openSheet({ name: 'accounts' }, { page: 'add' }));
  const title = document.querySelector<HTMLElement>('[data-overlay="dialog"] h2')!;
  expect(title?.textContent).toBe(locale.t.settings.addOrConnect);
  expect(title.tabIndex).toBe(-1);
  expect(document.activeElement).toBe(title);
  expect(title.dataset.ui).toBe('dialog-title');
  expect(title.classList.contains('outline-none')).toBe(true);
  expect(document.querySelector('[data-accounts-add]')).not.toBeNull();
}
test(
  desktopAddOrConnectTitleTakesFocusWithoutControlStyling.name,
  desktopAddOrConnectTitleTakesFocusWithoutControlStyling
);

function desktopHeaderControlsRestWithoutAStrokeOrFillAndUseTokenRadii() {
  for (const style of [HEADER_PILL, HEADER_CIRCLE]) {
    const classes = style.split(/\s+/);
    expect(classes.some((value) => value.startsWith('bg-') || value.startsWith('shadow-'))).toBe(
      false
    );
    expect(classes).toContain('hover:bg-pax-state-hover');
  }
  expect(HEADER_PILL.split(/\s+/)).toContain('h-hit');
  expect(HEADER_CIRCLE.split(/\s+/)).toContain('size-hit');
  expect(FOOTER_LINK.split(/\s+/)).toContain('rounded-control');
}
test(
  desktopHeaderControlsRestWithoutAStrokeOrFillAndUseTokenRadii.name,
  desktopHeaderControlsRestWithoutAStrokeOrFillAndUseTokenRadii
);

function desktopFrameDoesNotRestoreFocusIntoACoveredOrDisabledControl() {
  const title = document.createElement('h2');
  title.tabIndex = -1;
  const frame = document.createElement('div');
  const covered = document.createElement('div');
  const old = document.createElement('input');
  covered.hidden = true;
  covered.appendChild(old);
  const field = document.createElement('input');
  field.setAttribute('aria-label', 'Name');
  frame.append(covered, field);
  container.append(title, frame);
  focusDesktopFrame(frame, title, old);
  expect(document.activeElement).toBe(field);
  covered.hidden = false;
  covered.setAttribute('inert', '');
  focusDesktopFrame(frame, title, old);
  expect(document.activeElement).toBe(field);
  covered.removeAttribute('inert');
  old.disabled = true;
  focusDesktopFrame(frame, title, old);
  expect(document.activeElement).toBe(field);
}
test(
  desktopFrameDoesNotRestoreFocusIntoACoveredOrDisabledControl.name,
  desktopFrameDoesNotRestoreFocusIntoACoveredOrDisabledControl
);
