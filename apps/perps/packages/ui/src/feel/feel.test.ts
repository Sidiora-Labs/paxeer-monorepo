import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";
import { createFeel, type CueName, type FeelStorage } from "./feel";

/* A recording stand-in for the browser: an AudioContext whose sources note
   when they start, a navigator.vibrate that notes its patterns, and window
   listeners that can be fired by hand. */

type Started = { at: number };

// frequencies set and gain peaks reached, in the order the notes are written
let written: { f: number[]; peak: number[] } = { f: [], peak: [] };

class FakeParam {
  value = 1;
  constructor(private kind = "") {}
  setValueAtTime(v: number) {
    if (this.kind === "frequency") written.f.push(v);
    return this;
  }
  linearRampToValueAtTime(v: number) {
    if (this.kind === "gain") written.peak.push(v);
    return this;
  }
  exponentialRampToValueAtTime(v: number) {
    if (this.kind === "frequency") written.f.push(v);
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}

// set to make every createBufferSource throw (a node the browser refuses)
let refuseNodes = false;

class FakeNode {
  gain = new FakeParam("gain");
  frequency = new FakeParam("frequency");
  Q = new FakeParam();
  type = "";
  buffer: unknown = null;
  loop = false;
  constructor(private ctx: FakeContext) {}
  connect(n: unknown) {
    return n;
  }
  start(at = 0) {
    this.ctx.started.push({ at });
  }
  stop() {}
}

// the rate the next context runs at
let contextRate = 48000;

// The context's clock moves only while it runs: one render quantum as it
// starts running, then with the test's clock. With frozenClocks set it never
// moves: a context that reads "running" with nothing behind it.
class FakeContext {
  static made = 0;
  private now: "running" | "suspended" | "closed" = "suspended";
  private base = 0;
  private since: number | null = null;
  get state() {
    return this.now;
  }
  set state(v: "running" | "suspended" | "closed") {
    if (v === this.now) return;
    this.base = this.currentTime;
    this.now = v;
    this.since = null;
    if (v === "running" && !frozenClocks) {
      if (clockLagMs > 0) {
        this.since = clock + clockLagMs;
      } else {
        this.base += 128 / this.sampleRate;
        this.since = clock;
      }
    }
  }
  get currentTime() {
    return this.since === null
      ? this.base
      : this.base + Math.max(0, clock - this.since) / 1000;
  }
  set currentTime(t: number) {
    this.base = t;
    this.since = this.now === "running" && !frozenClocks ? clock : null;
  }
  sampleRate = contextRate;
  destination = {};
  started: Started[] = [];
  resumes = 0;
  // the test clock at each resume() call
  resumeTimes: number[] = [];
  suspends = 0;
  constructor() {
    FakeContext.made++;
  }
  resume() {
    this.resumes++;
    this.resumeTimes.push(clock);
    // the call itself holds the page this long
    clock += resumeCallMs;
    if (resumeRejectAfter !== null) {
      // refused, the state left as it reads: at once, or this many ms later
      if (resumeRejectAfter === 0) return Promise.reject(new Error("refused"));
      const ms = resumeRejectAfter;
      return new Promise<void>((_done, fail) =>
        setTimeout(() => fail(new Error("refused")), ms),
      );
    }
    if (resumeSettles) {
      this.state = "running";
      return Promise.resolve();
    }
    return new Promise<void>((done) =>
      held.push(() => {
        this.state = "running";
        done();
      }),
    );
  }
  suspend() {
    this.suspends++;
    if (suspendSettles) {
      this.state = "suspended";
      return Promise.resolve();
    }
    // held open: the state is left as it reads (a test sets it), and the
    // promise settles only when the test lets it go
    return new Promise<void>((done) => heldSuspends.push(done));
  }
  createGain() {
    return new FakeNode(this);
  }
  createOscillator() {
    return new FakeNode(this);
  }
  createBiquadFilter() {
    return new FakeNode(this);
  }
  createBufferSource() {
    if (refuseNodes) throw new Error("refused");
    return new FakeNode(this);
  }
  createBuffer(_c: number, n: number, rate = this.sampleRate) {
    if (n === 96000 && noiseBufferFailures > 0) {
      noiseBufferFailures--;
      throw new Error("out of memory");
    }
    const data = new Float32Array(n);
    buffers.push({ n, rate, data });
    return {
      length: n,
      sampleRate: rate,
      getChannelData: () => (channelReads++, data),
      copyToChannel: () => {
        channelReads++;
      },
    };
  }
}

// every AudioBuffer made, with its length and rate, and every write into one
let buffers: { n: number; rate: number; data: Float32Array }[] = [];
let channelReads = 0;

let resumeSettles = true;
// when set, every resume() is refused, at once (0) or this many ms after it
let resumeRejectAfter: number | null = null;
let frozenClocks = false;
// how long each resume() call, and each failing construction, holds the page
let resumeCallMs = 0;
let constructCallMs = 0;
// a context that starts running keeps its clock still for this many ms of the
// test clock first (0: it moves at once, by one render quantum)
let clockLagMs = 0;
let suspendSettles = true;
// the next this many noise buffers (96,000 samples) fail to be made
let noiseBufferFailures = 0;
// suspend() calls held open until a test lets them go
let heldSuspends: (() => void)[] = [];
// resume() calls held open until settle() lets the context run
let held: (() => void)[] = [];
const settle = async () => {
  for (const go of held.splice(0)) go();
  await Promise.resolve();
  await Promise.resolve();
};
let contexts: FakeContext[] = [];
let vibrations: (number | number[])[] = [];
let listeners: Map<string, ((e: Event) => void)[]>;
let clock = 0;
let session: { type: string };
let visibility: "visible" | "hidden" = "visible";
let activation: { hasBeenActive: boolean };

// the injected window's own timers, counted, so none can escape the double
let winTimers = 0;

function fakeWindow(withVibrate = true) {
  return {
    setTimeout: (f: () => void, ms?: number) => {
      winTimers++;
      return setTimeout(f, ms);
    },
    clearTimeout: (id: number) => clearTimeout(id),
    AudioContext: class extends FakeContext {
      constructor() {
        super();
        contexts.push(this);
      }
    },
    navigator: {
      audioSession: session,
      userActivation: activation,
      ...(withVibrate
        ? { vibrate: (p: number | number[]) => (vibrations.push(p), true) }
        : {}),
    },
    document: {
      get visibilityState() {
        return visibility;
      },
      addEventListener: (t: string, f: () => void) =>
        docListeners.set(t, [...(docListeners.get(t) ?? []), f]),
      removeEventListener: (t: string, f: () => void) =>
        docListeners.set(
          t,
          (docListeners.get(t) ?? []).filter((g) => g !== f),
        ),
    },
    addEventListener: (
      t: string,
      f: (e: Event) => void,
      o?: { capture?: boolean },
    ) => {
      listeners.set(t, [...(listeners.get(t) ?? []), f]);
      phases.set(t, [...(phases.get(t) ?? []), o?.capture ? "capture" : "bubble"]);
    },
    removeEventListener: (t: string, f: (e: Event) => void) =>
      listeners.set(
        t,
        (listeners.get(t) ?? []).filter((g) => g !== f),
      ),
  } as unknown as Window & typeof globalThis;
}

let docListeners: Map<string, (() => void)[]>;
// the phase each window listener was added for, by event type
let phases: Map<string, string[]>;

function setVisibility(v: "visible" | "hidden") {
  visibility = v;
  for (const f of docListeners.get("visibilitychange") ?? []) f();
}

function gesture(type = "click", isTrusted = true) {
  if (isTrusted && type !== "pointerdown") activation.hasBeenActive = true;
  for (const f of listeners.get(type) ?? []) f({ isTrusted } as Event);
}

function memoryStore(init: Partial<Record<"sound" | "haptics", boolean>> = {}) {
  const data = { ...init };
  const store: FeelStorage & { data: typeof data } = {
    data,
    get: (k) => data[k],
    set: (k, v) => {
      data[k] = v;
    },
  };
  return store;
}

// a made engine, with its noise already prepared (the timers run out); the
// tests of the noise itself call createFeel directly
function make(opts: { store?: FeelStorage; vibrate?: boolean } = {}) {
  const feel = createFeel({
    storage: opts.store,
    win: fakeWindow(opts.vibrate ?? true),
    now: () => clock,
  });
  vi.runAllTimers();
  return feel;
}

// an engine as the app makes it, before its noise timers have run
function bare(store?: FeelStorage) {
  return createFeel({ storage: store, win: fakeWindow(), now: () => clock });
}

const sounds = () => contexts[0]?.started.length ?? 0;

beforeEach(() => {
  vi.useFakeTimers();
  resumeSettles = true;
  resumeRejectAfter = null;
  frozenClocks = false;
  resumeCallMs = 0;
  constructCallMs = 0;
  clockLagMs = 0;
  held = [];
  suspendSettles = true;
  heldSuspends = [];
  noiseBufferFailures = 0;
  written = { f: [], peak: [] };
  buffers = [];
  contextRate = 48000;
  channelReads = 0;
  refuseNodes = false;
  winTimers = 0;
  docListeners = new Map();
  phases = new Map();
  contexts = [];
  vibrations = [];
  listeners = new Map();
  clock = 1000;
  session = { type: "auto" };
  visibility = "visible";
  activation = { hasBeenActive: false };
});

afterEach(() => {
  vi.useRealTimers();
});

test("nothing is made at creation: no context until a trusted gesture", () => {
  make();
  assert.equal(contexts.length, 0);
  gesture("click", false);
  assert.equal(contexts.length, 0);
  gesture("click");
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, "running");
  assert.equal(session.type, "ambient");
});

