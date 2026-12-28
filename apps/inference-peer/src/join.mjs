import { DealClient, dealDigest } from "./deal.mjs";
import { LapTracker } from "./laps.mjs";
import { checkProposal } from "./market.mjs";
import { signalHex as hex } from "./signal.mjs";
import { PeerMesh, SignalClient } from "./transport.mjs";

export function readURL(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError(`${label} requires a valid URL`);
  }
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new Error(
      `${label} requires HTTPS or HTTP loopback without credentials, query or fragment`,
    );
  return url;
}

export function hostURL(value) {
  const url = readURL(value, "Host");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

// Both entry points own a single session, from challenge through finality
// and lap countersigning. Only the adapters and local pins differ.
export function createPeerSession({
  signalURL, host, room, identity, manifest, manifestHash, nodeURL, consensusURL,
  mode, modelURL, WebSocket, createRuntime, createMesh = PeerMesh.create,
  acceptedDigest, pinnedHost, binding, onClose,
}) {
  const session = new EventTarget();
  const stop = new AbortController();
  const { signal: abort } = stop;
  const state = {
    room, peerKey: identity.peerKey, host: host.href, state: "joining",
    routes: null, backend: null, layerRange: null, activations: 0, laps: "0", error: null,
  };
  session.status = () => ({ ...state, layerRange: state.layerRange?.slice() ?? null });
  const emit = (type, detail) =>
    session.dispatchEvent(new CustomEvent(type, { detail }));
  const update = (next) => {
    if (abort.aborted) return;
    state.state = next;
    emit("status", session.status());
  };

  // A queued tracker can reach the signer after close. Guard the key itself
  // and discard the result of any operation already in WebCrypto.
  const signer = {
    peerKey: identity.peerKey,
    async sign(bytes) {
      abort.throwIfAborted();
      const result = await identity.sign(bytes);
      abort.throwIfAborted();
      return result;
    },
  };
  const signal = new SignalClient(signalURL.href, {
    roomId: room, identity: signer, manifest, WebSocket,
  });
  let runtime, mesh, client, offer, closing;
  function report(error) {
    state.error = error.message;
    emit("error", error);
  }
  session.close = () => {
    if (abort.aborted) return closing ?? Promise.resolve();
    stop.abort();
    state.state = "closed";
    for (const resource of [client, mesh, signal, runtime]) {
      try {
        resource?.close?.();
      } catch (error) {
        report(error);
      }
    }
    closing = Promise.resolve().then(onClose);
    emit("close");
    return closing;
  };
  function fail(error) {
    if (abort.aborted) return;
    report(error);
    void session.close().catch(report);
  }
  function watch(transport) {
    transport.addEventListener("error", ({ detail }) => fail(detail));
    // Both transports emit close just before error on failure.
    transport.addEventListener("close", () => queueMicrotask(() => {
      if (!abort.aborted) void session.close().catch(report);
    }));
  }
  watch(signal);

  async function accept(frame) {
    if (client) throw new Error("Already handling a deal");
    if (!nodeURL) throw new Error("Execution requires --rpc");
    const { deal } = frame;
    const proposed = hex(await dealDigest(deal));
    if (
      (acceptedDigest && proposed !== acceptedDigest) ||
      (binding && (hex(deal.model_digest) !== binding.modelDigest ||
        hex(deal.runtime_digest) !== binding.runtimeDigest))
    )
      throw new Error("Deal differs from pinned terms");
    const terms = await checkProposal({
      nodeURL, consensusURL, deal, manifest, manifestHash,
      peerKey: signer.peerKey, signal: abort,
    });
    const { hostPeerKey } = terms;
    if (pinnedHost && pinnedHost !== hostPeerKey)
      throw new Error("Room differs from pinned host");
    abort.throwIfAborted();
    runtime = await createRuntime();
    if (abort.aborted) return runtime.close?.();
    state.backend = runtime.backend ?? (mode === "browser" ? "webgpu" : null);
    mesh = await createMesh(signal, { mode, routed: true });
    if (abort.aborted) return mesh.close();
    watch(mesh);
    const tracker = new LapTracker({
      identity: signer, deal, hostMeterKey: terms.hostMeterKey,
    });
    client = new DealClient({
      roomId: room, identity: signer, offer, runtime, mesh, hostPeerKey,
      lapTracker: tracker,
      countersign(payload) {
        abort.throwIfAborted();
        signal.countersignLap(payload);
      },
      validateDeal: async (value) => hex(await dealDigest(value)) === proposed,
      confirmDeal: () => terms.waitForFinality(
        AbortSignal.any([abort, AbortSignal.timeout(60000)]),
      ),
      modelSource: modelURL ? { manifest_url: modelURL } : undefined,
      acknowledge(payload) {
        abort.throwIfAborted();
        signal.acknowledgeDeal(payload);
      },
    });
    client.addEventListener("error", ({ detail }) => fail(detail));
    client.addEventListener("activation", () => {
      if (!abort.aborted) state.activations++;
    });
    client.addEventListener("lap", () => {
      if (abort.aborted) return;
      state.laps = String(tracker.nextLap);
      update(state.state);
    });
    await client.handleFrame(frame);
    abort.throwIfAborted();
    const split = deal.plan.layers.find((s) => hex(s.peer_key) === signer.peerKey);
    state.layerRange = [split.first_layer, split.end_layer];
    update("acknowledged");
    await mesh.join({
      dealId: hex(deal.deal_id), hostPeerKey,
      peers: [hostPeerKey, ...deal.plan.layers.map((s) => hex(s.peer_key))],
    });
  }

  let queued = Promise.resolve();
  signal.addEventListener("frame", ({ detail: frame }) => {
    if (abort.aborted) return;
    if (frame.type === "offer") offer = frame.offer;
    if (["offer", "deal", "deal_live"].includes(frame.type))
      emit("frame", structuredClone(frame));
    if (!["deal", "deal_live", "lap_receipt", "range_request"].includes(frame.type)) return;
    queued = queued.then(async () => {
      if (abort.aborted) return;
      if (frame.type === "deal") return accept(frame);
      if (!client) throw new Error("Deal frame arrived before setup");
      const result = await client.handleFrame(frame);
      if (frame.type === "range_request") {
        abort.throwIfAborted();
        signal.reportRange(frame.lap_index, result);
      }
      if (result?.type === "refusal")
        throw new Error("Lap refused: " + result.reason);
      if (frame.type === "deal_live") {
        if (mesh.confirmRoutes) {
          update("connecting");
          state.routes = Object.freeze(await mesh.confirmRoutes());
        }
        update("ready");
      }
    }).catch(fail);
  });
  session.connect = async () => {
    const frame = await signal.connect();
    abort.throwIfAborted();
    update("offered");
    return frame;
  };
  return session;
}
