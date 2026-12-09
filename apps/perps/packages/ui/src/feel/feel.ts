/*
  Sound and haptic feedback: the engine behind ./index.

  Starting audio is a request to the system, and a start the system never
  answers must end in silence, not in more requests. Making a context is
  such an ask, and so is resume(); an ask is answered once the context is
  seen running with its clock moved since the ask. A page whose audio has
  never answered makes at most two asks, at least 60 s apart, both from a
  person's gestures, and then none (see ASK_SPACING_MS). Once its audio has
  answered, the page shown again or a cue asked from code may also ask,
  while no other ask is open. If that audio then stops answering for good,
  a press can ask once every 60 s for as long as the page lives, plus one
  ask without a gesture: never more than two asks inside any 60 s.
  An ask that holds the page for longer than three seconds is the last one
  the page makes, whatever is seen after it (see SLOW_ASK_MS).
  After the first unlock, nothing but resume() is asked of a context that is
  not running (the noise copy aside, which starts nothing): one prime ever,
  and no source is started on a context that is not running.

  The notes below are written in the form of the note scheduler of the
  interface-sounds collection by Lorenzo Cabra (sounds/sounds.ts, MIT):
  Clack is taken from it as written. Detent and the mechanical set (Shutter,
  Ratchet, Release, Bolt, Chord, Locked, Bar, Strike) are ported from
  cuelume by Daniel Belyi (src/sounds/recipes.ts and src/sounds/mech.ts,
  MIT) at its default emphasis, levelled so their peaks sit within 1 dB of
  Clack's. Both licences follow in full.

  MIT License

  Copyright (c) 2026 Lorenzo Cabra

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.

  ----

  MIT License

  Copyright (c) 2026 Daniel Belyi

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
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
  | "warning"
  | "key"
  | "delete";

/** Where the two switches are kept; each app maps the names to its own keys. */
export interface FeelStorage {
  get(name: "sound" | "haptics"): boolean | undefined;
  set(name: "sound" | "haptics", on: boolean): void;
}

/** One oscillator, or one burst of filtered noise, with its envelope. */
type Note = {
  hz: number; // pitch, or the filter's corner for noise
  to?: number; // glide to this
  glide?: number; // ms the glide takes, if not the whole note
  ms: number; // length
  gain?: number;
  at?: number; // start, ms after the cue
  atk?: number; // attack, ms
  noise?: "bandpass" | "lowpass";
  q?: number;
  lin?: true; // linear swell instead of exponential
};

const CLACK: Note[] = [
  { hz: 2600, ms: 5, gain: 0.19, noise: "bandpass", q: 0.5, atk: 0.5 },
  { hz: 75, to: 48, ms: 48, gain: 0.071, at: 2, atk: 2, glide: 12 },
  { hz: 55, ms: 48, gain: 0.026, at: 3, atk: 3 },
  { hz: 2800, ms: 5, gain: 0.19, noise: "bandpass", q: 0.5, at: 106, atk: 0.5 },
  { hz: 75, to: 48, ms: 48, gain: 0.077, at: 108, atk: 2, glide: 12 },
  { hz: 55, ms: 48, gain: 0.03, at: 110, atk: 3 },
];