test("a cue before the first gesture plays nothing and is not kept for later", () => {
  const feel = make();
  feel.cue("toggle-on");
  assert.equal(contexts.length, 0);
  gesture();
  assert.equal(sounds(), 1); // the one-sample prime only
});

test("a cue plays at +5 ms after the gesture has started audio", () => {
  const feel = make();
  gesture();
  const primed = sounds();
  contexts[0].currentTime = 2;
  feel.cue("select");
  const notes = contexts[0].started.slice(primed);
  assert.ok(notes.length > 0);
  assert.ok(notes.every((n) => Math.abs(n.at - 2.005) < 1e-9));
});

// audio started by a click, then put to sleep (the first resume has settled)
async function asleep() {
  const feel = make();
  gesture();
  await settle();
  const c = contexts[0]!;
  c.state = "suspended";
  resumeSettles = false;
  return { feel, c, before: c.started.length };
}

test("a cue on a sleeping context waits for resume and plays when it runs within 150 ms", async () => {
  const { feel, c, before } = await asleep();
  const resumes = c.resumes;
  feel.cue("toggle-on");
  assert.equal(c.started.length, before);
  assert.equal(c.resumes, resumes + 1);
  clock += 150;
  await settle();
  assert.equal(c.started.length - before, 6); // clack: six notes
});

test("a cue whose context runs later than 150 ms after the ask is dropped", async () => {
  const { feel, c, before } = await asleep();
  feel.cue("toggle-on");
  clock += 151;
  await settle();
  assert.equal(c.started.length, before);
});

test("only the latest cue waits: never two, never a queue", async () => {
  const { feel, c, before } = await asleep();
  feel.cue("toggle-on");
  clock += 40;
  feel.cue("copy");
  clock += 40;
  await settle();
  assert.equal(c.started.length - before, 3); // ratchet alone: three notes
});

test("a press wakes a sleeping context before its control asks for the cue", async () => {
  const { c } = await asleep();
  const resumes = c.resumes;
  gesture("pointerdown");
  assert.equal(c.resumes, resumes + 1);
});

test("Sounds off drops the waiting cue", async () => {
  const { feel, c, before } = await asleep();
  feel.cue("toggle-on");
  feel.setSound(false);
  await settle();
  assert.equal(c.started.length, before);
});

test("the same cue plays at most once per 80 ms", () => {
  const feel = make();
  gesture();
  const base = sounds();
  feel.cue("select");
  const one = sounds() - base;
  clock += 79;
  feel.cue("select");
  assert.equal(sounds() - base, one);
  clock += 1;
  feel.cue("select");
  assert.equal(sounds() - base, one * 2);
});

test("any two cues are 30 ms apart; the later one is dropped", () => {
  const feel = make();
  gesture();
  const base = sounds();
  feel.cue("toggle-on");
  const after = sounds();
  clock += 29;
  feel.cue("copy");
  assert.equal(sounds(), after);
  clock += 1;
  feel.cue("copy");
  assert.ok(sounds() > after);
  assert.ok(after > base);
});

test("fills within 1 s make one sent cue", () => {
  const feel = make();
  gesture();
  const base = sounds();
  feel.cue("sent");
  const one = sounds() - base;
  for (let i = 0; i < 5; i++) {
    clock += 150;
    feel.cue("sent");
  }
  assert.equal(sounds() - base, one);
  clock = 1000 + 1000;
  feel.cue("sent");
  assert.equal(sounds() - base, one * 2);
});

test("received plays at most once per 3 s", () => {
  const feel = make();
  gesture();
  const base = sounds();
  feel.cue("received");
  const one = sounds() - base;
  clock += 2999;
  feel.cue("received");
  assert.equal(sounds() - base, one);
  clock += 1;
  feel.cue("received");
  assert.equal(sounds() - base, one * 2);
});

test("event cues need audio started earlier and a visible page", () => {
  const feel = make();
  feel.cue("sent");
  feel.cue("warning");
  assert.equal(contexts.length, 0);
  assert.equal(vibrations.length, 0);
  gesture();
  visibility = "hidden";
  const base = sounds();
  clock += 2000;
  feel.cue("sent");
  feel.cue("toggle-on");
  assert.equal(sounds(), base);
  assert.equal(vibrations.length, 0);
});

test("Android patterns follow the table and Haptics off stops them", () => {
  const feel = make();
  gesture();
  feel.cue("toggle-on");
  clock += 100;
  feel.cue("confirm");
  clock += 100;
  feel.cue("sheet-close"); // no pattern
  assert.deepEqual(vibrations, [[8, 90, 8], 14]);
  feel.setHaptics(false);
  clock += 100;
  feel.cue("error");
  assert.equal(vibrations.length, 2);
});

test("with Sounds off, an event cue still vibrates once the person has used the page", () => {
  const feel = make({ store: memoryStore({ sound: false }) });
  feel.cue("warning");
  assert.deepEqual(vibrations, []);
  activation.hasBeenActive = true;
  clock += 100;
  feel.cue("warning");
  assert.deepEqual(vibrations, [[24, 80, 24]]);
  assert.equal(contexts.length, 0);
});

test("before audio has started, presses do nothing; the first click starts it after the control", () => {
  const feel = make();
  gesture("pointerdown");
  gesture("mousedown");
  gesture("keydown");
  assert.equal(contexts.length, 0);
  // a tab that chooses on the press asks before the click: dropped, not kept
  feel.cue("select");
  gesture("click");
  assert.equal(contexts.length, 1);
  assert.equal(sounds(), 1); // the prime only
  // presses listen in the capture phase; the click that starts audio bubbles
  assert.deepEqual(phases.get("click"), ["bubble"]);
  for (const t of ["pointerdown", "mousedown", "keydown"])
    assert.deepEqual(phases.get(t), ["capture"]);
  assert.equal(phases.get("pointerup"), undefined);
  assert.equal(phases.get("touchend"), undefined);
});

test("the first unlock listens on the window itself, in the bubble phase, never on the document", () => {
  make();
  assert.deepEqual(phases.get("click"), ["bubble"]);
  assert.equal(docListeners.get("click"), undefined);
  // the window's listener alone starts audio
  for (const f of listeners.get("click") ?? []) f({ isTrusted: true } as Event);
  assert.equal(contexts.length, 1);
});

test("a trusted click the page default-prevented still unlocks", () => {
  make();
  const click = { isTrusted: true, defaultPrevented: true, target: null } as unknown as Event;
  for (const f of listeners.get("click") ?? []) f(click);
  assert.equal(contexts.length, 1);
  assert.equal(sounds(), 1); // primed
});

test("once audio has started, a press on a sleeping context only resumes it", async () => {
  const { c } = await asleep();
  const made = contexts.length;
  const primed = c.started.length;
  gesture("mousedown");
  assert.equal(c.resumes, 2);
  assert.equal(contexts.length, made);
  assert.equal(c.started.length, primed);
});

test("no vibrate API (iPhone, desktop): nothing is called and nothing throws", () => {
  const feel = make({ vibrate: false });
  gesture();
  feel.cue("toggle-on");
  assert.equal(vibrations.length, 0);
});

test("Sounds off: no context made, no sound, the switch is stored", () => {
  const store = memoryStore({ sound: false });
  const feel = make({ store });
  gesture();
  assert.equal(contexts.length, 0);
  feel.cue("toggle-on");
  assert.equal(contexts.length, 0);
  assert.equal(feel.isSoundOn(), false);
  feel.setSound(true);
  assert.equal(store.data.sound, true);
  assert.equal(contexts.length, 1);
});

test("both switches default on", () => {
  const feel = make({ store: memoryStore() });
  assert.equal(feel.isSoundOn(), true);
  assert.equal(feel.isHapticsOn(), true);
});

// the idle time before suspending, as feel.ts sets it (Infinity: never while visible)
const IDLE = (() => {
  const m = readFileSync(join(__dirname, "feel.ts"), "utf8").match(
    /^const IDLE_SUSPEND_MS = (Infinity|[\d_]+);$/m,
  );
  assert.ok(m);
  return m[1] === "Infinity" ? Infinity : Number(m[1]!.replace(/_/g, ""));
})();

test("the idle time before suspending is one of the three allowed", () => {
  assert.ok([1000, 30000, Infinity].includes(IDLE));
});

