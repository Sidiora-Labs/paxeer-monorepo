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

describe("MarkPriceLineService", () => {
  it("creates one locked line and moves it instead of recreating it", () => {
    const shape = {
      setPoints: jest.fn(),
      setProperties: jest.fn(),
    };
    const chart = {
      createShape: jest.fn(() => "mark-id"),
      getShapeById: jest.fn(() => shape),
      removeEntity: jest.fn(),
      getPanes: jest.fn(() => []),
    };
    const service = new MarkPriceLineService({
      activeChart: () => chart,
    } as any);

    service.render("ETH", 1500);
    service.render("ETH", 1501);

    expect(chart.createShape).toHaveBeenCalledTimes(1);
    expect(chart.createShape.mock.calls[0][1]).toMatchObject({
      shape: "horizontal_line",
      lock: true,
      disableSelection: true,
      disableSave: true,
      text: "Mark 1500",
    });
    expect(shape.setPoints).toHaveBeenCalledTimes(1);
    expect(shape.setProperties).toHaveBeenCalledWith({ text: "Mark 1501" });
  });

  it("removes the line when the market changes", () => {
    const chart = {
      createShape: jest.fn(() => "mark-id"),
      getShapeById: jest.fn(() => ({
        setPoints: jest.fn(),
        setProperties: jest.fn(),
      })),
      removeEntity: jest.fn(),
      getPanes: jest.fn(() => []),
    };
    const service = new MarkPriceLineService({
      activeChart: () => chart,
    } as any);
    service.render("ETH", 1500);
    service.render("BTC", 47000);
    expect(chart.removeEntity).toHaveBeenCalledWith("mark-id");
    expect(chart.createShape).toHaveBeenCalledTimes(2);
  });

  it("does not expand a tight BTC range for a distant mark", () => {
    expect(
      expandPriceRangeForMark({ from: 47_000, to: 47_050 }, 47_500),
    ).toBeNull();
  });

  it("leaves the trader's visible range untouched for every mark update", () => {
    const shape = {
      setPoints: jest.fn(),
      setProperties: jest.fn(),
    };
    const scale = {
      isAutoScale: jest.fn(() => true),
      getVisiblePriceRange: jest.fn(() => ({ from: 47_000, to: 47_050 })),
      setVisiblePriceRange: jest.fn(),
    };
    const chart = {
      createShape: jest.fn(() => "mark-id"),
      getShapeById: jest.fn(() => shape),
      removeEntity: jest.fn(),
      getPanes: jest.fn(() => [
        { hasMainSeries: () => true, getMainSourcePriceScale: () => scale },
      ]),
    };
    const service = new MarkPriceLineService({
      activeChart: () => chart,
    } as any);

    for (let index = 0; index < 60; index += 1) {
      service.render("BTC", 47_500 + index);
    }

    expect(scale.setVisiblePriceRange).not.toHaveBeenCalled();
    expect(scale.getVisiblePriceRange).not.toHaveBeenCalled();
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
