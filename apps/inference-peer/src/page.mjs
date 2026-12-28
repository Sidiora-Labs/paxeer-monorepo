import {
  manifestDigest, measureDevice, measuredManifest, PeerIdentity, readAdapter,
  validateManifestV1,
} from "./identity.mjs";
import { createDenseRuntime, sourceURL } from "./deal.mjs";
import { createPeerSession, readURL } from "./join.mjs";
import { signalHex, validateSignalFrame } from "./signal.mjs";

const rawValueNames = {
  "peer-key": "Peer key",
  manifest: "Measured manifest",
  offer: "Host offer",
  "deal-details": "Host deal",
};

function rawValue(document, id, text, ready) {
  const node = element(document, id);
  node.textContent = text;
  node.dataset.valueReady = String(ready);
  document.querySelector(`button[data-copy="${id}"]`).disabled = !ready;
}

const unavailable = "Unavailable — no chain record read";

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function manifestBytes(value) {
  const input = value.trim();
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(input))
    throw new TypeError("Paste the participant manifest as hexadecimal bytes");
  return Uint8Array.from(input.match(/../g), (byte) => parseInt(byte, 16));
}

function display(value) {
  return JSON.stringify(
    value,
    (_, item) => (typeof item === "bigint" ? item.toString() : item),
    2,
  );
}

function element(document, id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Peer page is missing #${id}`);
  return node;
}

function setText(document, id, text) {
  element(document, id).textContent = text;
}

// Only host signalling members are displayed. No status/income is inferred.
export function renderStatus(document, frame, peerKey) {
  validateSignalFrame(frame);
  let layers;
  if (frame.type === "offer") {
    layers = frame.offer.layer_plan;
    rawValue(document, "offer", display(frame.offer), true);
    setText(document, "connection", "Joined room — awaiting deal");
  } else if (frame.type === "deal") {
    layers = frame.deal.plan.layers;
    element(document, "deal").textContent = signalHex(frame.deal.deal_id);
    rawValue(document, "deal-details", display(frame.deal), true);
    setText(document, "connection", "Checking deal against the chain");
  } else if (frame.type === "deal_live") {
    element(document, "deal").textContent = signalHex(frame.deal_id);
    setText(document, "connection", "Waiting for committed deal");
  } else if (frame.type === "error") {
    setText(document, "error", frame.code);
  }
  if (layers) {
    const assignment = layers.find(
      (split) => signalHex(split.peer_key) === peerKey,
    );
    if (
      assignment &&
      (!Number.isSafeInteger(assignment.first_layer) ||
        !Number.isSafeInteger(assignment.end_layer) ||
        assignment.first_layer < 0 ||
        assignment.first_layer >= assignment.end_layer)
    )
      throw new TypeError("Invalid assigned layer range");
    element(document, "layers").textContent = assignment
      ? `Proposed [${assignment.first_layer}, ${assignment.end_layer})`
      : "No layers assigned to this peer";
  }
  for (const id of ["earnings", "receipts"])
    element(document, id).textContent = unavailable;
}

export class PeerPage {
  #identity;
  #manifest;
  #attempt;
  #busy = false;
  #started = false;
  #disposed = false;
  #readings;
  #ready = false;
  #manifestTouched = false;
  #listeners = [];

  constructor(
    document,
    {
      identityOptions = { mode: "browser" }, mode = "browser",
      createRuntime = createDenseRuntime, createMesh,
    } = {},
  ) {
    this.document = document;
    this.window = document.defaultView;
    this.identityOptions = identityOptions;
    this.mode = mode;
    this.createRuntime = createRuntime;
    this.createMesh = createMesh;
    if (!this.window)
      throw new TypeError("PeerPage requires a browser document");
  }