test("while visible the context is suspended IDLE_SUSPEND_MS after the last cue rings out (never, if Infinity)", () => {
  const feel = make();
  gesture();
  feel.cue("select");
  const c = contexts[0]!;
  const rung = 50; // detent rings out well inside this
  if (Number.isFinite(IDLE)) {
    vi.advanceTimersByTime(IDLE - 100);
    assert.equal(c.suspends, 0);
    vi.advanceTimersByTime(100 + rung + 200);
    assert.equal(c.suspends, 1);
    assert.equal(c.state, "suspended");
  } else {
    vi.advanceTimersByTime(10 * 60_000);
    assert.equal(c.suspends, 0);
    assert.equal(c.state, "running");
  }
});

test("an unknown cue name does nothing", () => {
  const feel = make();
  gesture();
  const base = sounds();
  feel.cue("toString" as CueName);
  feel.cue("nope" as CueName);
  assert.equal(sounds(), base);
});

test("the first-load stub imports nothing at load and only fetches the engine on loadFeel", () => {
  const src = readFileSync(join(__dirname, "index.ts"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const statics = code.match(/^\s*import\s+(?!type\b)[^;]*;/gm) ?? [];
  assert.deepEqual(statics, []);
  const dynamic = code.match(/import\(/g) ?? [];
  assert.equal(dynamic.length, 1);
  assert.match(code, /export function loadFeel[\s\S]*import\("\.\/feel"\)/);
});

test("the stub's cue is a silent no-op that never throws before the engine", async () => {
  vi.resetModules();
  const stub = await import("./index");
  assert.equal(stub.cue("toggle-on"), undefined);
  assert.doesNotThrow(() => stub.cue("nope" as CueName));
  assert.equal(stub.isSoundOn(), true);
  assert.equal(stub.isHapticsOn(), true);
});

test("at load the stub only listens for gestures: no engine, no context", async () => {
  vi.useRealTimers();
  vi.resetModules();
  let loads = 0;
  const asked: string[] = [];
  let created = 0;
  vi.doMock("./feel", () => {
    loads++;
    return {
      createFeel: () => (created++, {
        cue: (n: string) => asked.push(n),
        setSound() {},
        setHaptics() {},
        isSoundOn: () => true,
        isHapticsOn: () => true,
        unlock() {},
      }),
    };
  });
  const on = new Map<string, (e: Event) => void>();
  const made = FakeContext.made;
  vi.stubGlobal("window", {
    AudioContext: FakeContext,
    addEventListener: (t: string, f: (e: Event) => void, o: unknown) => {
      assert.deepEqual(o, { capture: true, passive: true });
      on.set(t, f);
    },
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  let t = 10_000;
  const spy = vi.spyOn(performance, "now").mockImplementation(() => t);
  try {
    const stub = await import("./index");
    assert.deepEqual([...on.keys()].sort(), [
      "click",
      "keydown",
      "pointerdown",
      "pointerup",
      "touchend",
    ]);
    assert.equal(loads, 0);
    assert.equal(FakeContext.made, made);
    assert.equal(stub.sinceGesture(), Infinity);

    stub.loadFeel();
    await vi.dynamicImportSettled();
    assert.equal(created, 1); // the recording engine, not the real one
    assert.equal(loads, 1);

    // a value set by code, with no gesture: direct cues stay silent
    stub.cue("toggle-on");
    stub.cue("key");
    stub.cue("delete");
    stub.cue("success");
    on.get("click")!({ isTrusted: false } as Event);
    stub.cue("select");
    assert.deepEqual(asked, ["success"]);

    on.get("pointerdown")!({ isTrusted: true } as Event);
    t += 1000;
    assert.equal(stub.sinceGesture(), 1000);
    stub.cue("select");
    t += 1;
    stub.cue("copy");
    stub.cue("warning");
    assert.deepEqual(asked, ["success", "select", "warning"]);
    // each key of a keypad is its own press (one cue per press)
    on.get("pointerdown")!({ isTrusted: true } as Event);
    stub.cue("key");
    on.get("pointerdown")!({ isTrusted: true } as Event);
    stub.cue("delete");
    assert.deepEqual(asked, ["success", "select", "warning", "key", "delete"]);
    assert.equal(FakeContext.made, made);
  } finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
    vi.doUnmock("./feel");
    // let the unmock take effect now: queued with the next test's doMock, the
    // two are resolved together and the unmock can undo that mock
    await import("./feel");
  }
});

test("the stub passes one cue per press: the first one asked", async () => {
  vi.useRealTimers();
  vi.resetModules();
  const asked: string[] = [];
  let created = 0;
  vi.doMock("./feel", () => ({
    createFeel: () => (created++, {
      cue: (n: string) => asked.push(n),
      setSound() {},
      setHaptics() {},
      isSoundOn: () => true,
      isHapticsOn: () => true,
      unlock() {},
    }),
  }));
  const on = new Map<string, (e: Event) => void>();
  vi.stubGlobal("window", {
    addEventListener: (t: string, f: (e: Event) => void) => on.set(t, f),
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  let t = 50_000;
  const spy = vi.spyOn(performance, "now").mockImplementation(() => t);
  const fire = (type: string, extra: Record<string, unknown> = {}) =>
    on.get(type)!({ isTrusted: true, ...extra } as unknown as Event);
  const take = () => asked.splice(0);
  try {
    const stub = await import("./index");
    stub.loadFeel();
    await vi.dynamicImportSettled();
    assert.equal(created, 1); // the recording engine, not the real one

    // no gesture in the last 1,000 ms: no direct cue passes
    stub.cue("press");
    assert.deepEqual(take(), []);
    fire("pointerdown");
    t += 1001;
    stub.cue("toggle-on");
    assert.deepEqual(take(), []);

    // two direct cues in one press: the second is dropped, however the
    // press's own pointerup, touchend and click fall between them
    t += 5000;
    fire("pointerdown");
    t += 10;
    fire("pointerup");
    fire("touchend");
    fire("click");
    stub.cue("side-change");
    t += 80;
    stub.cue("sheet-open");
    stub.cue("select");
    assert.deepEqual(take(), ["side-change"]);

    // a new press passes again
    t += 500;
    fire("pointerdown");
    stub.cue("sheet-close");
    assert.deepEqual(take(), ["sheet-close"]);

    // an outcome cue after a direct cue in one press passes
    t += 500;
    fire("pointerdown");
    stub.cue("press");
    t += 50;
    stub.cue("success");
    assert.deepEqual(take(), ["press", "success"]);

    // a direct cue after an outcome cue in one press is dropped
    t += 500;
    fire("pointerdown");
    stub.cue("success");
    t += 13;
    stub.cue("copy");
    assert.deepEqual(take(), ["success"]);

    // event cues are never held back, even in a press that has its cue
    stub.cue("warning");
    stub.cue("sent");
    assert.deepEqual(take(), ["warning", "sent"]);

    // a held key repeating is not a new press; a key going down again is
    t += 500;
    fire("keydown", { repeat: false });
    stub.cue("select");
    t += 40;
    fire("keydown", { repeat: true });
    stub.cue("select");
    assert.deepEqual(take(), ["select"]);
    t += 40;
    fire("keydown", { repeat: false });
    stub.cue("select");
    assert.deepEqual(take(), ["select"]);

    // an untrusted pointerdown is not a press
    t += 500;
    on.get("pointerdown")!({ isTrusted: false } as Event);
    stub.cue("toggle-off");
    assert.deepEqual(take(), []);

    // the window runs from the last gesture: a slider released 3 s after its
    // press still has its one cue
    t += 500;
    fire("pointerdown");
    t += 3000;
    fire("pointerup");
    stub.cue("select");
    assert.deepEqual(take(), ["select"]);
  } finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
    vi.doUnmock("./feel");
    // let the unmock take effect now: queued with the next test's doMock, the
    // two are resolved together and the unmock can undo that mock
    await import("./feel");
  }
});

/* A fresh first-load stub over a recording engine, with its window listeners
   fired by hand and its clock moved by hand. */
type Stub = typeof import("./index");
async function withStub(
  run: (s: {
    stub: Stub;
    fire: (type: string, extra?: Record<string, unknown>) => void;
    untrusted: (type: string) => void;
    advance: (ms: number) => void;
    take: () => string[];
  }) => void,
) {
  vi.useRealTimers();
  vi.resetModules();
  const asked: string[] = [];
  let created = 0;
  vi.doMock("./feel", () => ({
    createFeel: () => (created++, {
      cue: (n: string) => asked.push(n),
      setSound() {},
      setHaptics() {},
      isSoundOn: () => true,
      isHapticsOn: () => true,
      unlock() {},
    }),
  }));
  const on = new Map<string, (e: Event) => void>();
  vi.stubGlobal("window", {
    addEventListener: (t: string, f: (e: Event) => void) => on.set(t, f),
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
  let t = 50_000;
  const spy = vi.spyOn(performance, "now").mockImplementation(() => t);
  try {
    const stub = await import("./index");
    stub.loadFeel();
    await vi.dynamicImportSettled();
    assert.equal(created, 1); // the recording engine, not the real one
    run({
      stub,
      fire: (type, extra = {}) => {
        const f = on.get(type);
        assert.ok(f, `the stub listens for ${type}`);
        f({ isTrusted: true, ...extra } as unknown as Event);
      },
      untrusted: (type) => on.get(type)!({ isTrusted: false } as Event),
      advance: (ms) => {
        t += ms;
      },
      take: () => asked.splice(0),
    });
  } finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
    vi.doUnmock("./feel");
    // let the unmock take effect now: queued with the next test's doMock, the
    // two are resolved together and the unmock can undo that mock
    await import("./feel");
  }
}

test("a touch tap is one press: a cue at mousedown and one in the click give 1", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("pointerdown");
    advance(4);
    fire("pointerup");
    fire("touchend");
    advance(3);
    stub.cue("select"); // asked at mousedown, as the tabs choose
    advance(5);
    fire("click");
    stub.cue("sheet-open"); // asked in the click's handler
    assert.deepEqual(take(), ["select"]);
  });
});

test("a mouse click is one press: a cue at mousedown and one after the click give 1", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("pointerdown");
    advance(3);
    stub.cue("select"); // mousedown
    advance(60);
    fire("pointerup");
    fire("click");
    stub.cue("mode-change");
    assert.deepEqual(take(), ["select"]);
  });
});