const SOUNDS = {
  clack: CLACK,
  // the first strike only: one click over the body
  clackFirst: CLACK.slice(0, 3),
  detent: [
    {
      hz: 2800,
      ms: 8.5,
      gain: 0.296,
      atk: 1,
      noise: "bandpass",
      q: 2.2,
      lin: true,
    },
    { hz: 664, to: 415, glide: 18, ms: 20.4, gain: 0.0556, atk: 1, lin: true },
  ],
  shutter: [
    {
      hz: 2650,
      ms: 5.1,
      gain: 0.203,
      atk: 1,
      noise: "bandpass",
      q: 1.5,
      lin: true,
    },
    { hz: 728, to: 455, glide: 18, ms: 16.6, gain: 0.0508, atk: 1, lin: true },
    {
      hz: 4600,
      ms: 3.2,
      gain: 0.127,
      atk: 1,
      noise: "bandpass",
      q: 2,
      lin: true,
    },
  ],
  ratchet: [
    {
      hz: 3650,
      ms: 3.7,
      gain: 0.388,
      atk: 1,
      noise: "bandpass",
      q: 3,
      lin: true,
    },
    {
      hz: 1500,
      ms: 8.6,
      gain: 0.679,
      atk: 1,
      noise: "bandpass",
      q: 8,
      lin: true,
    },
    { hz: 1480, ms: 44.3, gain: 0.0233, atk: 1, lin: true },
  ],
  release: [
    {
      hz: 2150,
      ms: 4.8,
      gain: 0.504,
      atk: 1,
      noise: "bandpass",
      q: 3,
      lin: true,
    },
    {
      hz: 1160,
      to: 2150,
      glide: 50,
      ms: 51,
      gain: 0.252,
      atk: 20,
      noise: "bandpass",
      q: 2,
      lin: true,
    },
    {
      hz: 1330,
      ms: 8.6,
      gain: 0.441,
      atk: 1,
      noise: "bandpass",
      q: 5,
      lin: true,
    },
  ],
  bolt: [
    {
      hz: 2150,
      to: 1080,
      glide: 40,
      ms: 43.8,
      gain: 0.11,
      atk: 15,
      noise: "bandpass",
      q: 2,
      lin: true,
    },
    {
      hz: 1000,
      ms: 10,
      gain: 0.608,
      atk: 1,
      noise: "bandpass",
      q: 4,
      lin: true,
    },
    {
      hz: 3300,
      ms: 4,
      gain: 0.276,
      atk: 1,
      noise: "bandpass",
      q: 2,
      lin: true,
    },
  ],
  chord: [
    {
      hz: 2200,
      ms: 4.5,
      gain: 0.0728,
      atk: 1,
      noise: "lowpass",
      q: -3,
      lin: true,
    },
    { hz: 698.46, ms: 124, gain: 0.0437, atk: 3, lin: true },
    { hz: 1927.75, ms: 59.5, gain: 0.0131, atk: 3, lin: true },
    { hz: 3771.68, ms: 37.2, gain: 0.00437, atk: 3, lin: true },
    { hz: 1046.5, ms: 152, gain: 0.0378, atk: 3, lin: true },
    { hz: 2888.34, ms: 72.6, gain: 0.0114, atk: 3, lin: true },
    { hz: 1760, ms: 109, gain: 0.0262, atk: 3, lin: true },
    { hz: 4857.6, ms: 52.5, gain: 0.00786, atk: 3, lin: true },
  ],
  locked: [
    {
      hz: 430,
      ms: 18.3,
      gain: 0.501,
      atk: 1,
      noise: "bandpass",
      q: 4,
      lin: true,
    },
    { hz: 293.66, ms: 70.8, gain: 0.0751, atk: 3, lin: true },
    { hz: 810.5, ms: 34.7, gain: 0.0225, atk: 3, lin: true },
    { hz: 1585.76, ms: 31, gain: 0.00751, atk: 3, lin: true },
    { hz: 698.46, ms: 55.2, gain: 0.0334, atk: 3, lin: true },
    { hz: 1927.75, ms: 31, gain: 0.01, atk: 3, lin: true },
    { hz: 3771.68, ms: 31, gain: 0.00334, atk: 3, lin: true },
    {
      hz: 1830,
      ms: 7,
      gain: 0.167,
      atk: 1,
      noise: "bandpass",
      q: 3,
      lin: true,
    },
  ],
  bar: [
    {
      hz: 2000,
      ms: 4.5,
      gain: 0.0823,
      atk: 1,
      noise: "lowpass",
      q: -3,
      lin: true,
    },
    { hz: 523.25, ms: 181, gain: 0.0823, atk: 3, lin: true },
    { hz: 1444.17, ms: 86.1, gain: 0.0247, atk: 3, lin: true },
    { hz: 2825.55, ms: 53.2, gain: 0.00823, atk: 3, lin: true },
  ],
  strike: [
    {
      hz: 2000,
      ms: 4.5,
      gain: 0.0655,
      atk: 1,
      noise: "lowpass",
      q: -3,
      lin: true,
    },
    { hz: 587.33, ms: 95.2, gain: 0.0524, atk: 3, lin: true },
    { hz: 1621.03, ms: 46.1, gain: 0.0157, atk: 3, lin: true },
    { hz: 3171.58, ms: 31, gain: 0.00524, atk: 3, lin: true },
    { hz: 880, ms: 99.9, gain: 0.0393, atk: 3, lin: true },
    { hz: 2428.8, ms: 48.3, gain: 0.0118, atk: 3, lin: true },
    { hz: 4752, ms: 31, gain: 0.00393, atk: 3, lin: true },
  ],
} satisfies Record<string, Note[]>;

