'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  isPushSupported,
  isNotificationSupported,
  getNotificationPermission,
  requestNotificationPermission,
  subscribeToPush,
  unsubscribeFromPush,
  getCurrentSubscription,
} from '@/lib/push';
import { pwaDismissalsRepository } from '@/platform/storage/repositories';
import { initCurrencyService } from '@/lib/currency';
import { registerServiceWorker, type ServiceWorkerHandle } from '@/pwa/register';
import { toast } from '@/components/ui/use-toast';
import { usePwaCopy } from '@/components/pwa/copy';
import { preferencesRepository } from '@/platform/storage/repositories';
import { parseNotificationPreferences } from '@/pwa/notification-preferences';

// ── Types ───────────────────────────────────────────────────────────────────

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PWAState {
  isInstalled: boolean;
  isInstallable: boolean;
  isStandalone: boolean;
  pushSupported: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  isSubscribed: boolean;
  subscription: PushSubscription | null;
  updateAvailable: boolean;
}

interface PWAActions {
  promptInstall: () => Promise<boolean>;
  requestPushPermission: () => Promise<NotificationPermission>;
  subscribePush: () => Promise<PushSubscription | null>;
  unsubscribePush: () => Promise<boolean>;
  dismissInstallPrompt: () => void;
  dismissNotificationPrompt: () => void;
  applyUpdate: () => void;
}

interface PWAUIState {
  showInstallPrompt: boolean;
  showNotificationPrompt: boolean;
}

type PWAContextValue = PWAState & PWAActions & PWAUIState;

const PWAContext = createContext<PWAContextValue | null>(null);

// ── Storage Keys ────────────────────────────────────────────────────────────

const INSTALL_DISMISS_DAYS = 7;
const NOTIF_DISMISS_DAYS = 3;

export function isIosSafari(navigator: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): boolean {
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return (
    ios &&
    /Safari/.test(navigator.userAgent) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent)
  );
}

function isDismissed(kind: 'installAt' | 'notificationAt', days: number): boolean {
  const timestamp = pwaDismissalsRepository.read()[kind];
  if (timestamp === null) return false;
  return Date.now() - timestamp < days * 24 * 60 * 60 * 1000;
}

function setDismissed(kind: 'installAt' | 'notificationAt') {
  pwaDismissalsRepository.update((current) => ({
    ...current,
    [kind]: Date.now(),
  }));
}

// ── Provider ────────────────────────────────────────────────────────────────