test("two bare clicks 300 ms apart (assistive activation) are two presses: 2", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("click");
    stub.cue("press");
    advance(300);
    fire("click");
    stub.cue("press");
    assert.deepEqual(take(), ["press", "press"]);
  });
});

test("Enter held on a button is one press: its repeated keydowns and clicks give 1", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("keydown", { repeat: false });
    fire("click");
    stub.cue("press");
    for (let i = 0; i < 3; i++) {
      advance(33);
      fire("keydown", { repeat: true });
      fire("click");
      stub.cue("press");
    }
    assert.deepEqual(take(), ["press"]);
  });
});

test("a drag with no click, then a bare click 400 ms later: the click joins the open press, 1", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("pointerdown");
    advance(250);
    fire("pointerup"); // moved off: no click
    advance(400);
    fire("click");
    stub.cue("select");
    // the drag passed no cue, so the click's is the press's first
    assert.deepEqual(take(), ["select"]);
  });
});

test("an untrusted click starts nothing; with no trusted gesture in the window the cue is refused", async () => {
  await withStub(({ stub, fire, untrusted, advance, take }) => {
    untrusted("click");
    stub.cue("press");
    assert.deepEqual(take(), []);
    fire("pointerdown");
    stub.cue("select");
    untrusted("click");
    stub.cue("press");
    assert.deepEqual(take(), ["select"]);
    advance(1001);
    untrusted("click");
    stub.cue("press");
    assert.deepEqual(take(), []);
  });
});

test("a label's click and the click sent on to its control are one press: 1", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("pointerdown");
    advance(40);
    fire("pointerup");
    fire("click"); // the label
    stub.cue("toggle-on");
    fire("click"); // its control, at the same clock reading
    stub.cue("toggle-on");
    assert.deepEqual(take(), ["toggle-on"]);
    // the same with no pointer (assistive activation of the label)
    advance(2000);
    fire("click");
    stub.cue("toggle-off");
    fire("click");
    stub.cue("toggle-off");
    assert.deepEqual(take(), ["toggle-off"]);
  });
});

test("a bare click joins the press closed by a click up to 50 ms before it, and starts one after", async () => {
  await withStub(({ stub, fire, advance, take }) => {
    fire("click");
    stub.cue("select");
    advance(50);
    fire("click");
    stub.cue("select");
    assert.deepEqual(take(), ["select"]);
    advance(51);
    fire("click");
    stub.cue("select");
    assert.deepEqual(take(), ["select"]);
  });
});

