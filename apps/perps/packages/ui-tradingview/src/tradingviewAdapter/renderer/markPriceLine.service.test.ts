import type {
  EntityId,
  IChartWidgetApi,
  ILineDataSourceApi,
} from "../charting_library";
import {
  expandPriceRangeForMark,
  MarkPriceLineService,
} from "./markPriceLine.service";

jest.mock("@paxeer-network/i18n", () => ({
  i18n: { t: (key: string) => (key.endsWith("mark") ? "Mark" : "Index") },
}));
jest.mock("@paxeer-network/utils", () => ({
  commify: (value: number) => String(value),
}));

const entityId = "mark-id" as EntityId;

function makeShape() {
  const setPoints = jest.fn<ILineDataSourceApi["setPoints"]>();
  const setProperties = jest.fn<ILineDataSourceApi["setProperties"]>();
  const shape: ILineDataSourceApi = {
    isSelectionEnabled: () => false,
    setSelectionEnabled: () => undefined,
    isSavingEnabled: () => false,
    setSavingEnabled: () => undefined,
    isShowInObjectsTreeEnabled: () => false,
    setShowInObjectsTreeEnabled: () => undefined,
    isUserEditEnabled: () => false,
    setUserEditEnabled: () => undefined,
    bringToFront: () => undefined,
    sendToBack: () => undefined,
    getProperties: () => ({}),
    setProperties,
    getPoints: () => [],
    setPoints,
    getAnchoredPosition: () => undefined,
    setAnchoredPosition: () => undefined,
  };
  return { shape, setPoints, setProperties };
}

function makeChart(createShape: IChartWidgetApi["createShape"]) {
  const { shape, setPoints, setProperties } = makeShape();
  let readyCallback: (() => void) | undefined;
  const dataReady: IChartWidgetApi["dataReady"] = (callback) => {
    readyCallback = callback;
    return false;
  };
  const chart = {
    createShape,
    getShapeById: () => shape,
    removeEntity: jest.fn<IChartWidgetApi["removeEntity"]>(),
    dataReady,
  };
  return {
    chart,
    setPoints,
    setProperties,
    getReadyCallback: () => readyCallback,
  };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe("MarkPriceLineService", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("creates a line from the first known mark and moves one line for ten marks", async () => {
    const createShape = jest.fn<IChartWidgetApi["createShape"]>(() => entityId);
    const fake = makeChart(createShape);
    const service = new MarkPriceLineService({
      activeChart: () => fake.chart,
    });

    for (let price = 1500; price < 1510; price += 1) {
      service.render("ETH", price);
      await flush();
    }

    expect(createShape).toHaveBeenCalledTimes(1);
    expect(createShape.mock.calls[0]?.[1]).toMatchObject({
      shape: "horizontal_line",
      lock: true,
      disableSelection: true,
      disableSave: true,
      text: "Mark 1500",
      overrides: {
        "linetoolhorzline.linecolor": "#F0B90B",
        "linetoolhorzline.textcolor": "#F0B90B",
      },
    });
    expect(fake.setPoints).toHaveBeenCalledTimes(9);
    expect(fake.setProperties).toHaveBeenLastCalledWith({ text: "Mark 1509" });
    service.remove();
  });

  it("retries a null shape when chart data becomes ready", async () => {
    let attempts = 0;
    const createShape: IChartWidgetApi["createShape"] = () => {
      attempts += 1;
      return attempts === 1 ? null : entityId;
    };
    const fake = makeChart(createShape);
    jest.useFakeTimers();
    const errorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const service = new MarkPriceLineService({ activeChart: () => fake.chart });

    service.render("ETH", 1500);
    await flush();
    fake.getReadyCallback()?.();
    jest.advanceTimersByTime(50);
    await flush();

    expect(attempts).toBe(2);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    service.remove();
  });

  it("handles a throwing chart and a late promise ID without losing the latest mark", async () => {
    let attempts = 0;
    const createShape = jest.fn<IChartWidgetApi["createShape"]>(() => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("chart not ready");
      }
      return Promise.resolve(entityId);
    });
    const fake = makeChart(createShape);
    jest.useFakeTimers();
    const errorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const service = new MarkPriceLineService({ activeChart: () => fake.chart });

    service.render("ETH", 1500);
    service.render("ETH", 1501);
    await flush();
    fake.getReadyCallback()?.();
    jest.advanceTimersByTime(50);
    await flush();

    expect(attempts).toBe(2);
    expect(createShape).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ text: "Mark 1501" }),
    );
    expect(errorSpy).toHaveBeenCalledTimes(1);
    service.remove();
  });

  it("removes the old line on market changes and when the chart is removed", async () => {
    const createShape = jest.fn<IChartWidgetApi["createShape"]>(() => entityId);
    const fake = makeChart(createShape);
    const service = new MarkPriceLineService({ activeChart: () => fake.chart });

    service.render("ETH", 1500);
    await flush();
    service.render("BTC", 47000);
    await flush();
    service.remove();

    expect(fake.chart.removeEntity).toHaveBeenCalledWith(entityId);
    expect(createShape).toHaveBeenCalledTimes(2);
  });

  it("leaves the trader visible range untouched", async () => {
    const createShape = jest.fn<IChartWidgetApi["createShape"]>(() => entityId);
    const fake = makeChart(createShape);
    const service = new MarkPriceLineService({ activeChart: () => fake.chart });

    for (let index = 0; index < 60; index += 1) {
      service.render("BTC", 47500 + index);
      await flush();
    }

    expect(fake.setPoints).toHaveBeenCalledTimes(59);
    service.remove();
  });
});

describe("expandPriceRangeForMark", () => {
  it("expands a nearby mark and leaves a far mark alone", () => {
    expect(expandPriceRangeForMark({ from: 100, to: 110 }, 111)).toEqual({
      from: 99.8,
      to: 111.2,
    });
    expect(expandPriceRangeForMark({ from: 100, to: 110 }, 120)).toBeNull();
  });
});