type SoundName = keyof typeof SOUNDS;

/** cue -> [sound, volume, pitch] */
const CUE_SOUND: Record<CueName, [SoundName, number, number]> = {
  press: ["clackFirst", 1, 1],
  confirm: ["shutter", 1, 1],
  "toggle-on": ["clack", 1, 1],
  "toggle-off": ["clack", 1, 0.84],
  select: ["detent", 1, 1],
  "mode-change": ["clack", 1, 1],
  "side-change": ["clack", 1, 1],
  "sheet-open": ["release", 1, 1],
  "sheet-close": ["bolt", 1, 1],
  copy: ["ratchet", 1, 1],
  "pull-release": ["detent", 0.7, 1],
  success: ["chord", 1, 1],
  error: ["locked", 1, 1],
  sent: ["bar", 1, 1],
  received: ["bar", 1, 1.12],
  cancelled: ["bolt", 1, 1],
  warning: ["strike", 1, 1],
  key: ["detent", 0.5, 1],
  // a fourth lower: every frequency at three quarters
  delete: ["detent", 0.5, 0.75],
};

/** cue -> navigator.vibrate pattern in ms (Android); absent = none */
const CUE_VIBRATE: Partial<Record<CueName, number | number[]>> = {
  press: 8,
  confirm: 14,
  "toggle-on": [8, 90, 8],
  "toggle-off": 8,
  select: 6,
  "mode-change": [8, 90, 8],
  "side-change": [8, 90, 8],
  "sheet-open": 6,
  copy: [6, 40, 6],
  "pull-release": 6,
  success: [8, 60, 12],
  error: [16, 60, 16],
  sent: 12,
  received: [6, 60, 6],
  cancelled: 8,
  warning: [24, 80, 24],
  key: 4,
  delete: 4,
};

/** Cues that may come without a person's action: only while visible and once audio was started. */
const EVENT_CUES: ReadonlySet<CueName> = new Set([
  "sent",
  "received",
  "warning",
]);

