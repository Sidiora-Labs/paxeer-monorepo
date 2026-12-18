import test from "node:test";
import assert from "node:assert/strict";
import { gqlEndpoint, subscribeStream } from "./client";

test("first-render remount shares the pending handshake", async () => {
  let opened = 0,
    closed = 0;
  let socket: Socket;
  class Socket extends EventTarget {
    static CONNECTING = 0;
    readyState = 0;
    onopen?: () => void;
    constructor() {
      super();
      socket = this;
      opened++;
    }
    close() {
      closed++;
      this.dispatchEvent(new Event("close"));
    }
  }
  Object.assign(globalThis, {
    document: new EventTarget(),
    window: new EventTarget(),
    WebSocket: Socket,
  });
  const endpoint = gqlEndpoint("http://localhost/graphql", {
    wsUrl: "ws://localhost/graphql",
  });
  const subscribe = () =>
    subscribeStream({
      endpoint,
      query: "subscription { positionChanged }",
      onData() {},
    });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 10));
  subscribe()();
  await flush();
  assert.equal(opened, 0);
  const stop = subscribe();
  await flush();
  stop();
  const again = subscribe();
  await flush();
  assert.equal(opened, 1);
  assert.equal(closed, 0);
  again();
  await flush();
  assert.equal(closed, 0);
  socket!.onopen?.();
  assert.equal(closed, 1);
});
