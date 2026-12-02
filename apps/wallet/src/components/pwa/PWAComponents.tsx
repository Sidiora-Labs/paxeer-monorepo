'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Bell, BellOff, Download } from 'lucide-react';
import { useKeyboardInset } from '@/widgets/shell/useKeyboardInset';
import { Notice, StatusPill } from '@/components/ui/feedback';
import { useOnboardingCopy } from '@/components/onboarding/onboarding-copy';
import { IconDisc } from '@/components/ui/identity';
import { Dialog } from '@/components/ui/overlay';
import { TYPE } from '@/components/ui/kit-styles';
import { Button, ButtonPair, Sheet } from '@/components/ui/primitives';
import { ListGroup, ListRow } from '@/components/ui/rows';
import { toast } from '@/components/ui/use-toast';
import { cn } from '@/lib/cn';
import { usePWA } from '@/providers/PWAProvider';
import { useInterface } from '@/theme/interface';
import { createPortal } from 'react-dom';
import { isIosSafari } from '@/providers/PWAProvider';
import { usePwaCopy } from './copy';

// ── Prompt queue ────────────────────────────────────────────────────────────
// One prompt at a time, and only while the shell is idle: on a tab root with no sheet, no overlay,
// no open dialog and no lock screen. The first wanted prompt in PRIORITY order takes the slot and
// keeps it until it no longer wants it.

export type PromptId = 'install' | 'notifications';

const PRIORITY: readonly PromptId[] = ['install', 'notifications'];
const IDLE_POLL_MS = 1000;

interface ShellLocation {
  tab?: string;
  stacks?: Record<string, unknown[]>;
  sheets?: unknown[];
  overlay?: string | null;
}

function readShellLocation(): ShellLocation | null {
  if (typeof window === 'undefined') return null;
  const state = window.history.state as { paxportLocation?: ShellLocation } | null;
  return state?.paxportLocation ?? null;
}

/** The shell is idle: a tab root with nothing stacked or open over it (an overlay of `own` is allowed). */
export function shellIsIdle(own?: PromptId | null): boolean {
  if (typeof document === 'undefined') return false;
  const location = readShellLocation();
  if (!location) return false;
  if (location.sheets && location.sheets.length > 0) return false;
  if (location.overlay && location.overlay !== own) return false;
  const stack = location.tab ? location.stacks?.[location.tab] : undefined;
  if (stack && stack.length > 1) return false;
  if (document.querySelector('[data-view="lock"]')) return false;
  const dialogs = Array.from(document.querySelectorAll('dialog[open]'));
  if (dialogs.some((dialog) => !dialog.querySelector('[data-pwa-prompt]'))) return false;
  return true;
}

const queue = {
  wanted: new Set<PromptId>(),
  active: null as PromptId | null,
  listeners: new Set<() => void>(),
};

function emit() {
  queue.listeners.forEach((listener) => listener());
}

function evaluateQueue() {
  const before = queue.active;
  if (queue.active && !queue.wanted.has(queue.active)) queue.active = null;
  if (!queue.active && shellIsIdle()) {
    queue.active = PRIORITY.find((id) => queue.wanted.has(id)) ?? null;
  }
  if (queue.active !== before) emit();
}

function subscribeQueue(listener: () => void) {
  queue.listeners.add(listener);
  return () => {
    queue.listeners.delete(listener);
  };
}

/** Test hook: forget every wanted prompt and the active one. */
export function resetPromptQueue() {
  queue.wanted.clear();
  queue.active = null;
  emit();
}

/** Whether prompt `id` may show now; `wanted` says it would like to. */
export function usePromptQueue(id: PromptId, wanted: boolean): boolean {
  const active = useSyncExternalStore(
    subscribeQueue,
    () => queue.active,
    () => null
  );

  useEffect(() => {
    if (wanted) queue.wanted.add(id);
    else queue.wanted.delete(id);
    evaluateQueue();
    if (!wanted) return;
    const timer = window.setInterval(evaluateQueue, IDLE_POLL_MS);
    window.addEventListener('popstate', evaluateQueue);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('popstate', evaluateQueue);
    };
  }, [id, wanted]);

  useEffect(
    () => () => {
      queue.wanted.delete(id);
      evaluateQueue();
    },
    [id]
  );

  return wanted && active === id;
}

