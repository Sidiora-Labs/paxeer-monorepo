import { Widget, type WidgetOptions, withoutVolumeStudies } from "./index";
import { clearChartCache } from "./persistUtils";

jest.mock("./chart_hack", () => ({
  ChartHack: jest.fn(() => ({ defaultHack: jest.fn() })),
}));

describe("chart selection", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "TradingView");
    clearChartCache();
    localStorage.clear();
  });

  function create() {
    const callbacks: (() => void)[] = [];
    let ready = false;
    let symbol = "PERP_ETH_USDC";
    let interval = "15";
    const chart = {
      symbol: () => symbol,
      resolution: () => interval,
      setResolution: jest.fn((value: string) => {
        interval = value;
      }),
      onVisibleRangeChanged: () => ({ subscribe: jest.fn() }),
    };
    const instance = {
      _iFrame: { contentWindow: { document } },
      onChartReady: (fn: () => void) => (ready ? fn() : callbacks.push(fn)),
      activeChart: () => {
        if (!ready) throw new Error("chart is not ready");
        return chart;
      },
      symbolInterval: () => ({ symbol, interval }),
      setSymbol: jest.fn((market: string, resolution: string) => {
        symbol = market;
        interval = resolution;
      }),
      subscribe: jest.fn((_event: string, _fn: () => void) => {}),
      save: jest.fn((fn) => fn({ drawings: ["trend_line"] })),
      remove: jest.fn(),
    };
    const widget = jest.fn((_options) => instance);
    Object.assign(globalThis, { TradingView: { widget } });
    const options = {
      symbol,
      interval: "60",
      datafeed: {},
    } as WidgetOptions;
    const view = new Widget({ options, chartKey: "layout" });
    return {
      view,
      chart,
      instance,
      widget,
      finish() {
        ready = true;
        callbacks.forEach((fn) => fn());
      },
    };
  }

  it("overrides the restored interval only after a press", async () => {
    const layout = (interval: string) => ({
      charts: [
        {
          panes: [
            {
              sources: [
                { type: "MainSeries", state: { interval, style: 2 } },
                { type: "LineToolTrendLine", id: "drawing" },
              ],
            },
          ],
        },
      ],
    });
    localStorage.setItem("layout", JSON.stringify(layout("15")));
    const first = create();
    await Promise.resolve();
    first.finish();
    expect(first.widget).toHaveBeenCalledWith(
      expect.objectContaining({ saved_data: layout("15") }),
    );
    expect(first.chart.setResolution).not.toHaveBeenCalled();
    first.view.remove();

    const next = create();
    next.view.setResolution("60");
    await Promise.resolve();
    next.finish();
    expect(next.widget).toHaveBeenCalledWith(
      expect.objectContaining({ saved_data: layout("60"), interval: "60" }),
    );
    expect(next.chart.resolution()).toBe("60");
  });

  it.each(["saved data", "chart readiness"])(
    "keeps the last interval while waiting for %s",
    async (stage) => {
      const { view, chart, finish } = create();
      if (stage === "chart readiness") await Promise.resolve();
      view.setResolution("5");
      view.setResolution("60");
      await Promise.resolve();
      finish();
      expect(chart.setResolution.mock.calls).toEqual([["60"]]);
    },
  );

  it.each(["saved data", "chart readiness"])(
    "applies only the last market while waiting for %s",
    async (stage) => {
      const { view, instance, finish } = create();
      if (stage === "chart readiness") await Promise.resolve();
      view.setSymbol("PERP_BTC_USDC");
      view.setSymbol("PERP_SOL_USDC");
      await Promise.resolve();
      finish();
      expect(instance.setSymbol).toHaveBeenCalledTimes(1);
      expect(instance.symbolInterval()).toEqual({
        symbol: "PERP_SOL_USDC",
        interval: "15",
      });
    },
  );

  it("applies the latest market and interval together when ready", async () => {
    const { view, widget, instance, finish } = create();
    view.setSymbol("PERP_BTC_USDC");
    view.setResolution("30");
    await Promise.resolve();
    expect(widget.mock.calls[0][0]).toMatchObject({
      symbol: "PERP_BTC_USDC",
      interval: "30",
    });
    finish();
    expect(instance.symbolInterval()).toEqual({
      symbol: "PERP_BTC_USDC",
      interval: "30",
    });
  });

  it("repairs a mismatched interval and leaves a matching one alone", async () => {
    const { view, chart, finish } = create();
    await Promise.resolve();
    finish();
    view.setResolution("60");
    view.setResolution("60");
    expect(chart.setResolution.mock.calls).toEqual([["60"]]);
  });

  it("leaves a matching market and its restored interval alone", async () => {
    const { view, instance, chart, finish } = create();
    view.setSymbol("exchange:ETH/USD");
    await Promise.resolve();
    finish();
    view.setSymbol("ETH");
    expect(instance.setSymbol).not.toHaveBeenCalled();
    expect(chart.setResolution).not.toHaveBeenCalled();
  });

  it("does not create a chart after removal during layout loading", async () => {
    const { view, widget } = create();
    view.remove();
    await Promise.resolve();
    expect(widget).not.toHaveBeenCalled();
  });

  it("ignores readiness after removal", async () => {
    const { view, chart, finish } = create();
    await Promise.resolve();
    view.setResolution("30");
    view.remove();
    finish();
    expect(chart.setResolution).not.toHaveBeenCalled();
  });

  it("flushes pending settings on removal", async () => {
    const { view, widget, finish } = create();
    await Promise.resolve();
    finish();
    widget.mock.calls[0][0].settings_adapter.setValue("style", "line");
    view.remove();
    expect(JSON.parse(localStorage.getItem("layout_adapter")!).style).toBe(
      "line",
    );
  });

  it("saves a pending drawing before removing the chart", async () => {
    const { view, instance, finish } = create();
    await Promise.resolve();
    finish();
    const [, changed] = instance.subscribe.mock.calls[0];
    changed();
    view.remove();
    expect(JSON.parse(localStorage.getItem("layout")!)).toEqual({
      drawings: ["trend_line"],
    });
  });
});

describe("withoutVolumeStudies", () => {
  it("removes saved volume studies while keeping other drawings", () => {
    const result = withoutVolumeStudies({
      charts: [
        {
          panes: [
            {
              sources: [
                { type: "MainSeries", id: "series" },
                { type: "Study", id: "volume", state: { name: "Volume" } },
                {
                  type: "Study",
                  id: "rsi",
                  state: { name: "Relative Strength Index" },
                },
              ],
            },
          ],
        },
      ],
    });

    expect(
      result.charts[0].panes[0].sources.map((source: any) => source.id),
    ).toEqual(["series", "rsi"]);
  });
});