  #on(target, name, listener) {
    target.addEventListener(name, listener);
    this.#listeners.push(() => target.removeEventListener(name, listener));
  }

  #text(id, text) {
    setText(this.document, id, text);
  }

  #controls() {
    const active = this.#attempt !== undefined;
    element(this.document, "measure").disabled =
      !this.#started || active || this.#busy || this.#disposed;
    element(this.document, "join").disabled =
      !this.#identity || !this.#readings?.acceleratorMemoryMiB || !this.#manifest || active || this.#busy || this.#disposed;
    element(this.document, "leave").disabled = !active;
    const states = {
      measure: this.#readings ? "done" : this.#ready ? "open" : "waiting",
      join: active ? "done" : this.#readings ? "open" : "waiting",
      work: active ? "open" : "waiting",
    };
    for (const [step, state] of Object.entries(states)) {
      const section = this.document.querySelector(`[data-step="${step}"]`);
      section.dataset.stepState = state;
      section.querySelector("[data-step-badge]").textContent =
        step === "join" && state === "open" ? "Next" : state[0].toUpperCase() + state.slice(1);
    }
    for (const button of this.document.querySelectorAll("button[data-copy]"))
      button.disabled =
        this.#disposed ||
        element(this.document, button.dataset.copy).dataset.valueReady !==
          "true";
    for (const id of [
      "manifest-v1", "region", "probe-url", "host", "room",
      "rpc", "consensus", "model-manifest-url",
    ])
      element(this.document, id).disabled =
        active || this.#busy || this.#disposed;
  }

  async #copy(button) {
    const id = button.dataset.copy;
    const node = element(this.document, id);
    if (this.#disposed || button.disabled || node.dataset.valueReady !== "true")
      return;
    this.#text("copy-status", "");
    try {
      await this.window.navigator.clipboard.writeText(node.textContent);
      if (!this.#disposed)
        this.#text("copy-status", `${rawValueNames[id]} copied.`);
    } catch {
      if (!this.#disposed)
        this.#text(
          "copy-status",
          `${rawValueNames[id]} was not copied. Select and copy the value.`,
        );
    }
  }

  showError(error) {
    this.#text(
      "error",
      typeof error?.code === "string" ? error.code : (error?.message ?? String(error)),
    );
  }

  async start() {
    if (this.#started || this.#disposed)
      throw new Error("Peer page already started or disposed");
    this.#started = true;
    for (const button of this.document.querySelectorAll("button[data-copy]"))
      this.#on(button, "click", () => {
        void this.#copy(button);
      });
    this.#controls();
    this.#on(element(this.document, "join-form"), "submit", (event) => {
      event.preventDefault();
      this.join().catch((error) => this.showError(error));
    });
    this.#on(element(this.document, "measure-form"), "submit", (event) => {
      event.preventDefault();
      this.measure().catch((error) => this.showError(error));
    });
    this.#on(element(this.document, "leave"), "click", () => this.leave());
    this.#on(element(this.document, "region"), "input", () => this.#updateManifest());
    for (const event of ["input", "blur"]) {
      this.#on(element(this.document, "manifest-v1"), event, () => {
        this.#manifestTouched = true;
        this.#updateManifest();
      });
    }
    this.#on(element(this.document, "probe-url"), "input", () => {
      this.#clearReadings("Not measured");
      this.#text("connection", "Measure again with the new bandwidth probe");
      this.#controls();
    });
    this.#on(this.window, "pagehide", () => this.leave());
    element(this.document, "probe-url").value = new URL(
      "/probe",
      this.window.location.href,
    ).href;
    // Opening a local signing identity must never block a visitor's measurement.
    const adapter = readAdapter(this.window.navigator);
    try {
      this.#identity = await PeerIdentity.open(this.identityOptions);
      if (this.#disposed) return;
      rawValue(this.document, "peer-key", this.#identity.peerKey, true);
    } catch {
      if (this.#disposed) return;
      rawValue(this.document, "peer-key", "Local identity unavailable", false);
    }
    const initial = await adapter;
    if (this.#disposed) return;
    this.#ready = true;
    if (!this.#readings && !this.#busy) {
      this.#renderAdapter(initial);
      this.#text("connection", "Measure this device before joining a room");
    } else if (this.#readings) {
      this.#updateManifest();
    }
    this.#controls();
  }

  #renderAdapter({ adapterName, acceleratorMemoryMiB }) {
    this.#text("adapter", adapterName ?? "not told by this browser");
    this.#text("max-buffer", acceleratorMemoryMiB === undefined
      ? "not told by this browser" : acceleratorMemoryMiB + " MiB");
  }

  #clearReadings(message) {
    this.#manifest = undefined;
    this.#readings = undefined;
    this.#text("bandwidth", message);
    this.#text("system-memory", message);
    rawValue(this.document, "manifest", message, false);
  }

  #updateManifest() {
    if (this.#attempt || this.#disposed) return;
    this.#manifest = undefined;
    const input = element(this.document, "manifest-v1");
    const region = element(this.document, "region");
    const code = region.value.trim();
    const validRegion = /^[a-zA-Z]{2}$/.test(code);
    this.#text("measured-region", validRegion ? code : "Not supplied");
    let v1;
    try {
      v1 = manifestBytes(input.value);
      validateManifestV1(v1);
      input.setAttribute("aria-invalid", "false");
    } catch (error) {
      v1 = undefined;
      input.setAttribute("aria-invalid", String(this.#manifestTouched));
      this.#text("manifest-v1-error", input.value.trim()
        ? "Invalid participant manifest. " + error.message
        : "Paste the participant manifest from your room operator to join.");
    }
    region.setAttribute("aria-invalid", String(!validRegion && Boolean(code || v1)));
    if (!this.#readings) return;
    if (v1 && validRegion) {
      const manifest = measuredManifest(v1, this.#readings, code);
      this.#manifest = manifest;
      const { acceleratorMemoryMiB, systemMemoryMiB, bandwidthClass, runtimeKind } = this.#readings;
      rawValue(this.document, "manifest", display({
        version: 2,
        acceleratorMemoryMiB: acceleratorMemoryMiB ?? "not told by this browser",
        systemMemoryMiB: systemMemoryMiB ?? "not told by this browser",
        bandwidthClass, regionCode: code, attestationFamily: 255, runtimeKind,
        bytes: hex(manifest),
      }), true);
    } else {
      rawValue(this.document, "manifest", "Waiting for participant manifest and region", false);
    }
    let message = this.#manifest ? "Ready to join" : "Device measured. Complete the Join fields below.";
    if (!this.#identity) message = "A local peer identity is required to join";
    if (!this.#readings.acceleratorMemoryMiB) message = "WebGPU is required to join";
    this.#text("connection", message);
    this.#controls();
  }

  async measure() {
    if (!this.#started || this.#attempt || this.#busy || this.#disposed)
      throw new Error("Device measurement is not available now");
    this.#busy = true;
    this.#clearReadings("Measuring…");
    this.#text("error", "");
    this.#text("connection", "Measuring this device…");
    this.#controls();
    try {
      const readings = await measureDevice({
        navigator: this.window.navigator,
        probeUrl: element(this.document, "probe-url").value.trim(),
        mode: this.mode,
      });
      if (this.#disposed) return;
      this.#readings = readings;
      this.#renderAdapter(readings);
      this.#text("system-memory", readings.systemMemoryMiB === undefined
        ? "not told by this browser" : readings.systemMemoryMiB + " MiB");
      const speeds = ["", "under 10 Mbps", "10 to under 100 Mbps", "100 to under 1,000 Mbps", "at least 1,000 Mbps"];
      this.#text("bandwidth", "Class " + readings.bandwidthClass + " · " + speeds[readings.bandwidthClass]);
      this.#updateManifest();
      return this.#manifest?.slice();
    } catch (error) {
      this.#clearReadings("Measurement failed");
      this.#text("connection", "Check the bandwidth probe and try again");
      this.showError(error);
      throw error;
    } finally {
      this.#busy = false;
      this.#controls();
    }
  }

  async join() {
    if (!this.#readings || this.#attempt || this.#busy || this.#disposed)
      throw new Error(
        "Measure this device before joining; leave any current room first",
      );
    this.#updateManifest();
    if (!this.#manifest) throw new Error("Check the participant manifest and region");
    if (!this.#identity) throw new Error("A local peer identity is required to join");
    const gpu = this.window.navigator.gpu;
    if (!gpu || !this.#readings.acceleratorMemoryMiB) throw new Error("WebGPU is required to join");
    const value = (id) => element(this.document, id).value.trim();
    const host = new URL(value("host"));
    if (
      !["ws:", "wss:"].includes(host.protocol) ||
      host.username ||
      host.password ||
      host.hash
    )
      throw new TypeError(
        "Use a ws:// or wss:// signalling address without credentials or fragment",
      );
    const room = signalHex(value("room"));
    const nodeURL = readURL(value("rpc"), "Node RPC");
    const consensus = value("consensus");
    const consensusURL = consensus ? readURL(consensus, "Consensus RPC") : undefined;
    const modelURL = sourceURL(value("model-manifest-url")).href;
    const manifest = this.#manifest;
    const attempt = {};
    this.#attempt = attempt;
    const current = () => this.#attempt === attempt;
    this.#text("error", "");
    this.#text("connection", "Opening WebGPU device…");
    this.#controls();
    try {
      const adapter = await gpu.requestAdapter();
      if (!current()) return;
      if (!adapter) throw new Error("WebGPU adapter is unavailable");
      const device = await adapter.requestDevice({
        requiredFeatures: adapter.features.has("shader-f16") ? ["shader-f16"] : [],
        requiredLimits: {
          maxBufferSize: adapter.limits.maxBufferSize,
          maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        },
      });
      if (!current()) {
        device.destroy();
        return;
      }
      attempt.device = device;
      device.lost.then(() => {
        if (!current()) return;
        this.leave();
        this.showError(new Error("WebGPU device lost. Rejoin to try again."));
      });
      const manifestHash = await manifestDigest(manifest);
      if (!current()) return;
      const session = createPeerSession({
        signalURL: host, host, room, identity: this.#identity, manifest, manifestHash,
        nodeURL, consensusURL, modelURL, mode: "browser",
        WebSocket: this.window.WebSocket,
        createRuntime: () => this.createRuntime({ device }),
        createMesh: this.createMesh,
      });
      attempt.session = session;
      this.#text("connection", "Joining…");
      rawValue(this.document, "offer", "Awaiting host", false);
      rawValue(this.document, "deal-details", "Awaiting host", false);
      this.#text("deal", "Awaiting host");
      this.#text("layers", "Awaiting assignment");
      this.#text("laps", "0");
      for (const id of ["earnings", "receipts"]) this.#text(id, unavailable);
      session.addEventListener("frame", ({ detail }) => {
        if (!current()) return;
        try {
          renderStatus(this.document, detail, this.#identity.peerKey);
        } catch (error) {
          this.showError(error);
          this.leave();
        }
      });
      session.addEventListener("status", ({ detail }) => {
        if (!current()) return;
        if (detail.layerRange) {
          const [first, end] = detail.layerRange;
          this.#text("layers", `[${first}, ${end})`);
        }
        if (detail.state === "acknowledged")
          this.#text("connection", "Layers loaded — awaiting committed deal");
        if (detail.state === "connecting") this.#text("connection", "Connecting to neighbours…");
        if (detail.state === "ready") {
          const path = (route) => route === "direct" ? "direct" : "via host";
          const links = detail.routes
            ? ` · In ${path(detail.routes.incoming)} · Out ${path(detail.routes.outgoing)}` : "";
          this.#text("connection", "Serving layers" + links);
        }
        this.#text("laps", detail.laps);
      });
      session.addEventListener("error", ({ detail }) => {
        if (current()) this.showError(detail);
      });
      session.addEventListener("close", () => {
        if (current()) this.#finish("Disconnected");
      });
      return await session.connect();
    } catch (error) {
      if (!current()) return;
      this.leave();
      this.showError(error);
      throw error;
    }
  }

  #finish(message) {
    const attempt = this.#attempt;
    if (!attempt) return;
    this.#attempt = undefined;
    attempt.session?.close().catch((error) => this.showError(error));
    attempt.device?.destroy();
    this.#text("connection", message);
    this.#controls();
  }

  leave() {
    this.#finish("Left room");
  }

  dispose() {
    this.#disposed = true;
    this.leave();
    for (const remove of this.#listeners.splice(0)) remove();
    this.#controls();
  }
}
