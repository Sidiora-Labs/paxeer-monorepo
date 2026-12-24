// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { retainTradingViewScript as retainScript } from "./tradingview.script-loader";

describe("TradingView script recovery", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("retries failed scripts and notifies one shared load", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    document.body.append(container);
    const loaded = vi.fn();
    const release = retainScript(
      "/charting_library.standalone.js",
      container,
      loaded,
    );
    expect(container.querySelectorAll("script")).toHaveLength(1);
    (container.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await vi.advanceTimersByTimeAsync(500);
    expect(container.querySelectorAll("script")).toHaveLength(1);
    (container.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await vi.advanceTimersByTimeAsync(1000);
    const script = container.querySelector("script") as HTMLScriptElement;
    script.onload?.(new Event("load"));
    expect(loaded).toHaveBeenCalledTimes(1);
    release();
  });

  it("shares a loading tag between mounts and removes it after the last unmount", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const first = vi.fn();
    const second = vi.fn();
    const releaseFirst = retainScript(
      "/charting_library.standalone.js",
      container,
      first,
    );
    const releaseSecond = retainScript(
      "/charting_library.standalone.js",
      container,
      second,
    );
    expect(container.querySelectorAll("script")).toHaveLength(1);
    releaseFirst();
    expect(container.querySelectorAll("script")).toHaveLength(1);
    releaseSecond();
    expect(container.querySelectorAll("script")).toHaveLength(0);
  });
});