export function PWAProvider({ children }: { children: React.ReactNode }) {
  const copy = usePwaCopy();
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);

  const [isInstalled, setIsInstalled] = useState(false);
  const [isInstallable, setIsInstallable] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >('unsupported');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);

  const [showInstallPrompt, setShowInstallPrompt] = useState(false);
  const [showNotificationPrompt, setShowNotificationPrompt] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const workerRef = useRef<ServiceWorkerHandle | null>(null);

  // ── Detect standalone / installed ──────────────────────────────────────
  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as any).standalone === true;
    setIsStandalone(standalone);
    setIsInstalled(standalone);

    // Listen for display mode changes
    const mq = window.matchMedia('(display-mode: standalone)');
    const handler = (e: MediaQueryListEvent) => {
      setIsStandalone(e.matches);
      setIsInstalled(e.matches);
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // ── Initialize currency conversion service ─────────────────────────────
  useEffect(() => {
    initCurrencyService();
  }, []);

  // ── Detect push support and current subscription ───────────────────────
  useEffect(() => {
    const supported = isPushSupported();
    setPushSupported(supported);
    setNotificationPermission(getNotificationPermission());

    if (supported) {
      getCurrentSubscription()
        .then((sub) => {
          setSubscription(sub);
          setIsSubscribed(!!sub);
        })
        .catch(() => {
          setSubscription(null);
          setIsSubscribed(false);
          toast({ title: copy.failed, variant: 'destructive' });
        });
    }
  }, [copy.failed]);

  // ── Listen for beforeinstallprompt ─────────────────────────────────────
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const ios = isIosSafari(navigator);
    if (ios && !standalone && pwaDismissalsRepository.read().installAt === null) {
      timer = setTimeout(() => setShowInstallPrompt(true), 3000);
    }
    const handler = (e: Event) => {
      e.preventDefault();
      deferredPromptRef.current = e as BeforeInstallPromptEvent;
      setIsInstallable(true);

      // Show install banner after a short delay if not dismissed
      if (!isDismissed('installAt', INSTALL_DISMISS_DAYS) && !isStandalone) {
        clearTimeout(timer);
        timer = setTimeout(() => setShowInstallPrompt(true), 3000);
      }
    };

    window.addEventListener('beforeinstallprompt', handler);

    // Detect successful install
    const installed = () => {
      clearTimeout(timer);
      setIsInstalled(true);
      setIsInstallable(false);
      setShowInstallPrompt(false);
      deferredPromptRef.current = null;
    };
    window.addEventListener('appinstalled', installed);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installed);
    };
  }, [isStandalone]);

  // ── Show notification prompt after install or if already installed ─────
  useEffect(() => {
    if (!pushSupported) return;
    if (notificationPermission !== 'default') return;
    if (isDismissed('notificationAt', NOTIF_DISMISS_DAYS)) return;

    // Show notification prompt after 10 seconds
    const timer = setTimeout(() => {
      setShowNotificationPrompt(true);
    }, 10_000);

    return () => clearTimeout(timer);
  }, [pushSupported, notificationPermission]);

  // ── Actions ────────────────────────────────────────────────────────────

  const promptInstall = useCallback(async (): Promise<boolean> => {
    const prompt = deferredPromptRef.current;
    if (!prompt) return false;

    deferredPromptRef.current = null;
    setIsInstallable(false);
    setShowInstallPrompt(false);
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;

    if (outcome === 'accepted') {
      setIsInstalled(true);
      setIsInstallable(false);
      return true;
    }
    return false;
  }, []);

  const requestPushPermission = useCallback(async (): Promise<NotificationPermission> => {
    const result = await requestNotificationPermission();
    setNotificationPermission(result);
    setShowNotificationPrompt(false);
    return result;
  }, []);

  const subscribePush = useCallback(async (): Promise<PushSubscription | null> => {
    try {
      const perm = await requestPushPermission();
      if (perm !== 'granted') {
        setSubscription(null);
        setIsSubscribed(false);
        return null;
      }
      const sub = await subscribeToPush();
      setSubscription(sub);
      setIsSubscribed(!!sub);
      if (!sub) toast({ title: copy.failed, variant: 'destructive' });
      return sub;
    } catch {
      setSubscription(null);
      setIsSubscribed(false);
      setNotificationPermission(getNotificationPermission());
      toast({ title: copy.failed, variant: 'destructive' });
      return null;
    }
  }, [requestPushPermission, copy.failed]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let sent: string | null = null;
    const sync = () => {
      const worker = navigator.serviceWorker.controller;
      if (!worker || new URL(worker.scriptURL).pathname !== '/wallet/sw.js') return;
      try {
        const preferences = parseNotificationPreferences(
          preferencesRepository.read().notifications
        );
        const serialized = JSON.stringify(preferences);
        if (sent === serialized) return;
        worker.postMessage({ type: 'NOTIFICATION_PREFERENCES', preferences });
        sent = serialized;
      } catch {
        toast({ title: copy.failed, variant: 'destructive' });
      }
    };
    const onController = () => {
      sent = null;
      sync();
    };
    sync();
    const timer = setInterval(sync, 1000);
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    window.addEventListener('storage', sync);
    window.addEventListener('pagehide', sync);
    document.addEventListener('click', sync);
    document.addEventListener('change', sync);
    document.addEventListener('keyup', sync);
    return () => {
      clearInterval(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      window.removeEventListener('storage', sync);
      window.removeEventListener('pagehide', sync);
      document.removeEventListener('click', sync);
      document.removeEventListener('change', sync);
      document.removeEventListener('keyup', sync);
    };
  }, [copy.failed]);

  const unsubscribePush = useCallback(async (): Promise<boolean> => {
    const success = await unsubscribeFromPush();
    if (success) {
      setSubscription(null);
      setIsSubscribed(false);
    }
    return success;
  }, []);

  const dismissInstallPrompt = useCallback(() => {
    setShowInstallPrompt(false);
    setDismissed('installAt');
  }, []);

  const dismissNotificationPrompt = useCallback(() => {
    setShowNotificationPrompt(false);
    setDismissed('notificationAt');
  }, []);

  // ── Service worker: registration, update offer and push messages ──
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const container = navigator.serviceWorker;
    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        getCurrentSubscription()
          .then((sub) => {
            setSubscription(sub);
            setIsSubscribed(!!sub);
          })
          .catch(() => {
            setSubscription(null);
            setIsSubscribed(false);
            toast({ title: copy.failed, variant: 'destructive' });
          });
      }
    };
    container.addEventListener('message', handler);

    let disposed = false;
    if (process.env.NODE_ENV === 'production') {
      registerServiceWorker(container, {
        onUpdateReady: () => setUpdateAvailable(true),
        reload: () => window.location.reload(),
        visibility: document,
      })
        .then((handle) => {
          if (disposed) {
            handle?.dispose();
            return;
          }
          workerRef.current = handle;
        })
        .catch((error) => {
          console.warn('[PWA] Service worker registration failed', error);
        });
    }

    return () => {
      disposed = true;
      container.removeEventListener('message', handler);
      workerRef.current?.dispose();
      workerRef.current = null;
    };
  }, [copy.failed]);

  const applyUpdate = useCallback(() => {
    if (!workerRef.current?.applyUpdate()) {
      window.location.reload();
    }
  }, []);

  const value: PWAContextValue = {
    isInstalled,
    isInstallable,
    isStandalone,
    pushSupported,
    notificationPermission,
    isSubscribed,
    subscription,
    updateAvailable,
    showInstallPrompt,
    showNotificationPrompt,
    promptInstall,
    requestPushPermission,
    subscribePush,
    unsubscribePush,
    dismissInstallPrompt,
    dismissNotificationPrompt,
    applyUpdate,
  };

  return <PWAContext.Provider value={value}>{children}</PWAContext.Provider>;
}

// ── Hooks ───────────────────────────────────────────────────────────────────

export function usePWA(): PWAContextValue {
  const ctx = useContext(PWAContext);
  if (!ctx) throw new Error('usePWA must be used within PWAProvider');
  return ctx;
}