test("the engine module does nothing at evaluation", async () => {
  const made = FakeContext.made;
  vi.resetModules();
  await import("./feel");
  assert.equal(FakeContext.made, made);
  const src = readFileSync(join(__dirname, "feel.ts"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.deepEqual(code.match(/^\s*import\s+(?!type\b)[^;]*;/gm) ?? [], []);
  assert.doesNotMatch(code, /HTMLAudioElement|new Audio\(/);
});

test("the stub's feel.ts sha256 line matches the engine's bytes", () => {
  const engine = readFileSync(join(__dirname, "feel.ts"));
  const stub = readFileSync(join(__dirname, "index.ts"), "utf8");
  const line = stub.match(/^\/\/ feel\.ts sha256 ([0-9a-f]{64})$/m);
  assert.ok(line);
  assert.equal(line[1], createHash("sha256").update(engine).digest("hex"));
});

function heard(feel: ReturnType<typeof make>, name: CueName) {
  written = { f: [], peak: [] };
  feel.cue(name);
  return written;
}

test("key is Detent at half volume; delete is the same a fourth lower", () => {
  const feel = make();
  gesture();
  const detent = heard(feel, "select");
  assert.ok(detent.f.length > 0 && detent.peak.length > 0);
  clock += 100;
  const key = heard(feel, "key");
  clock += 100;
  const del = heard(feel, "delete");
  const close = (a: number[], b: number[]) =>
    assert.deepEqual(
      a.map((x) => +x.toFixed(9)),
      b.map((x) => +x.toFixed(9)),
    );
  close(key.f, detent.f);
  close(
    key.peak,
    detent.peak.map((x) => x * 0.5),
  );
  close(
    del.f,
    detent.f.map((x) => x * 0.75),
  );
  close(
    del.peak,
    detent.peak.map((x) => x * 0.5),
  );
});

test("Android: 4 ms on each key and delete", () => {
  const feel = make();
  gesture();
  feel.cue("key");
  clock += 20;
  feel.cue("delete");
  assert.deepEqual(vibrations, [4, 4]);
});

test("twelve key cues 20 ms apart all play; the thirteenth in the second is dropped", () => {
  const feel = make();
  gesture();
  for (let i = 0; i < 13; i++) {
    feel.cue(i % 4 === 3 ? "delete" : "key");
    clock += 20;
  }
  assert.equal(vibrations.length, 12);
});

test("the twelve-a-second window slides: one more plays once the oldest is a second old", () => {
  const feel = make();
  gesture();
  const first = clock;
  for (let i = 0; i < 12; i++) {
    feel.cue("key");
    clock += 20;
  }
  clock = first + 999;
  feel.cue("key");
  assert.equal(vibrations.length, 12);
  clock = first + 1000;
  feel.cue("key");
  assert.equal(vibrations.length, 13);
  feel.cue("delete");
  assert.equal(vibrations.length, 13);
});

test("key cues neither block nor are blocked by the other cues", () => {
  const feel = make();
  gesture();
  feel.cue("key");
  clock += 10;
  feel.cue("select");
  clock += 10;
  feel.cue("key");
  assert.deepEqual(vibrations, [4, 6, 4]);
  // and select still holds its own 80 ms and the 30 ms gap to other cues
  clock += 10;
  feel.cue("select");
  feel.cue("copy");
  assert.deepEqual(vibrations, [4, 6, 4]);
});

test("key and delete wait for a visible page like every cue", () => {
  const feel = make();
  gesture();
  visibility = "hidden";
  feel.cue("key");
  feel.cue("delete");
  assert.deepEqual(vibrations, []);
});

/* The noise is made off every caller's path: on the window's own timers,
   from createFeel, in slices, with no context; a cue never makes it. */

test("a first noise cue after the prepare timers have run does no fill inside cue()", () => {
  const feel = bare();
  vi.runAllTimers();
  gesture(); // the context is made; the finished noise is copied into it
  const random = vi.spyOn(Math, "random");
  const reads = channelReads;
  const made = buffers.length;
  try {
    feel.cue("select");
    // one random start offset per noise note, as before; no 96,000-sample loop
    assert.equal(random.mock.calls.length, 1);
    assert.equal(channelReads, reads);
    assert.equal(buffers.length, made);
    assert.ok(sounds() > 1);
  } finally {
    random.mockRestore();
  }
});

test("the noise is two seconds at 48 kHz, made in slices on the window's timers, with no context", () => {
  bare();
  assert.equal(contexts.length, 0);
  assert.equal(vi.getTimerCount(), 1);
  const random = vi.spyOn(Math, "random");
  try {
    vi.runOnlyPendingTimers();
    assert.equal(random.mock.calls.length, 8192);
    vi.runAllTimers();
    assert.equal(random.mock.calls.length, 96000);
  } finally {
    random.mockRestore();
  }
  assert.equal(winTimers, 12);
  assert.equal(contexts.length, 0);
  assert.equal(buffers.length, 0);
});

test("the engine's timers are the window's own; none without a window", () => {
  const src = readFileSync(join(__dirname, "feel.ts"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.deepEqual(code.match(/(?<![.\w])(setTimeout|clearTimeout)\(/g) ?? [], []);
  createFeel({ now: () => clock });
  assert.equal(vi.getTimerCount(), 0);
});

test("a cue before the noise is ready returns at once, fills nothing and throws nothing", () => {
  const feel = bare();
  gesture();
  const random = vi.spyOn(Math, "random");
  try {
    assert.doesNotThrow(() => feel.cue("select"));
    assert.equal(random.mock.calls.length, 0);
  } finally {
    random.mockRestore();
  }
  assert.equal(sounds(), 1); // the prime only
});

test("a cue before the noise takes the waiting slot: it plays if the noise is ready within 150 ms", () => {
  const feel = bare();
  gesture();
  feel.cue("select");
  clock += 150;
  vi.runAllTimers();
  assert.equal(sounds(), 1 + 2); // the prime, then detent
  assert.equal(buffers.filter((b) => b.n === 96000).length, 1);
});

test("a cue before the noise is dropped if the noise comes later than 150 ms", () => {
  const feel = bare();
  gesture();
  feel.cue("select");
  clock += 151;
  vi.runAllTimers();
  assert.equal(sounds(), 1);
});

test("before the noise, only the latest cue waits", () => {
  const feel = bare();
  gesture();
  feel.cue("toggle-on");
  clock += 40;
  feel.cue("copy");
  vi.runAllTimers();
  assert.equal(sounds(), 1 + 3); // the prime, then ratchet alone
});

test("Sounds off makes no noise; the tap that turns it on starts the noise and is heard", () => {
  const feel = bare(memoryStore({ sound: false }));
  assert.equal(vi.getTimerCount(), 0);
  activation.hasBeenActive = true;
  feel.setSound(true); // inside the switch's tap: the context is made
  feel.cue("toggle-on");
  assert.equal(sounds(), 1);
  clock += 20;
  vi.runAllTimers();
  assert.equal(sounds(), 1 + 6); // the prime, then clack
});

test("Sounds off stops a noise in the making; Sounds on carries it on", () => {
  const feel = bare();
  const random = vi.spyOn(Math, "random");
  try {
    vi.runOnlyPendingTimers();
    vi.runOnlyPendingTimers();
    feel.setSound(false);
    assert.equal(vi.getTimerCount(), 0);
    assert.equal(random.mock.calls.length, 2 * 8192);
    feel.setSound(true);
    vi.runAllTimers();
    assert.equal(random.mock.calls.length, 96000);
  } finally {
    random.mockRestore();
  }
});

test("any context rate: the noise is a 48 kHz buffer the context resamples", () => {
  const feel = bare();
  vi.runAllTimers();
  contextRate = 44100;
  gesture();
  feel.cue("select");
  assert.equal(contexts[0]!.sampleRate, 44100);
  const noise = buffers.filter((b) => b.n > 1);
  assert.deepEqual(
    noise.map((b) => [b.n, b.rate]),
    [[96000, 48000]],
  );
  assert.ok(noise[0]!.data.some((x) => x !== 0));
  assert.ok(sounds() > 1);
});

test("a render that throws inside the resume callback leaves no unhandled rejection", async () => {
  const seen: unknown[] = [];
  const onReject = (e: unknown) => seen.push(e);
  process.on("unhandledRejection", onReject);
  try {
    const { feel, c, before } = await asleep();
    refuseNodes = true;
    assert.doesNotThrow(() => feel.cue("select"));
    clock += 20;
    await settle();
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(c.started.length, before);
    assert.deepEqual(seen, []);
  } finally {
    process.off("unhandledRejection", onReject);
  }
});

test("a hidden page lets go of the context once the last cue has rung out", async () => {
  const feel = make();
  gesture();
  await settle();
  feel.cue("select");
  const c = contexts[0]!;
  setVisibility("hidden");
  vi.advanceTimersByTime(60);
  assert.equal(c.suspends, 1);
  // and visible again, a press wakes it as before
  setVisibility("visible");
  gesture("pointerdown");
  assert.equal(c.state, "running");
});

/* Hygiene: one prime, one pending resume, a failed context closed, and a
   pause before trying again. */

test("the prime happens once, at the first unlock, never again", async () => {
  const { c } = await asleep();
  const primes = () => buffers.filter((b) => b.n === 1).length;
  assert.equal(primes(), 1);
  gesture("pointerdown");
  gesture("click");
  gesture("click");
  await settle();
  c.state = "suspended";
  gesture("click");
  assert.equal(primes(), 1);
});

test("at most one resume() is pending; the waiting cue rides it", async () => {
  const { feel, c, before } = await asleep();
  gesture("pointerdown");
  gesture("mousedown");
  gesture("click");
  feel.cue("select");
  assert.equal(c.resumes, 2); // the first unlock's, then this tap's one
  assert.equal(held.length, 1);
  clock += 20;
  await settle();
  assert.equal(c.started.length - before, 2); // detent
  // settled: the next sleep can be woken again
  c.state = "suspended";
  gesture("pointerdown");
  assert.equal(c.resumes, 3);
});

let gainThrows = false;
let constructions = 0;
// the test clock at each construction
let constructionTimes: number[] = [];
let closes = 0;

function failingWindow() {
  const w = fakeWindow() as unknown as { AudioContext: unknown };
  w.AudioContext = class extends FakeContext {
    constructor() {
      super();
      constructions++;
      constructionTimes.push(clock);
      clock += constructCallMs;
      if (!gainThrows) throw new Error("no audio");
    }
    createGain(): FakeNode {
      throw new Error("no gain");
    }
    close() {
      closes++;
      return Promise.resolve();
    }
  };
  return w as unknown as Window & typeof globalThis;
}

test("a context made before a failure is closed, not kept", () => {
  gainThrows = true;
  constructions = 0;
  closes = 0;
  try {
    const feel = createFeel({ win: failingWindow(), now: () => clock });
    vi.runAllTimers();
    gesture("click");
    assert.equal(constructions, 1);
    assert.equal(closes, 1);
    assert.doesNotThrow(() => feel.cue("select"));
  } finally {
    gainThrows = false;
  }
});

test("a construction that throws is an unanswered ask: a tap every 2 s for 200 s makes exactly 2, at least 60 s apart, then none", async () => {
  constructions = 0;
  constructionTimes = [];
  createFeel({ win: failingWindow(), now: () => clock });
  vi.runAllTimers();
  gesture("click");
  assert.equal(constructions, 1);
  await tapEvery(2000, 200_000);
  assert.equal(constructions, 2);
  assert.ok(constructionTimes[1]! - constructionTimes[0]! >= 60_000);
});

/* A start that is never answered is asked for again at most once, 60 s
   later, and a page shown again is resumed without waiting for a press. */

test("a resume that never settles: within 60 s no new ask; after it, a press asks again and a cue plays once it runs", async () => {
  const { feel, c, before } = await asleep();
  gesture("pointerdown"); // asks; this promise is never let go
  const lost = held.splice(0);
  assert.equal(c.resumes, 2);
  assert.equal(lost.length, 1);
  clock += 59_999;
  gesture("pointerdown");
  assert.equal(c.resumes, 2);
  clock += 1; // 60 s after the lost ask
  gesture("pointerdown");
  assert.equal(c.resumes, 3);
  feel.cue("select");
  clock += 20;
  await settle(); // this one runs
  assert.equal(c.started.length - before, 2); // detent
});

test("a resume whose promise settles while the context's clock has not moved is no answer: no new ask inside 60 s, and after an answered first unlock asks stay 60 s apart", async () => {
  const { c } = await asleep(); // the first unlock was answered
  frozenClocks = true;
  gesture("pointerdown"); // asks
  assert.equal(c.resumes, 2);
  await settle(); // the promise settles and the state reads running, the clock still
  c.state = "suspended";
  clock += 100;
  gesture("pointerdown"); // the ask is open: nothing new
  assert.equal(c.resumes, 2);
  clock += 60_000;
  gesture("pointerdown"); // 60 s on: the second ask
  assert.equal(c.resumes, 3);
  await settle();
  c.state = "suspended";
  clock += 59_000;
  gesture("pointerdown"); // inside 60 s of the last: nothing
  assert.equal(c.resumes, 3);
  clock += 1000;
  gesture("pointerdown"); // audio has answered on this page: spaced, never ended
  assert.equal(c.resumes, 4);
});

test("shown again after being hidden, the context is resumed once with no gesture", async () => {
  const { c } = await asleep();
  const resumes = c.resumes;
  setVisibility("hidden");
  setVisibility("visible");
  assert.equal(c.resumes, resumes + 1);
  assert.equal(contexts.length, 1);
  assert.equal(listeners.get("pointerdown")?.length, 1);
});

test("shown again before the first unlock, nothing is resumed or made", () => {
  make();
  setVisibility("hidden");
  setVisibility("visible");
  assert.equal(contexts.length, 0);
});

test("shown again with Sounds off, nothing is resumed", async () => {
  const { feel, c } = await asleep();
  feel.setSound(false);
  const resumes = c.resumes;
  setVisibility("hidden");
  setVisibility("visible");
  assert.equal(c.resumes, resumes);
});

test("shown again and resumed with no cue, it is suspended again after the idle time", async () => {
  const { c } = await asleep();
  vi.advanceTimersByTime(IDLE + 1000); // the unlock's own suspend timer runs out
  const suspends = c.suspends;
  setVisibility("hidden");
  setVisibility("visible");
  await settle(); // the resume completes
  assert.equal(c.state, "running");
  vi.advanceTimersByTime(IDLE - 100);
  assert.equal(c.suspends, suspends);
  vi.advanceTimersByTime(200);
  assert.equal(c.suspends, suspends + 1);
});

test("hidden while a suspend timer is pending, it still suspends as soon as the cue has rung out", async () => {
  const feel = make();
  gesture();
  await settle();
  feel.cue("select");
  const c = contexts[0]!;
  assert.ok(vi.getTimerCount() >= 1); // the idle time's timer
  vi.advanceTimersByTime(10);
  setVisibility("hidden");
  vi.advanceTimersByTime(60);
  assert.equal(c.suspends, 1);
});

test("a cue dropped on hide is not played when the page is shown again", async () => {
  const { feel, c, before } = await asleep();
  feel.cue("select"); // waits on the resume
  setVisibility("hidden");
  setVisibility("visible");
  clock += 20;
  await settle();
  assert.equal(c.started.length, before);
});

/* A suspend() that never settles does not hold cues back for good: after
   1,000 ms the context's own state is read again. */

// audio started and running, then left idle until the idle time asks for a
// suspend whose promise is held open; the state still reads "running"
async function suspendInFlight() {
  const feel = make();
  gesture();
  await settle();
  const c = contexts[0]!;
  suspendSettles = false;
  vi.advanceTimersByTime(IDLE + 1000);
  assert.equal(c.suspends, 1);
  assert.equal(heldSuspends.length, 1);
  return { feel, c, before: c.started.length };
}

test("a suspend that never settles: 1.5 s later, the context reading running, a press is heard", async () => {
  const { feel, c, before } = await suspendInFlight();
  clock += 1500;
  gesture("pointerdown");
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent, at once
});

test("a suspend that never settles and the state reads suspended: a press resumes it and is heard", async () => {
  const { feel, c, before } = await suspendInFlight();
  c.state = "suspended";
  clock += 1500;
  const resumes = c.resumes;
  gesture("pointerdown");
  assert.equal(c.resumes, resumes + 1);
  await settle(); // the resume completes
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
});

test("an old suspend settling late, after a newer one was asked, clears nothing newer", async () => {
  const { feel, c, before } = await suspendInFlight();
  const first = heldSuspends.splice(0);
  clock += 1500;
  feel.cue("select"); // past the bound: plays, and its ring-out sets the idle timer again
  assert.equal(c.started.length - before, 2);
  vi.advanceTimersByTime(IDLE + 1000);
  assert.equal(c.suspends, 2); // the newer ask, also held open
  for (const go of first) go(); // the first settles now
  await Promise.resolve();
  await Promise.resolve();
  clock += 100;
  feel.cue("toggle-on"); // inside the newer ask's 1,000 ms: still held back
  await settle();
  assert.equal(c.started.length - before, 2);
});

test("a cue asked while a suspend is in flight waits and rides the wake, as before", async () => {
  const { feel, c, before } = await suspendInFlight();
  resumeSettles = false;
  clock += 20;
  feel.cue("select"); // the state reads "running", but it is stopping
  assert.equal(c.started.length, before);
  assert.equal(held.length, 1); // a resume rides behind the suspend
  c.state = "suspended";
  for (const go of heldSuspends.splice(0)) go();
  await Promise.resolve();
  clock += 20;
  await settle(); // the resume completes
  assert.equal(c.started.length - before, 2); // detent
});

test("a suspend that settles normally: a press right after it resumes and the cue plays at once", async () => {
  const feel = make();
  gesture();
  await settle();
  const c = contexts[0]!;
  vi.advanceTimersByTime(IDLE + 1000); // suspended, the promise settled
  assert.equal(c.state, "suspended");
  await Promise.resolve();
  const before = c.started.length;
  clock += 10; // well inside 1,000 ms of the ask
  gesture("pointerdown");
  await settle();
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
});

/* A failed copy of the noise into the context's buffer is tried again on the
   next click, not left silent until the page is reloaded. */

test("the noise buffer fails once: the next trusted click copies it, and the cue after that is heard", async () => {
  const feel = make();
  noiseBufferFailures = 1;
  gesture(); // the context is made; its noise buffer fails
  await settle();
  const c = contexts[0]!;
  assert.equal(buffers.filter((b) => b.n === 96000).length, 0);
  clock += 1000;
  feel.cue("select"); // no noise: it waits, and is dropped
  clock += 200;
  await settle();
  const before = c.started.length;
  gesture(); // the next click copies the noise
  assert.equal(buffers.filter((b) => b.n === 96000).length, 1);
  clock += 1000;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
});

test("with nothing failing, later clicks make no second noise buffer", async () => {
  make();
  gesture();
  await settle();
  for (let i = 0; i < 5; i++) {
    clock += 500;
    gesture();
  }
  assert.equal(buffers.filter((b) => b.n === 96000).length, 1);
});

/* The start asks. A start the system never answers must end in silence: one
   page makes at most two asks in a row that go unanswered, at least 60 s
   apart, whatever asks (a press, a click, a cue, the page shown, a context
   made). In the simulator where this was seen, the system gave up on an ask
   10 and 11 s after it on the two asks measured; nothing here depends on
   that delay. */

// a trusted tap every `every` ms for `total` ms (the press, then its click),
// the test's clock and the window's timers moving together; `also` runs
// after each tap
async function tapEvery(every: number, total: number, also?: () => void) {
  for (let t = every; t <= total; t += every) {
    clock += every;
    await vi.advanceTimersByTimeAsync(every);
    gesture("pointerdown");
    gesture("click");
    also?.();
    await Promise.resolve();
  }
}

// an engine whose first unlock has been asked for, and never answered
function unanswered() {
  const feel = make();
  resumeSettles = false;
  gesture(); // made, primed and resumed: one ask
  return { feel, c: contexts[0]! };
}

test("resume() never settles: a tap every 2 s for 200 s makes exactly 2 asks, at least 60 s apart, then none", async () => {
  const { c } = unanswered();
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 2);
  assert.ok(c.resumeTimes[1]! - c.resumeTimes[0]! >= 60_000);
  assert.equal(contexts.length, 1);
});

test("resume() refused 12 s after each ask: a tap every 2 s for 200 s makes exactly 2", async () => {
  resumeRejectAfter = 12_000;
  const { c } = unanswered();
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 2);
  assert.ok(c.resumeTimes[1]! - c.resumeTimes[0]! >= 60_000);
});

test("resume() refused at once each time: exactly 2 asks, at least 60 s apart", async () => {
  resumeRejectAfter = 0;
  const { c } = unanswered();
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 2);
  assert.ok(c.resumeTimes[1]! - c.resumeTimes[0]! >= 60_000);
});

test("the first ask unanswered and the second answered: the count starts over, the next cue plays, and ten idle cycles each ask once and are answered", async () => {
  const { feel, c } = unanswered();
  held.splice(0); // never let go
  clock += 60_000;
  await vi.advanceTimersByTimeAsync(60_000);
  resumeSettles = true;
  gesture("pointerdown"); // the second ask: the context runs, its clock moves
  assert.equal(c.resumes, 2);
  await Promise.resolve();
  clock += 20;
  let before = c.started.length;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
  for (let i = 0; i < 10; i++) {
    clock += IDLE + 1000;
    await vi.advanceTimersByTimeAsync(IDLE + 1000); // suspended by the idle time
    assert.equal(c.state, "suspended");
    gesture("pointerdown"); // asks, and is answered
    assert.equal(c.resumes, 3 + i);
    clock += 20;
    before = c.started.length;
    feel.cue("select");
    assert.equal(c.started.length - before, 2);
  }
  assert.equal(c.resumes, 12);
});

test("the page shown again while the first unlock is unanswered asks nothing: 1 ask in 200 s", async () => {
  const { c } = unanswered();
  for (let t = 2000; t <= 200_000; t += 2000) {
    clock += 2000;
    await vi.advanceTimersByTimeAsync(2000);
    setVisibility("hidden");
    setVisibility("visible");
  }
  assert.equal(c.resumes, 1);
});

test("a cue asked from code while the first unlock is unanswered asks nothing: 1 ask in 200 s, and nothing sounds", async () => {
  const { feel, c } = unanswered();
  for (let t = 2000; t <= 200_000; t += 2000) {
    clock += 2000;
    await vi.advanceTimersByTimeAsync(2000);
    feel.cue("select");
  }
  assert.equal(c.resumes, 1);
  assert.equal(c.started.length, 1); // the prime only
});

test("the state reads running while a suspend is in flight: a press still asks, and is answered once it runs", async () => {
  const { feel, c, before } = await suspendInFlight();
  resumeSettles = false;
  const resumes = c.resumes;
  clock += 20;
  gesture("pointerdown"); // reads running, but it is stopping: an ask
  assert.equal(c.resumes, resumes + 1);
  c.state = "suspended";
  for (const go of heldSuspends.splice(0)) go();
  await Promise.resolve();
  clock += 20;
  await settle(); // it runs, and its clock moves: answered
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
  // answered: after the next idle suspend a press asks at once, not 60 s on
  suspendSettles = true;
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000);
  assert.equal(c.state, "suspended");
  gesture("pointerdown");
  assert.equal(c.resumes, resumes + 2);
});

test("two asks unanswered, then the context runs by itself: a cue plays, and after the next idle suspend a press asks once and is answered", async () => {
  const { feel, c } = unanswered();
  clock += 60_000;
  await vi.advanceTimersByTimeAsync(60_000);
  gesture("pointerdown"); // the second ask
  assert.equal(c.resumes, 2);
  clock += 60_000;
  await vi.advanceTimersByTimeAsync(60_000);
  gesture("pointerdown"); // two unanswered in a row: no more asks
  assert.equal(c.resumes, 2);
  held.splice(0); // never let go
  c.state = "running"; // the browser brings it back by itself
  clock += 50;
  let before = c.started.length;
  feel.cue("select"); // giving up never holds a sound back
  assert.equal(c.started.length - before, 2); // detent
  resumeSettles = true;
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000); // suspended by the idle time
  assert.equal(c.state, "suspended");
  gesture("pointerdown"); // seen running lifted the give-up: one ask
  assert.equal(c.resumes, 3);
  clock += 20;
  before = c.started.length;
  feel.cue("toggle-on");
  assert.ok(c.started.length > before);
  gesture("pointerdown"); // running: nothing asked
  assert.equal(c.resumes, 3);
});

test("a context that reads running with its clock frozen is no answer: two asks, then none, and its cues still play", async () => {
  frozenClocks = true;
  const feel = make();
  gesture(); // the first ask: resume() says running, the clock does not move
  const c = contexts[0]!;
  await Promise.resolve();
  clock += 20;
  const before = c.started.length;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // a running context plays
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 2);
  assert.ok(c.resumeTimes[1]! - c.resumeTimes[0]! >= 60_000);
});

