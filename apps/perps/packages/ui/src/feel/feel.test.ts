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

class FakeContext {
  static made = 0;
  state: "running" | "suspended" | "closed" = "suspended";
  currentTime = 0;
  sampleRate = 48000;
  destination = {};
  started: Started[] = [];
  resumes = 0;
  suspends = 0;
  constructor() {
    FakeContext.made++;
  }
  resume() {
    this.resumes++;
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
    this.state = "suspended";
    return Promise.resolve();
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
    return new FakeNode(this);
  }
  createBuffer(_c: number, n: number) {
    return { getChannelData: () => new Float32Array(n) };
  }
}

let resumeSettles = true;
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

function fakeWindow(withVibrate = true) {
  return {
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
    },
    addEventListener: (t: string, f: (e: Event) => void) =>
      listeners.set(t, [...(listeners.get(t) ?? []), f]),
    removeEventListener: (t: string, f: (e: Event) => void) =>
      listeners.set(
        t,
        (listeners.get(t) ?? []).filter((g) => g !== f),
      ),
  } as unknown as Window & typeof globalThis;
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

function make(opts: { store?: FeelStorage; vibrate?: boolean } = {}) {
  return createFeel({
    storage: opts.store,
    win: fakeWindow(opts.vibrate ?? true),
    now: () => clock,
  });
}

const sounds = () => contexts[0]?.started.length ?? 0;

beforeEach(() => {
  vi.useFakeTimers();
  resumeSettles = true;
  held = [];
  written = { f: [], peak: [] };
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

function asleep() {
  const feel = make();
  gesture();
  const c = contexts[0];
  c.state = "suspended";
  resumeSettles = false;
  return { feel, c, before: c.started.length };
}

test("a cue on a sleeping context waits for resume and plays when it runs within 150 ms", async () => {
  const { feel, c, before } = asleep();
  const resumes = c.resumes;
  feel.cue("toggle-on");
  assert.equal(c.started.length, before);
  assert.equal(c.resumes, resumes + 1);
  clock += 150;
  await settle();
  assert.equal(c.started.length - before, 6); // clack: six notes
});

test("a cue whose context runs later than 150 ms after the ask is dropped", async () => {
  const { feel, c, before } = asleep();
  feel.cue("toggle-on");
  clock += 151;
  await settle();
  assert.equal(c.started.length, before);
});

test("only the latest cue waits: never two, never a queue", async () => {
  const { feel, c, before } = asleep();
  feel.cue("toggle-on");
  clock += 40;
  feel.cue("copy");
  clock += 40;
  await settle();
  assert.equal(c.started.length - before, 3); // ratchet alone: three notes
});

test("a press wakes a sleeping context before its control asks for the cue", () => {
  const { c } = asleep();
  const resumes = c.resumes;
  gesture("pointerdown");
  assert.equal(c.resumes, resumes + 1);
});

test("Sounds off drops the waiting cue", async () => {
  const { feel, c, before } = asleep();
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

test("a mouse press starts audio itself: a tab that chooses on the press is heard", async () => {
  const feel = make();
  resumeSettles = false;
  gesture("mousedown");
  assert.equal(contexts.length, 1);
  feel.cue("select");
  clock += 20;
  await settle();
  assert.equal(contexts[0].started.length, 1 + 2); // the prime, then detent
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

test("the context is suspended one second after the last cue rings out", () => {
  const feel = make();
  gesture();
  feel.cue("select");
  const c = contexts[0];
  vi.advanceTimersByTime(900);
  assert.equal(c.suspends, 0);
  vi.advanceTimersByTime(300);
  assert.equal(c.suspends, 1);
  assert.equal(c.state, "suspended");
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
  vi.doMock("./feel", () => {
    loads++;
    return {
      createFeel: () => ({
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
    on.get("pointerup")!({ isTrusted: true } as Event);
    stub.cue("key");
    stub.cue("delete");
    assert.deepEqual(asked, ["success", "select", "warning", "key", "delete"]);
    assert.equal(FakeContext.made, made);
  } finally {
    spy.mockRestore();
    vi.unstubAllGlobals();
    vi.doUnmock("./feel");
  }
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