const SAME_CUE_MS = 80; // the same cue at most once per 80 ms
const ANY_CUE_MS = 30; // any two cues at least 30 ms apart, the later dropped
const SENT_WINDOW_MS = 1000; // fills within 1 s make one cue
const RECEIVED_WINDOW_MS = 3000; // at most one per 3 s
// key and delete repeat as fast as the taps come, outside the two rules
// above, up to this many together in any one second
const KEYS_PER_SECOND = 12;
const LEAD_S = 0.005; // scheduled 5 ms ahead
// How long the context sits idle after the last cue has rung out before it
// is suspended: thirty seconds, so a spell of use pays for at most one
// resume. A running context holds the audio device open, which on phones
// keeps other apps' audio on its smallest buffer; a suspended one costs the
// next cue a resume. Infinity would mean never while the page is visible; it
// is not used. Once the page is hidden the context is suspended as soon as
// the last cue has rung out, and it is resumed when the page is shown again.
const IDLE_SUSPEND_MS = 30_000;
// A cue asked on a context that is not running waits for resume(); it plays
// if the context runs within this long of the ask, and is dropped otherwise.
// Only the latest such cue waits; a newer one replaces it.
const STALE_CUE_MS = 150;
const MUTE_FADE_S = 0.02; // a ringing cue fades within 20 ms when Sounds is turned off
// The noise the clicks are filtered from: two seconds of it, made once at a
// fixed rate, so no context is needed to make it (the context resamples it on
// play). It is made in slices on timers of its own, never inside a cue.
const NOISE_RATE = 48000;
const NOISE_LEN = NOISE_RATE * 2;
const NOISE_SLICE = 8192; // samples per timer
// Audio is first started from the window's click in the bubble phase: still
// inside the person's gesture, but after every handler of the control, so it
// never holds one up. The first click after the engine arrives is silent; a
// control that stops its click leaves audio for the next one.
// Once audio has started, a press wakes a context the idle time suspended, so
// it is usually running by the time the control asks for its cue. Before
// that, these listeners do nothing.
const PRESSES = ["pointerdown", "mousedown", "keydown"] as const;
// The start asks. An ask is a context made (or a failed try to make one) or
// a resume() the engine calls; the first unlock's construction, prime and
// resume() together are one. It is answered once the context is seen
// running, outside a suspend, with its clock moved since the ask: the
// promise settling, or the state alone, is no answer.
// A gesture ask is one made from a person's own press or click (the
// engine's listeners, the tap that turns Sounds on, unlock()). After one,
// none until it is answered or ASK_SPACING_MS have passed. While the page's
// audio has never answered, MAX_UNANSWERED_ASKS in a row end asking for the
// life of the page; once it has answered, unanswered asks are only spaced.
// A passive ask is one with no gesture behind it (the page shown, a cue
// asked from code). It is made only while no other ask is open, does not
// count towards the two and does not hold a press back: the press after it
// asks at once. None of this ever holds a sound back: a context found
// running plays.
const ASK_SPACING_MS = 60_000;
const MAX_UNANSWERED_ASKS = 2;
// An ask is also a call, and it is timed: the first unlock from before the
// context is made to after its resume() returns, a construction that throws,
// and each resume() a wake makes, passive or not. Where the system does not answer, the call
// itself can hold the page until the system gives up, on a press ahead of the
// control's own handler; one that took longer than SLOW_ASK_MS is the last
// ask of the page. Nothing seen afterwards lifts this, and it never holds a
// sound back: a context found running plays.
const SLOW_ASK_MS = 3_000;
// a suspend() still pending this long no longer holds cues back: after it the
// context's own state is read again, so a promise that never settles cannot
// leave every cue waiting until the page is reloaded
const SUSPEND_PENDING_MS = 1000;

export interface FeelOptions {
  storage?: FeelStorage;
  /** the switches as last set, when they differ from what storage holds */
  sound?: boolean;
  haptics?: boolean;
  /** for tests */
  now?: () => number;
  win?: Window & typeof globalThis;
}