test("a context whose clock moves is answered: after every idle suspend the next tap asks again", async () => {
  make();
  gesture();
  const c = contexts[0]!;
  await tapEvery(2000, 200_000);
  assert.ok(c.resumes >= 6);
  assert.ok(c.suspends >= 5);
  for (let i = 1; i < c.resumeTimes.length; i++)
    assert.ok(c.resumeTimes[i]! - c.resumeTimes[i - 1]! < 40_000);
});

test("a context that never runs: a tap and a cue every 2 s for 200 s start no source but the prime and make no second context", async () => {
  const { feel, c } = unanswered();
  await tapEvery(2000, 200_000, () => feel.cue("select"));
  assert.equal(c.started.length, 1); // the prime
  assert.equal(buffers.filter((b) => b.n === 1).length, 1);
  assert.equal(contexts.length, 1);
  assert.equal(c.resumes, 2);
});

/* An ask that holds the page. Where the audio output cannot open, the first
   resume() was measured holding the page's thread for 9,008 and 9,014 ms on
   two opens; afterwards the context read "running" with its clock at 0. After
   the engine's own idle suspend, one press's resume() returned at once and
   was refused about 10 s later, with the output ended a second time. So an
   ask that takes longer than three seconds is the last one: nothing seen
   afterwards lifts it, and a context found running still plays. Nothing here
   depends on those measured times. */

