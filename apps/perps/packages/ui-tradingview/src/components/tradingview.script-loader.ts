import { scheduleActive } from "@paxeer-network/paxeer-backend/core/net/realtime";

interface ScriptEntry {
  src: string;
  container: HTMLElement;
  script: HTMLScriptElement | null;
  listeners: Set<() => void>;
  retryCancel?: () => void;
  loadTimeout?: ReturnType<typeof setTimeout>;
  onRetrying?: (retrying: boolean) => void;
  attempt: number;
  loaded: boolean;
}

const scriptEntries = new Map<string, ScriptEntry>();
const scriptRetryDelays = [500, 1000, 2000, 4000, 5000];

function placeTradingViewScript(entry: ScriptEntry): void {
  if (entry.loaded || entry.script || entry.listeners.size === 0) return;
  const script = document.createElement("script");
  script.setAttribute("data-nscript", "afterInteractive");
  script.setAttribute("data-paxeer-tradingview-script", entry.src);
  script.src = entry.src;
  script.async = true;
  script.type = "text/javascript";
  entry.script = script;
  const fail = () => {
    if (entry.script !== script || entry.loaded) return;
    if (entry.loadTimeout) clearTimeout(entry.loadTimeout);
    entry.loadTimeout = undefined;
    script.remove();
    entry.script = null;
    entry.onRetrying?.(true);
    const delay =
      scriptRetryDelays[
        Math.min(entry.attempt++, scriptRetryDelays.length - 1)
      ];
    entry.retryCancel = scheduleActive(
      () => placeTradingViewScript(entry),
      delay,
      entry.src,
    );
  };
  script.onload = () => {
    if (entry.loadTimeout) clearTimeout(entry.loadTimeout);
    entry.loadTimeout = undefined;
    entry.loaded = true;
    entry.retryCancel?.();
    entry.retryCancel = undefined;
    entry.onRetrying?.(false);
    entry.listeners.forEach((listener) => listener());
  };
  script.onerror = fail;
  entry.loadTimeout = setTimeout(fail, 20_000);
  entry.container.appendChild(script);
}

export function retainTradingViewScript(
  src: string,
  container: HTMLElement,
  onLoad: () => void,
  onRetrying?: (retrying: boolean) => void,
): () => void {
  let entry = scriptEntries.get(src);
  if (!entry) {
    entry = {
      src,
      container,
      script: null,
      listeners: new Set(),
      attempt: 0,
      loaded: false,
      onRetrying,
    };
    scriptEntries.set(src, entry);
  }
  entry.container = container;
  entry.onRetrying = onRetrying;
  entry.listeners.add(onLoad);
  if (
    !entry.loaded &&
    typeof window !== "undefined" &&
    (window as Window & { TradingView?: unknown }).TradingView
  ) {
    entry.loaded = true;
  }
  if (entry.loaded) queueMicrotask(onLoad);
  else placeTradingViewScript(entry);
  return () => {
    entry?.listeners.delete(onLoad);
    if (entry && entry.listeners.size === 0) {
      entry.retryCancel?.();
      entry.retryCancel = undefined;
      if (!entry.loaded) {
        if (entry.loadTimeout) clearTimeout(entry.loadTimeout);
        entry.loadTimeout = undefined;
        entry.script?.remove();
        entry.script = null;
        scriptEntries.delete(src);
      }
    }
  };
}
