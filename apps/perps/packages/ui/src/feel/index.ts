/*
  Sound and haptic feedback, first-load part.

  This file is all the first load carries: it imports nothing. The engine
  (./feel) is fetched by loadFeel(), which the app calls once from an idle
  callback. Until it has arrived, cue() does nothing: it never throws, never
  queues and returns nothing.

  The only thing it does at load, in the browser, is note the time of the
  person's last gesture. A cue for a direct action (a tap on a control) is
  passed on only within a second of one, so a value set by code, a first
  mount, a restore from storage, a route change or a sheet the app raises
  stays silent whatever the call site does. Outcome and event cues are not
  checked here.
*/

export type CueName =
  | "press"
  | "confirm"
  | "toggle-on"
  | "toggle-off"
  | "select"
  | "mode-change"
  | "side-change"
  | "sheet-open"
  | "sheet-close"
  | "copy"
  | "pull-release"
  | "success"
  | "error"
  | "sent"
  | "received"
  | "cancelled"
  | "warning";

/** The app's storage for the two switches; each app maps the names to its own keys. */
export interface FeelStorage {
  get(name: "sound" | "haptics"): boolean | undefined;
  set(name: "sound" | "haptics", on: boolean): void;
}

interface FeelEngine {
  cue(name: CueName): void;
  setSound(on: boolean): void;
  setHaptics(on: boolean): void;
  isSoundOn(): boolean;
  isHapticsOn(): boolean;
  unlock(): void;
}

// perps' own keys for the two switches (JSON booleans, as the app's
// useLocalStorage stores them); an app may pass another adapter to loadFeel()
const KEYS = {
  sound: "paxeerNetwork_feel_sound",
  haptics: "paxeerNetwork_feel_haptics",
} as const;

const localStore: FeelStorage = {
  get(name) {
    try {
      const value = JSON.parse(localStorage.getItem(KEYS[name]) ?? "null");
      return typeof value === "boolean" ? value : undefined;
    } catch {
      return undefined;
    }
  },
  set(name, on) {
    try {
      localStorage.setItem(KEYS[name], JSON.stringify(on));
    } catch {
      // storage full or blocked: the switch still holds for this visit
    }
  },
};

// a person's own gestures; pointerdown too, because tabs and menus choose on
// press, before the release
const GESTURES = [
  "pointerdown",
  "pointerup",
  "touchend",
  "click",
  "keydown",
] as const;
// cues for a direct action, passed on only this soon after a gesture
const GESTURE_WINDOW_MS = 1000;
const DIRECT: ReadonlySet<string> = new Set<CueName>([
  "press",
  "confirm",
  "toggle-on",
  "toggle-off",
  "select",
  "mode-change",
  "side-change",
  "sheet-open",
  "sheet-close",
  "copy",
  "pull-release",
]);

const clock = (): number =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

let lastGesture = -Infinity;

if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function"
) {
  const mark = (e: Event) => {
    if (e.isTrusted) lastGesture = clock();
  };
  for (const type of GESTURES)
    window.addEventListener(type, mark, { capture: true, passive: true });
}

/** Milliseconds since the person's last gesture; Infinity if none yet. */
export function sinceGesture(): number {
  return clock() - lastGesture;
}

let engine: FeelEngine | null = null;
let loading = false;
let storage: FeelStorage | undefined =
  typeof window === "undefined" ? undefined : localStore;
// switch changes made before the engine arrives, applied when it does
let pendingSound: boolean | undefined;
let pendingHaptics: boolean | undefined;

/** Plays the cue for what just happened. A no-op until the engine is loaded. */
export function cue(name: CueName): void {
  try {
    if (!engine) return;
    if (DIRECT.has(name) && sinceGesture() > GESTURE_WINDOW_MS) return;
    engine.cue(name);
  } catch {
    // feedback never breaks the action that asked for it
  }
}

/**
 * Asks for the engine once. Call it from an idle callback after the page is
 * live; `store` is the app's storage for the two switches.
 */
export function loadFeel(store?: FeelStorage): void {
  if (store) storage = store;
  if (engine || loading || typeof window === "undefined") return;
  loading = true;
  import("./feel")
    .then((m) => {
      engine = m.createFeel(storage);
      if (pendingSound !== undefined) engine.setSound(pendingSound);
      if (pendingHaptics !== undefined) engine.setHaptics(pendingHaptics);
    })
    .catch(() => {
      loading = false;
    });
}

export function setSound(on: boolean): void {
  pendingSound = on;
  try {
    if (engine) engine.setSound(on);
    else storage?.set("sound", on);
  } catch {
    // ignore
  }
}

export function setHaptics(on: boolean): void {
  pendingHaptics = on;
  try {
    if (engine) engine.setHaptics(on);
    else storage?.set("haptics", on);
  } catch {
    // ignore
  }
}

export function isSoundOn(): boolean {
  if (engine) return engine.isSoundOn();
  return pendingSound ?? storage?.get("sound") ?? true;
}

export function isHapticsOn(): boolean {
  if (engine) return engine.isHapticsOn();
  return pendingHaptics ?? storage?.get("haptics") ?? true;
}

/** Starts audio inside a person's gesture (the engine also does this itself). */
export function unlock(): void {
  try {
    engine?.unlock();
  } catch {
    // ignore
  }
}