// taps, page hide-and-show and a cue from code, every 2 s for 200 s
async function everything(feel: ReturnType<typeof make>) {
  await tapEvery(2000, 200_000, () => {
    setVisibility("hidden");
    setVisibility("visible");
    feel.cue("select");
  });
}

test("a first unlock whose resume() holds the page 9,014 ms: taps, shows and cues for 200 s make no second ask, no second context, no source but the prime", async () => {
  resumeCallMs = 9014;
  const { feel, c } = unanswered();
  resumeCallMs = 0;
  await everything(feel);
  assert.equal(c.resumes, 1);
  assert.equal(contexts.length, 1);
  assert.equal(c.started.length, 1); // the prime
});

test("the same, and the context then runs with its clock moving: its cues play, and after the idle suspend a press asks nothing", async () => {
  resumeCallMs = 9014;
  const { feel, c } = unanswered();
  resumeCallMs = 0;
  for (const go of held.splice(0)) go(); // it runs after all
  await Promise.resolve();
  clock += 50;
  const before = c.started.length;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000); // suspended by the idle time
  assert.equal(c.state, "suspended");
  gesture("pointerdown");
  gesture("click");
  assert.equal(c.resumes, 1);
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 1);
});

test("a resume() of 2,999 ms keeps the ordinary rule: unanswered, exactly 2 asks at least 60 s apart", async () => {
  resumeCallMs = 2999;
  const { c } = unanswered();
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 2);
  assert.ok(c.resumeTimes[1]! - c.resumeTimes[0]! >= 60_000);
});

test("a resume() of 2,999 ms keeps the ordinary rule: answered, every idle suspend's next tap asks again", async () => {
  resumeCallMs = 2999;
  make();
  gesture();
  const c = contexts[0]!;
  await tapEvery(2000, 200_000);
  assert.ok(c.resumes >= 6);
  assert.ok(c.suspends >= 5);
});

test("a resume() of 3,001 ms ends asking when it is answered", async () => {
  resumeCallMs = 3001;
  make();
  gesture(); // runs, its clock moves: answered
  const c = contexts[0]!;
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 1);
  assert.ok(c.suspends >= 1);
});

test("a constructor that throws after 4,000 ms: no second construction in 800 s of taps and waiting", async () => {
  constructions = 0;
  constructCallMs = 4000;
  createFeel({ win: failingWindow(), now: () => clock });
  vi.runAllTimers();
  gesture("click");
  assert.equal(constructions, 1);
  await tapEvery(2000, 200_000);
  clock += 600_000;
  await vi.advanceTimersByTimeAsync(600_000);
  gesture("pointerdown");
  gesture("click");
  assert.equal(constructions, 1);
});

test("a fast first ask answered, then after an idle suspend a wake whose resume() holds the page 9,014 ms: no ask after it", async () => {
  const feel = make();
  gesture();
  const c = contexts[0]!;
  await Promise.resolve();
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000);
  assert.equal(c.state, "suspended");
  resumeCallMs = 9014;
  gesture("pointerdown"); // the slow ask; the context still runs after it
  resumeCallMs = 0;
  assert.equal(c.resumes, 2);
  await Promise.resolve();
  clock += 20;
  const before = c.started.length;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // a running context plays
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000);
  assert.equal(c.state, "suspended");
  await everything(feel);
  assert.equal(c.resumes, 2);
});

/* Two kinds of ask. A gesture ask comes from a person's own press or click
   (the engine's listeners, the tap that turns Sounds on, unlock()); a
   passive ask has no gesture behind it (the page shown again, a cue asked
   from code). A passive ask is made only while no other ask is open, does
   not count towards the two and does not hold a press back. And a page
   whose audio has answered once only spaces its unanswered gesture asks,
   never ends them. Nothing here depends on whether a browser answers a
   resume() with no gesture behind it. */

// audio started and answered, then suspended by the idle time; resume()
// calls are held open from here on (settle() lets them run)
async function heardThenAsleep() {
  const feel = make();
  gesture(); // the first unlock, answered: the clock moves
  await Promise.resolve();
  const c = contexts[0]!;
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000);
  assert.equal(c.state, "suspended");
  resumeSettles = false;
  return { feel, c };
}
const show = () => {
  setVisibility("hidden");
  setVisibility("visible");
};

test("a page-show wake left pending, then a press 1 s later: the press asks at once, the context runs and its cue is heard", async () => {
  const { feel, c } = await heardThenAsleep();
  const resumes = c.resumes;
  show(); // a passive ask, never answered
  assert.equal(c.resumes, resumes + 1);
  held.splice(0);
  clock += 1000;
  await vi.advanceTimersByTimeAsync(1000);
  resumeSettles = true;
  gesture("pointerdown"); // a gesture ask, at once
  assert.equal(c.resumes, resumes + 2);
  await Promise.resolve();
  clock += 20;
  const before = c.started.length;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // detent
});

test("two page-show wakes 61 s apart, each left pending, then taps on a willing platform: the first tap asks and is heard", async () => {
  const { feel, c } = await heardThenAsleep();
  const resumes = c.resumes;
  show(); // a passive ask, never answered
  held.splice(0);
  clock += 61_000;
  await vi.advanceTimersByTimeAsync(61_000);
  show(); // the first is still open: no second passive ask
  held.splice(0);
  assert.equal(c.resumes, resumes + 1);
  resumeSettles = true;
  clock += 2000;
  await vi.advanceTimersByTimeAsync(2000);
  gesture("pointerdown"); // the first tap asks
  assert.equal(c.resumes, resumes + 2);
  await Promise.resolve();
  clock += 20;
  const before = c.started.length;
  feel.cue("select");
  assert.equal(c.started.length - before, 2); // heard
});