// ── Overlay history entry ───────────────────────────────────────────────────
// A prompt sheet is an overlay of the shell's current location: opening pushes a copy of the entry with
// `paxportLocation.overlay` set; closing goes back; a back gesture that leaves the entry dismisses it.

function useOverlayEntry(open: boolean, id: PromptId, onDismiss: () => void) {
  const pushed = useRef(false);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!open) return;
    const state = (window.history.state ?? {}) as {
      paxportDepth?: number;
      paxportLocation?: ShellLocation & { seq?: number };
    };
    window.history.pushState(
      {
        ...state,
        paxportDepth: (state.paxportDepth ?? 0) + 1,
        paxportLocation: { ...(state.paxportLocation ?? {}), overlay: id },
      },
      ''
    );
    pushed.current = true;
    const onPop = () => {
      if (!pushed.current) return;
      if (readShellLocation()?.overlay === id) return;
      pushed.current = false;
      dismissRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (pushed.current) {
        pushed.current = false;
        if (readShellLocation()?.overlay === id) window.history.back();
      }
    };
  }, [open, id]);
}

const isIOSDevice = () => typeof navigator !== 'undefined' && isIosSafari(navigator);

function SheetDisc({ children }: { children: React.ReactNode }) {
  // Kit gap: the sheet variant of the kit dialog draws no `icon`, so the disc sits in the body.
  return (
    <div className="flex justify-center">
      <IconDisc role="accent" size={56}>
        {children}
      </IconDisc>
    </div>
  );
}

// ── Install sheet ───────────────────────────────────────────────────────────

