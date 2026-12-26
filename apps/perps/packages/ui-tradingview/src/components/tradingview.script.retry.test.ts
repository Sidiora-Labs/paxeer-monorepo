import { retainTradingViewScript as retainScript } from "./tradingview.script-loader";

describe("TradingView script recovery", () => {
  afterEach(() => {
    document.body.replaceChildren();
    jest.useRealTimers();
  });

  it("retries failed scripts and notifies one shared load", async () => {
    jest.useFakeTimers();
    const container = document.createElement("div");
    document.body.append(container);
    const loaded = jest.fn();
    const release = retainScript(
      "/charting_library.standalone.first.js",
      container,
      loaded,
    );
    expect(container.querySelectorAll("script")).toHaveLength(1);
    (container.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await jest.advanceTimersByTimeAsync(500);
    expect(container.querySelectorAll("script")).toHaveLength(1);
    (container.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await jest.advanceTimersByTimeAsync(1000);
    const script = container.querySelector("script") as HTMLScriptElement;
    script.onload?.(new Event("load"));
    expect(loaded).toHaveBeenCalledTimes(1);
    release();
  });

  it("shares a loading tag between mounts and removes it after the last unmount", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const first = jest.fn();
    const second = jest.fn();
    const releaseFirst = retainScript(
      "/charting_library.standalone.second.js",
      container,
      first,
    );
    const releaseSecond = retainScript(
      "/charting_library.standalone.second.js",
      container,
      second,
    );
    expect(container.querySelectorAll("script")).toHaveLength(1);
    releaseFirst();
    expect(container.querySelectorAll("script")).toHaveLength(1);
    releaseSecond();
    expect(container.querySelectorAll("script")).toHaveLength(0);
  });

  it("retries a failed script twice and keeps one loaded widget", async () => {
    jest.useFakeTimers();
    const container = document.createElement("div");
    document.body.append(container);
    const loaded = jest.fn();
    const release = retainScript(
      "/charting_library.retry.js",
      container,
      loaded,
    );
    (container.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await jest.advanceTimersByTimeAsync(500);
    (container.querySelector("script") as HTMLScriptElement).onerror?.(
      new Event("error"),
    );
    await jest.advanceTimersByTimeAsync(1000);
    (container.querySelector("script") as HTMLScriptElement).onload?.(
      new Event("load"),
    );
    expect(container.querySelectorAll("script")).toHaveLength(1);
    expect(loaded).toHaveBeenCalledTimes(1);
    release();
    const remount = jest.fn();
    const releaseRemount = retainScript(
      "/charting_library.retry.js",
      container,
      remount,
    );
    await jest.runAllTicks();
    expect(container.querySelectorAll("script")).toHaveLength(1);
    expect(remount).toHaveBeenCalledTimes(1);
    releaseRemount();
  });

  it("retries a hanging load after twenty seconds", async () => {
    jest.useFakeTimers();
    const container = document.createElement("div");
    document.body.append(container);
    const retrying = jest.fn();
    const release = retainScript(
      "/charting_library.hanging.js",
      container,
      jest.fn(),
      retrying,
    );
    await jest.advanceTimersByTimeAsync(20_000);
    expect(retrying).toHaveBeenCalledWith(true);
    expect(container.querySelectorAll("script")).toHaveLength(0);
    release();
    expect(container.querySelectorAll("script")).toHaveLength(0);
  });

  it("does not add a second tag when TradingView is already present", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    (window as Window & { TradingView?: unknown }).TradingView = {};
    const loaded = jest.fn();
    const release = retainScript(
      "/charting_library.already-loaded.js",
      container,
      loaded,
    );
    await Promise.resolve();
    expect(container.querySelectorAll("script")).toHaveLength(0);
    expect(loaded).toHaveBeenCalledTimes(1);
    release();
    delete (window as Window & { TradingView?: unknown }).TradingView;
  });
});