export function createFeel(opts: FeelOptions = {}) {
  const storage = opts.storage;
  const win =
    opts.win ??
    (typeof window === "undefined"
      ? undefined
      : (window as Window & typeof globalThis));
  const now =
    opts.now ??
    (() =>
      typeof performance !== "undefined" ? performance.now() : Date.now());

  let sound = opts.sound ?? storage?.get("sound") ?? true;
  let haptics = opts.haptics ?? storage?.get("haptics") ?? true;
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  // the noise as it is made, slice by slice; let go once it is in a buffer
  let samples: Float32Array | null = null;
  let made = 0;
  let fillTimer: number | undefined;
  let ringEnd = 0;
  let unlocked = false;
  let armed = false;
  // the start asks: whether the latest gesture ask is still open, when it
  // was made and the context's clock then, how many in a row have gone
  // unanswered, the open one included, whether any ask has ever been
  // answered, the context's clock at the open passive ask (null when none
  // is open), and whether an ask held the page (see SLOW_ASK_MS); the
  // waiting cue rides an open ask
  let asking = false;
  let lastAskAt = -Infinity;
  let askClock = 0;
  let unanswered = 0;
  let answeredOnce = false;
  let passiveClock: number | null = null;
  let heldPage = false;
  let suspendTimer: number | undefined;
  // the suspend() in flight: the context can still read "running" while it
  // stops, so no cue is written into it for SUSPEND_PENDING_MS after the ask.
  // Each ask has its own number, so an old one settling late clears nothing
  // newer.
  let suspendAsked = -Infinity;
  let suspendSeq = 0;
  const suspending = () => now() - suspendAsked < SUSPEND_PENDING_MS;
  // the one cue waiting for the context to run
  let waiting: { name: CueName; askedAt: number } | null = null;
  let lastAny = -Infinity;
  const lastByCue = new Map<CueName, number>();
  // times of the key and delete cues played in the last second
  const keyTimes: number[] = [];

  const visible = () => win?.document?.visibilityState !== "hidden";
  // timers come from the window the engine was given, never the global
  const later = (f: () => void, ms: number): number | undefined =>
    typeof win?.setTimeout === "function" ? win.setTimeout(f, ms) : undefined;
  const cancel = (id: number | undefined) => {
    if (id !== undefined && typeof win?.clearTimeout === "function")
      win.clearTimeout(id);
  };
  // whether a person has used the page: browsers refuse vibrate() before
  // that, and an event cue never comes first
  const activation = () => win?.navigator?.userActivation?.hasBeenActive;

  function makeContext(): AudioContext | null {
    if (ctx || !win) return ctx;
    if (!mayAsk()) return null;
    const since = now();
    const AC =
      win.AudioContext ??
      (win as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AC) return null;
    try {
      // mixes with the person's music and follows the silent switch where
      // the platform has audio sessions; never "playback"
      const session = (
        win.navigator as Navigator & { audioSession?: { type: string } }
      ).audioSession;
      if (session) session.type = "ambient";
    } catch {
      // ignore
    }
    let c: AudioContext | null = null;
    try {
      c = new AC();
      const g = c.createGain();
      g.connect(c.destination);
      master = g;
      ctx = c;
    } catch {
      // an ask that is never answered
      asked(0);
      timed(since);
      // a context made before the failure is closed, not left holding audio
      try {
        void c?.close().catch(() => {});
      } catch {
        // ignore
      }
      return null;
    }
    return c;
  }

  /** Copies the finished noise into a buffer of the context: a copy, no fill. */
  function bufferNoise(c: AudioContext) {
    if (noise || !samples || made < NOISE_LEN) return;
    try {
      const b = c.createBuffer(1, NOISE_LEN, NOISE_RATE);
      b.getChannelData(0).set(samples);
      noise = b;
      samples = null;
    } catch {
      // ignore: the cues stay silent
    }
  }

  /** One slice of the noise, then a timer for the next. */
  function fillSlice() {
    fillTimer = undefined;
    if (!sound || made >= NOISE_LEN) return;
    if (!samples) samples = new Float32Array(NOISE_LEN);
    const d = samples;
    const end = Math.min(NOISE_LEN, made + NOISE_SLICE);
    for (let i = made; i < end; i++) d[i] = Math.random() * 2 - 1;
    made = end;
    if (made < NOISE_LEN) {
      fillTimer = later(fillSlice, 0);
      return;
    }
    const c = ctx;
    if (!c) return;
    bufferNoise(c);
    flush(c);
    // a cue that waited here may have held off the suspend: let it sleep again
    if (suspendTimer === undefined && ready(c)) scheduleSuspend(c, ringEnd);
  }

  /** Starts the noise on a timer of its own, unless it is made or under way. */
  function prepareNoise() {
    if (sound && made < NOISE_LEN && fillTimer === undefined)
      fillTimer = later(fillSlice, 0);
  }

  function prime(c: AudioContext) {
    try {
      const b = c.createBuffer(1, 1, c.sampleRate);
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    } catch {
      // ignore
    }
  }

  /** Running, and not about to suspend: a cue can be written into it now. */
  const ready = (c: AudioContext) => c.state === "running" && !suspending();
  // every sound starts with a noise burst, so a cue needs the noise too
  const playable = (c: AudioContext) => ready(c) && noise !== null;

  /**
   * The waiting cue plays once the context runs and the noise is there, if
   * that is within STALE_CUE_MS of its ask; it is dropped once that has passed.
   */
  function flush(c: AudioContext) {
    const w = waiting;
    if (!w) return;
    if (!sound || now() - w.askedAt > STALE_CUE_MS) {
      waiting = null;
      return;
    }
    if (!playable(c)) return;
    waiting = null;
    try {
      render(c, w.name);
    } catch {
      // ignore: a node the browser refused; nothing reaches the caller
    }
  }

  /** Whether a gesture ask may be made now (see ASK_SPACING_MS). */
  function mayAsk(): boolean {
    if (heldPage) return false;
    if (!answeredOnce && unanswered >= MAX_UNANSWERED_ASKS) return false;
    return !asking || now() - lastAskAt >= ASK_SPACING_MS;
  }

  /** Whether a passive ask may be made now: no other ask is open. */
  function mayAskPassive(): boolean {
    return !heldPage && !asking && passiveClock === null;
  }

  /** Notes an ask, made with the context's clock at `clock`. */
  function asked(clock: number) {
    asking = true;
    lastAskAt = now();
    askClock = clock;
    unanswered++;
  }

  /** An ask that took longer than SLOW_ASK_MS from `since` is the last. */
  function timed(since: number) {
    if (now() - since > SLOW_ASK_MS) heldPage = true;
  }

  /**
   * Looks at the context: an open ask is answered once it runs, outside a
   * suspend, with its clock moved since the ask. Comparisons only.
   */
  function look(c: AudioContext) {
    if ((!asking && passiveClock === null) || !ready(c)) return;
    const t = c.currentTime;
    if (asking && t > askClock) {
      asking = false;
      unanswered = 0;
      answeredOnce = true;
    }
    if (passiveClock !== null && t > passiveClock) passiveClock = null;
  }

  /** Calls resume() and times the call (see SLOW_ASK_MS). */
  function askResume(c: AudioContext) {
    const since = now();
    resume(c);
    timed(since);
  }

  /** Asks the context to run; when it does, the waiting cue gets its chance. */
  function resume(c: AudioContext) {
    try {
      void c.resume().then(
        () => {
          if (c !== ctx) return;
          look(c);
          if (c.state !== "running") return;
          flush(c);
          // woken for no cue (a gesture, or a stale one): let it sleep again
          if (suspendTimer === undefined) scheduleSuspend(c, c.currentTime);
        },
        () => {
          // refused: no answer, the ask stays open
        },
      );
    } catch {
      // some browsers throw at once while audio is blocked: no answer either
    }
  }

  /** From a person's gesture: resumes the context if it may ask now. */
  function wake(c: AudioContext) {
    look(c);
    if (ready(c) || !mayAsk()) return;
    asked(c.currentTime);
    askResume(c);
  }

  /** With no gesture behind it: resumes the context if nothing is open. */
  function wakePassive(c: AudioContext) {
    look(c);
    if (ready(c) || !mayAskPassive()) return;
    passiveClock = c.currentTime;
    askResume(c);
  }

  /**
   * Inside a trusted gesture: make the context (once), prime it (once) and
   * resume it.
   */
  function unlock(): void {
    if (!sound) return;
    const since = now();
    const c = makeContext();
    if (!c) return;
    // the noise into the context's buffer, here so a copy that failed is
    // tried again on the next click; once it is there this does nothing
    bufferNoise(c);
    if (!unlocked) {
      unlocked = true;
      prime(c);
      // made, primed and resumed: together the first ask, allowed when the
      // context was made
      asked(c.currentTime);
      if (!ready(c)) resume(c);
      timed(since);
      return;
    }
    wake(c);
  }

  // The window's own click in the bubble phase, after the control's handlers;
  // only isTrusted is read, so a click the page default-prevented still
  // unlocks. A click stopped before it reaches the window does not, and the
  // person's next click that does reach it unlocks instead.
  function onClick(e: Event) {
    if (!e.isTrusted || !sound) return;
    unlock();
  }

  // once audio has started, a press resumes a sleeping context and does
  // nothing else; before that it does nothing at all
  function onPress(e: Event) {
    if (!e.isTrusted || !sound || !unlocked || !ctx) return;
    wake(ctx);
  }

  // a hidden page lets go of the audio device once the last cue has rung out;
  // shown again, the idle time is the visible page's, and a context audio was
  // started in is resumed at once by a passive ask, so the first tap back
  // does not wait on it (this plays nothing and makes nothing)
  function onVisibility() {
    if (!ctx) return;
    look(ctx);
    if (!visible()) waiting = null;
    if (ready(ctx) && (!visible() || suspendTimer !== undefined))
      scheduleSuspend(ctx, ringEnd);
    if (visible() && sound && unlocked && !ready(ctx)) wakePassive(ctx);
  }

  // listening for as long as Sounds is on: presses in the capture phase, so a
  // control that stops propagation cannot starve the wake; the click in the
  // bubble phase, after the control; all passive, so scrolling is untouched
  function arm() {
    if (armed || !win) return;
    armed = true;
    for (const t of PRESSES)
      win.addEventListener(t, onPress, { capture: true, passive: true });
    win.addEventListener("click", onClick, { capture: false, passive: true });
    win.document?.addEventListener?.("visibilitychange", onVisibility);
  }

  function disarm() {
    if (!armed || !win) return;
    armed = false;
    for (const t of PRESSES) win.removeEventListener(t, onPress, true);
    win.removeEventListener("click", onClick, false);
    win.document?.removeEventListener?.("visibilitychange", onVisibility);
  }

  /* the note scheduler: write a sound's notes at a time */
  function schedule(
    c: AudioContext,
    out: AudioNode,
    notes: readonly Note[],
    when: number,
    volume: number,
    bend: number,
  ): number {
    let end = when;
    for (const n of notes) {
      const t0 = when + (n.at ?? 0) / 1000;
      const t1 = t0 + n.ms / 1000;
      const tg = n.glide ? t0 + n.glide / 1000 : t1;
      let src: AudioScheduledSourceNode;
      let head: AudioNode;
      if (n.noise) {
        const s = c.createBufferSource();
        s.buffer = noise;
        s.loop = true;
        const f = c.createBiquadFilter();
        f.type = n.noise;
        f.frequency.setValueAtTime(n.hz * bend, t0);
        if (n.to) f.frequency.exponentialRampToValueAtTime(n.to * bend, tg);
        if (n.q !== undefined) f.Q.value = n.q;
        s.connect(f);
        src = s;
        head = f;
      } else {
        const o = c.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(n.hz * bend, t0);
        if (n.to) o.frequency.exponentialRampToValueAtTime(n.to * bend, tg);
        src = o;
        head = o;
      }
      // nothing starts at full gain: that is a click on the front
      const g = c.createGain();
      const atk = Math.min((n.atk ?? 4) / 1000, (n.ms / 1000) * 0.6);
      const peak = (n.gain ?? 0.05) * volume;
      g.gain.setValueAtTime(0.0001, t0);
      if (n.lin) g.gain.linearRampToValueAtTime(peak, t0 + atk);
      else g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, t1);
      head.connect(g).connect(out);
      if (n.noise)
        (src as AudioBufferSourceNode).start(t0, Math.random() * 1.5);
      else src.start(t0);
      src.stop(t1 + 0.02);
      end = Math.max(end, t1 + 0.02);
    }
    return end;
  }

  function scheduleSuspend(
    c: AudioContext,
    endsAt: number,
    idleMs: number = IDLE_SUSPEND_MS,
  ) {
    cancel(suspendTimer);
    suspendTimer = undefined;
    const idle = visible() ? idleMs : 0;
    if (!Number.isFinite(idle)) return;
    const ringMs = Math.max(0, (endsAt - c.currentTime) * 1000);
    suspendTimer = later(() => {
      suspendTimer = undefined;
      if (waiting && now() - waiting.askedAt > STALE_CUE_MS) waiting = null;
      if (c !== ctx || waiting || !ready(c)) return;
      look(c);
      const seq = ++suspendSeq;
      suspendAsked = now();
      const settled = () => {
        if (seq === suspendSeq) suspendAsked = -Infinity;
      };
      try {
        c.suspend().then(settled, settled);
      } catch {
        settled();
      }
    }, ringMs + idle);
  }

  function render(c: AudioContext, name: CueName) {
    if (!master) return;
    const [id, volume, pitch] = CUE_SOUND[name];
    const ends = schedule(
      c,
      master,
      SOUNDS[id],
      c.currentTime + LEAD_S,
      volume,
      pitch,
    );
    ringEnd = ends;
    scheduleSuspend(c, ends);
  }

  function playSound(name: CueName) {
    if (!sound || !unlocked) return;
    const c = ctx;
    if (!c || !master) return;
    look(c);
    if (playable(c)) {
      // an older cue still waiting is stale by now
      waiting = null;
      render(c, name);
      return;
    }
    // never a queue: the latest cue waits for the context and the noise,
    // alone; a cue never makes the noise itself. A cue has no gesture of its
    // own: one asked in a control's handler rides the ask its press already
    // made in the capture phase (pointerdown, mousedown, keydown)
    waiting = { name, askedAt: now() };
    wakePassive(c);
  }

  function vibrate(name: CueName) {
    if (!haptics || (!unlocked && activation() === false)) return;
    const pattern = CUE_VIBRATE[name];
    const nav = win?.navigator;
    if (pattern === undefined || !nav || typeof nav.vibrate !== "function")
      return;
    try {
      nav.vibrate(pattern);
    } catch {
      // ignore
    }
  }

  /** The rate rules; true when the cue may play now. */
  function admit(name: CueName, t: number): boolean {
    if (name === "key" || name === "delete") {
      while (t - (keyTimes[0] ?? t) >= 1000) keyTimes.shift();
      if (keyTimes.length >= KEYS_PER_SECOND) return false;
      keyTimes.push(t);
      return true;
    }
    if (t - lastAny < ANY_CUE_MS) return false;
    const last = lastByCue.get(name) ?? -Infinity;
    const gap =
      name === "sent"
        ? SENT_WINDOW_MS
        : name === "received"
          ? RECEIVED_WINDOW_MS
          : SAME_CUE_MS;
    if (t - last < gap) return false;
    lastByCue.set(name, t);
    lastAny = t;
    return true;
  }

  function cue(name: CueName): void {
    if (!Object.prototype.hasOwnProperty.call(CUE_SOUND, name)) return;
    if (!visible()) return;
    if (EVENT_CUES.has(name) && !unlocked && activation() !== true) return;
    if (!admit(name, now())) return;
    playSound(name);
    vibrate(name);
  }

  function setSound(on: boolean): void {
    sound = on;
    storage?.set("sound", on);
    if (on) {
      if (master && ctx) {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setValueAtTime(1, ctx.currentTime);
      }
      // the tap that turns Sounds on starts audio
      unlock();
      arm();
      prepareNoise();
      return;
    }
    disarm();
    waiting = null;
    cancel(fillTimer);
    fillTimer = undefined;
    if (!ctx || !master) return;
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(0, t + MUTE_FADE_S);
      // nothing left to hear: let go of the audio device once the fade is done
      scheduleSuspend(ctx, t + MUTE_FADE_S, 0);
    } catch {
      // ignore
    }
  }

  function setHaptics(on: boolean): void {
    haptics = on;
    storage?.set("haptics", on);
  }

  if (sound) {
    arm();
    prepareNoise();
  }

  return {
    cue,
    setSound,
    setHaptics,
    isSoundOn: (): boolean => sound,
    isHapticsOn: (): boolean => haptics,
    unlock,
  };
}

export type Feel = ReturnType<typeof createFeel>;