export function InstallSheet() {
  const { showInstallPrompt, promptInstall, dismissInstallPrompt, isStandalone } = usePWA();
  const copy = useOnboardingCopy();
  // Desktop offers installing through the footer's "Install app" link (chrome), never through this sheet.
  const desktop = useInterface() === 'desktop';
  const [running, setRunning] = useState(false);
  const wanted = !desktop && ((showInstallPrompt && !isStandalone) || running);
  const open = usePromptQueue('install', wanted);
  const dismiss = useCallback(() => {
    if (!running) dismissInstallPrompt();
  }, [running, dismissInstallPrompt]);
  useOverlayEntry(open, 'install', dismiss);

  const ios = isIOSDevice();

  const install = async () => {
    setRunning(true);
    try {
      await promptInstall();
    } finally {
      setRunning(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={dismiss}
      title={copy.installTitle}
      description={ios ? copy.installBodyIos : copy.installBody}
      closeLabel={copy.dismissInstall}
    >
      <div data-pwa-prompt="install" className="flex flex-col gap-6">
        <SheetDisc>
          <Download className="size-7" />
        </SheetDisc>
        {ios && (
          <ListGroup label={copy.installSteps}>
            <ListRow
              kind="value"
              icon={<span className={cn(TYPE.bodyStrong, 'text-pax-accent')}>1</span>}
              title={copy.installStepShare}
            />
            <ListRow
              kind="value"
              icon={<span className={cn(TYPE.bodyStrong, 'text-pax-accent')}>2</span>}
              title={copy.installStepAdd}
            />
          </ListGroup>
        )}
        <ButtonPair vertical>
          {!ios && (
            <Button
              size="block"
              onClick={() => void install()}
              loading={running}
              disabled={running}
            >
              {copy.installAction}
            </Button>
          )}
          <Button
            variant={ios ? 'secondary' : 'text'}
            size="block"
            onClick={dismiss}
            disabled={running}
            aria-label={copy.dismissInstall}
          >
            {copy.notNow}
          </Button>
        </ButtonPair>
      </div>
    </Sheet>
  );
}

// ── Notification sheet ──────────────────────────────────────────────────────

export function NotificationSheet() {
  const {
    showNotificationPrompt,
    subscribePush,
    dismissNotificationPrompt,
    notificationPermission,
  } = usePWA();
  const copy = useOnboardingCopy();
  const desktop = useInterface() === 'desktop';
  const [error, setError] = useState<string | null>(null);
  const [subscribing, setSubscribing] = useState(false);
  // Held open while subscribing or after a failed setup, even once the provider has cleared its flag.
  const held = subscribing || error !== null;
  const wanted = (showNotificationPrompt && notificationPermission === 'default') || held;
  const open = usePromptQueue('notifications', wanted);
  const dismiss = useCallback(() => {
    if (subscribing) return;
    setError(null);
    dismissNotificationPrompt();
  }, [subscribing, dismissNotificationPrompt]);
  // The phone sheet is an overlay of the shell's history entry; the desktop dialog keeps the URL.
  useOverlayEntry(open && !desktop, 'notifications', dismiss);

  const handleAllow = async () => {
    setError(null);
    setSubscribing(true);
    try {
      const subscription = await subscribePush();
      if (!subscription && Notification.permission === 'granted') {
        setError(copy.pushSetupFailed);
      } else if (subscription) {
        toast({ title: copy.notificationsOn, variant: 'success' });
      }
    } catch {
      setError(copy.pushSetupFailed);
    } finally {
      setSubscribing(false);
    }
  };

  const actions = (
    <ButtonPair vertical={!desktop}>
      {desktop && (
        <Button
          variant="secondary"
          size="block"
          onClick={dismiss}
          disabled={subscribing}
          aria-label={copy.dismissNotifications}
        >
          {copy.notNow}
        </Button>
      )}
      <Button
        size="block"
        onClick={() => void handleAllow()}
        loading={subscribing}
        disabled={subscribing}
      >
        {subscribing ? copy.notificationsEnabling : copy.notificationsEnable}
      </Button>
      {!desktop && (
        <Button
          variant="text"
          size="block"
          onClick={dismiss}
          disabled={subscribing}
          aria-label={copy.dismissNotifications}
        >
          {copy.notNow}
        </Button>
      )}
    </ButtonPair>
  );

  if (desktop) {
    return (
      <Dialog open={open} onClose={dismiss} title={copy.notificationsTitle} footer={actions}>
        <div data-pwa-prompt="notifications" className="flex flex-col gap-4">
          <p className="text-body text-pax-secondary">{copy.notificationsBody}</p>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </Dialog>
    );
  }

  return (
    <Sheet
      open={open}
      onClose={dismiss}
      title={copy.notificationsTitle}
      description={copy.notificationsBody}
      closeLabel={copy.dismissNotifications}
    >
      <div data-pwa-prompt="notifications" className="flex flex-col gap-6">
        <SheetDisc>
          <Bell className="size-7" />
        </SheetDisc>
        {error && <Notice tone="error">{error}</Notice>}
        {actions}
      </div>
    </Sheet>
  );
}

export function UpdateToast() {
  const { updateAvailable, applyUpdate } = usePWA();
  const pwaCopy = usePwaCopy();
  const desktop = useInterface() === 'desktop';
  const [footer, setFooter] = useState<Element | null>(null);
  useEffect(() => {
    if (!desktop || !updateAvailable) return;
    const locate = () =>
      setFooter(document.querySelector('[data-desktop-footer="full"] [data-footer-start]'));
    locate();
    const observer = new MutationObserver(locate);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [desktop, updateAvailable]);
  if (!updateAvailable) return null;
  const control = (
    <span
      data-pwa-update=""
      className="inline-flex flex-wrap items-center gap-2 text-caption text-pax-secondary"
      role="status"
    >
      {pwaCopy.ready}
      <Button variant="text" size="compact" onClick={applyUpdate}>
        {pwaCopy.restart}
      </Button>
    </span>
  );
  return desktop ? (
    footer && createPortal(control, footer)
  ) : (
    <div className="fixed inset-x-4 bottom-tab-clearance z-toast rounded-control bg-pax-card p-4">
      {control}
    </div>
  );
}

// ── Offline pill ────────────────────────────────────────────────────────────
// A warning status pill 8 above the highest bottom element (tab bar, pinned actions, keyboard).

const BOTTOM_ELEMENTS = [
  'nav.pax-bottom-nav:not([data-hidden])',
  '[data-shell-pinned]:not([aria-hidden="true"])',
  '[data-pinned-actions]',
].join(', ');

function measureBottomEdge(keyboard: number): number {
  let edge = keyboard;
  document.querySelectorAll<HTMLElement>(BOTTOM_ELEMENTS).forEach((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.height === 0) return;
    edge = Math.max(edge, Math.round(window.innerHeight - rect.top));
  });
  return edge;
}

export function OfflinePill() {
  const copy = useOnboardingCopy();
  // Desktop shows the state in the header's network control (chrome); the pill is the phone's.
  const desktop = useInterface() === 'desktop';
  const [offline, setOffline] = useState(false);
  const [edge, setEdge] = useState(0);
  const keyboard = useKeyboardInset();

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    setOffline(!navigator.onLine);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  useEffect(() => {
    if (!offline) return;
    const update = () => setEdge(measureBottomEdge(keyboard));
    update();
    const timer = window.setInterval(update, 500);
    window.addEventListener('resize', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', update);
    };
  }, [offline, keyboard]);

  if (!offline || desktop) return null;

  return (
    <div
      data-ui="offline-pill"
      className="pointer-events-none fixed inset-x-0 z-toast flex justify-center"
      style={{ bottom: edge > 0 ? `${edge + 8}px` : 'calc(var(--safe-area-bottom) + 8px)' }}
    >
      {/* Kit gap: the status pill has one fixed glyph per role, so it cannot draw a wifi-off glyph. */}
      <StatusPill role="warning">{copy.noConnection}</StatusPill>
    </div>
  );
}

// ── Names kept for the page that mounts these ───────────────────────────────

export const InstallBanner = InstallSheet;
export const NotificationPrompt = NotificationSheet;
export const UpdateBanner = UpdateToast;
export const OfflineIndicator = OfflinePill;

/** The floating install icon is gone; installing is offered by the install sheet only. */
export function FloatingAppIcon() {
  return null;
}

// ── Notification Toggle (inline, for use in Settings) ───────────────────────

export function NotificationToggle({ className = '' }: { className?: string }) {
  const copy = usePwaCopy();
  const { pushSupported, notificationPermission, isSubscribed, subscribePush, unsubscribePush } =
    usePWA();
  const [loading, setLoading] = useState(false);

  if (!pushSupported) {
    return (
      <div className={`flex items-center gap-2 text-xs text-pax-muted ${className}`}>
        <BellOff className="w-3.5 h-3.5 shrink-0" />
        <span>Push not supported in this browser</span>
      </div>
    );
  }

  if (notificationPermission === 'denied') {
    return (
      <div className={`flex items-center gap-2 text-xs text-pax-error ${className}`}>
        <BellOff className="w-3.5 h-3.5 shrink-0" />
        <span>{copy.blocked}</span>
      </div>
    );
  }

  const handleToggle = async () => {
    setLoading(true);
    try {
      if (isSubscribed) {
        await unsubscribePush();
      } else {
        await subscribePush();
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      onClick={handleToggle}
      disabled={loading}
      className={`flex items-center justify-between w-full py-3 px-4 rounded-xl bg-pax-control press-scale disabled:opacity-50 ${className}`}
    >
      <div className="flex items-center gap-3">
        {isSubscribed ? (
          <Bell className="w-4 h-4 text-pax-accent" />
        ) : (
          <BellOff className="w-4 h-4 text-pax-muted" />
        )}
        <span className="text-sm font-medium">
          {isSubscribed ? 'Notifications enabled' : 'Enable notifications'}
        </span>
      </div>
      <div
        className={`w-10 h-6 rounded-full relative transition-colors ${
          isSubscribed ? 'bg-pax-accent' : 'bg-pax-control'
        }`}
      >
        <div
          className={`absolute top-1 w-4 h-4 rounded-full bg-[var(--color-switch-thumb)] transition-transform ${
            isSubscribed ? 'left-5' : 'left-1'
          }`}
        />
      </div>
    </button>
  );
}