test("while a passive ask is open, no second passive ask from shows or code cues over 200 s; it reopens only after the context is seen running with its clock moved", async () => {
  const { feel, c } = await heardThenAsleep();
  const resumes = c.resumes;
  show(); // the passive ask
  assert.equal(c.resumes, resumes + 1);
  for (let t = 2000; t <= 200_000; t += 2000) {
    clock += 2000;
    await vi.advanceTimersByTimeAsync(2000);
    show();
    feel.cue(t % 4000 === 0 ? "select" : "toggle-on");
  }
  assert.equal(c.resumes, resumes + 1);
  // it runs, its clock does not move yet: still open
  clockLagMs = 5000;
  await settle();
  c.state = "suspended";
  show();
  assert.equal(c.resumes, resumes + 1);
  // running with its clock moved, seen by a look: answered, and the next
  // show may ask again
  c.state = "running";
  clock += 6000;
  feel.cue("select"); // the look
  c.state = "suspended";
  show();
  assert.equal(c.resumes, resumes + 2);
});

test("no passive ask while a gesture ask is open: shows and code cues for 50 s ask nothing", async () => {
  const { feel, c } = await heardThenAsleep();
  const resumes = c.resumes;
  gesture("pointerdown"); // a gesture ask, never answered
  assert.equal(c.resumes, resumes + 1);
  for (let t = 2000; t <= 50_000; t += 2000) {
    clock += 2000;
    await vi.advanceTimersByTimeAsync(2000);
    show();
    feel.cue("select");
  }
  assert.equal(c.resumes, resumes + 1);
});

test("no passive ask after two unanswered gesture asks on a page whose audio never answered", async () => {
  const { feel, c } = unanswered();
  clock += 60_000;
  await vi.advanceTimersByTimeAsync(60_000);
  gesture("pointerdown"); // the second gesture ask
  assert.equal(c.resumes, 2);
  for (let t = 2000; t <= 120_000; t += 2000) {
    clock += 2000;
    await vi.advanceTimersByTimeAsync(2000);
    show();
    feel.cue("select");
    gesture("pointerdown");
  }
  assert.equal(c.resumes, 2);
});

test("no passive ask after an ask held the page", async () => {
  const { feel, c } = await heardThenAsleep();
  resumeCallMs = 9014;
  gesture("pointerdown"); // a slow gesture ask
  resumeCallMs = 0;
  const resumes = c.resumes;
  for (let t = 2000; t <= 120_000; t += 2000) {
    clock += 2000;
    await vi.advanceTimersByTimeAsync(2000);
    show();
    feel.cue("select");
  }
  assert.equal(c.resumes, resumes);
});

test("a passive ask whose resume() holds the page over 3,000 ms ends all asking", async () => {
  const { feel, c } = await heardThenAsleep();
  resumeCallMs = 3001;
  show(); // the passive ask, slow
  resumeCallMs = 0;
  const resumes = c.resumes;
  resumeSettles = true;
  await everything(feel);
  assert.equal(c.resumes, resumes);
});

test("a cue from code on a sleeping context is a passive ask: the press after it asks at once, and the count of unanswered asks is untouched", async () => {
  const { feel, c } = await heardThenAsleep();
  const resumes = c.resumes;
  feel.cue("select"); // passive, never answered
  assert.equal(c.resumes, resumes + 1);
  held.splice(0);
  clock += 500;
  gesture("pointerdown"); // a gesture ask at once
  assert.equal(c.resumes, resumes + 2);
  held.splice(0);
  // unanswered gesture asks: 1. The next one waits 60 s, and is allowed
  clock += 59_000;
  gesture("pointerdown");
  assert.equal(c.resumes, resumes + 2);
  clock += 1000;
  gesture("pointerdown");
  assert.equal(c.resumes, resumes + 3);
});

test("a cue from code on a context with an open gesture ask asks nothing", async () => {
  const { feel, c } = await heardThenAsleep();
  gesture("pointerdown"); // a gesture ask, open
  const resumes = c.resumes;
  clock += 200;
  feel.cue("select");
  clock += 200;
  feel.cue("toggle-on");
  assert.equal(c.resumes, resumes);
});

for (const type of ["pointerdown", "mousedown", "keydown"])
  test(`a cue asked in a ${type} handler rides the ask its ${type} made in the capture phase: one ask, and it plays once the context runs`, async () => {
    const { feel, c } = await heardThenAsleep();
    const resumes = c.resumes;
    gesture(type); // the capture listener: a gesture ask
    feel.cue("select"); // the control's handler, after it: asks nothing more
    assert.equal(c.resumes, resumes + 1);
    const before = c.started.length;
    await settle(); // it runs, and the waiting cue plays
    assert.equal(c.started.length - before, 2); // detent
  });

test("a resume() of 3,001 ms ends asking when it is not answered", async () => {
  resumeCallMs = 3001;
  const { feel, c } = unanswered();
  resumeCallMs = 0;
  await everything(feel);
  assert.equal(c.resumes, 1);
});

test("a context whose clock moves only after the then has run is answered at a later look", async () => {
  const { feel, c } = await heardThenAsleep();
  clockLagMs = 200;
  gesture("pointerdown"); // asks
  const resumes = c.resumes;
  await settle(); // runs; the then sees the clock still: not yet answered
  clock += 10;
  gesture("pointerdown"); // running, the clock still: no ask, not answered
  assert.equal(c.resumes, resumes);
  clock += 300; // the clock moves
  feel.cue("select"); // a later look: answered, and it plays
  clockLagMs = 0;
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000);
  assert.equal(c.state, "suspended");
  gesture("pointerdown"); // answered, so not spaced: asks at once
  assert.equal(c.resumes, resumes + 1);
});

test("the tap that turns Sounds on and unlock() are gesture asks under the same rule", async () => {
  const { feel, c } = await heardThenAsleep();
  const resumes = c.resumes;
  feel.setSound(false);
  feel.setSound(true); // a gesture ask
  assert.equal(c.resumes, resumes + 1);
  held.splice(0);
  clock += 1000;
  feel.unlock(); // the ask is open and 1 s old: nothing
  feel.setSound(true);
  assert.equal(c.resumes, resumes + 1);
  clock += 59_000;
  feel.unlock(); // 60 s on: asks
  assert.equal(c.resumes, resumes + 2);
});

test("the tap that turns Sounds on and unlock() ask nothing after two unanswered asks on a page whose audio never answered", async () => {
  const { feel, c } = unanswered();
  clock += 60_000;
  feel.unlock(); // the second
  assert.equal(c.resumes, 2);
  clock += 60_000;
  feel.unlock();
  feel.setSound(false);
  feel.setSound(true);
  clock += 120_000;
  feel.unlock();
  assert.equal(c.resumes, 2);
});

/* The limit, on record: audio never answered, then 130 s of system
   interruption with a press every 10 s. */

test("audio never answered, a press every 10 s for 400 s: exactly two asks at least 60 s apart, none after", async () => {
  const { c } = unanswered();
  for (let t = 10_000; t <= 400_000; t += 10_000) {
    clock += 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    gesture("pointerdown");
    gesture("click");
  }
  assert.equal(c.resumes, 2);
  assert.ok(c.resumeTimes[1]! - c.resumeTimes[0]! >= 60_000);
});

test("audio answered once, then an interruption of 130 s with a press every 10 s, each ask left pending: asks at least 60 s apart, never ended; once willing again the next allowed press asks, is answered and its cue is heard", async () => {
  const { feel, c } = await heardThenAsleep();
  const from = c.resumes;
  for (let t = 10_000; t <= 130_000; t += 10_000) {
    clock += 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    gesture("pointerdown");
    gesture("click");
    held.splice(0);
  }
  const during = c.resumeTimes.slice(from);
  assert.equal(during.length, 3); // at 10, 70 and 130 s
  for (let i = 1; i < during.length; i++)
    assert.ok(during[i]! - during[i - 1]! >= 60_000);
  // the interruption ends; presses go on every 10 s
  resumeSettles = true;
  let heardAt = -1;
  for (let k = 1; k <= 7 && heardAt < 0; k++) {
    clock += 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    const n = c.resumes;
    gesture("pointerdown");
    if (c.resumes > n) {
      await Promise.resolve();
      clock += 20;
      const before = c.started.length;
      feel.cue("select");
      if (c.started.length - before === 2) heardAt = k;
    }
  }
  assert.ok(heardAt > 0 && heardAt <= 6); // within 60 s of the end
  // answered: the count is back to 0
  clock += IDLE + 1000;
  await vi.advanceTimersByTimeAsync(IDLE + 1000);
  const n = c.resumes;
  gesture("pointerdown");
  assert.equal(c.resumes, n + 1);
});

test("a context that reads running with its clock at 0 never counts as heard: two unanswered asks still end asking", async () => {
  frozenClocks = true;
  const feel = make();
  gesture(); // the first unlock: runs, the clock stays at 0
  const c = contexts[0]!;
  await Promise.resolve();
  clock += 20;
  feel.cue("select"); // a look: running, clock 0, no answer
  await tapEvery(2000, 200_000);
  assert.equal(c.resumes, 2);
  clock += 300_000;
  await vi.advanceTimersByTimeAsync(300_000);
  c.state = "suspended";
  gesture("pointerdown");
  assert.equal(c.resumes, 2);
});
