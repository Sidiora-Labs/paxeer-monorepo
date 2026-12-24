import { i18n } from "@paxeer-network/i18n";
import { commify } from "@paxeer-network/utils";
import type {
  EntityId,
  IChartWidgetApi,
  ILineDataSourceApi,
  VisiblePriceRange,
} from "../charting_library";

const MARK_LINE_COLOR = "#F0B90B";
const MAX_VISIBLE_RANGE_MULTIPLIER = 2;
const RANGE_PADDING_RATIO = 0.02;

export function expandPriceRangeForMark(
  range: VisiblePriceRange | null,
  markPrice: number,
): VisiblePriceRange | null {
  if (
    !range ||
    !Number.isFinite(markPrice) ||
    !Number.isFinite(range.from) ||
    !Number.isFinite(range.to) ||
    range.from >= range.to ||
    (markPrice >= range.from && markPrice <= range.to)
  ) {
    return null;
  }

  const candleRange = range.to - range.from;
  const distance =
    markPrice < range.from ? range.from - markPrice : markPrice - range.to;
  // Keep the candles at least half of the resulting scale. Padding is based on
  // the candle range so a high-priced market cannot flatten a tight chart.
  const padding = candleRange * RANGE_PADDING_RATIO;
  const expanded = {
    from: Math.min(range.from, markPrice) - padding,
    to: Math.max(range.to, markPrice) + padding,
  };
  if (
    distance <= 0 ||
    expanded.to - expanded.from > candleRange * MAX_VISIBLE_RANGE_MULTIPLIER
  ) {
    return null;
  }
  return expanded;
}

type MarkPriceShape = Pick<ILineDataSourceApi, "setPoints" | "setProperties">;
type MarkPriceChart = Pick<
  IChartWidgetApi,
  "createShape" | "removeEntity" | "dataReady"
> & {
  getShapeById(entityId: EntityId): MarkPriceShape;
};
type MarkPriceWidget = { activeChart(): MarkPriceChart };

export class MarkPriceLineService {
  private readonly instance: MarkPriceWidget;
  private lineId: EntityId | null = null;
  private line: MarkPriceShape | null = null;
  private symbol = "";
  private requestedPrice: number | null = null;
  private drawing = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failureReported = false;

  constructor(instance: MarkPriceWidget) {
    this.instance = instance;
  }

  render(symbol: string, markPrice?: number | null): void {
    if (symbol !== this.symbol) {
      this.remove();
      this.symbol = symbol;
    }

    if (!Number.isFinite(markPrice)) {
      this.remove();
      return;
    }

    this.requestedPrice = markPrice as number;
    this.scheduleDraw();
  }

  remove(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const lineId = this.lineId;
    this.lineId = null;
    this.line = null;
    this.requestedPrice = null;
    this.failureReported = false;
    if (lineId) {
      try {
        this.instance.activeChart().removeEntity(lineId);
      } catch (error: unknown) {
        this.reportFailure(error);
      }
    }
  }

  private scheduleDraw(): void {
    if (
      this.drawing ||
      this.retryTimer !== null ||
      this.requestedPrice === null
    ) {
      return;
    }
    void this.drawLatest();
  }

  private scheduleRetry(chart: Pick<IChartWidgetApi, "dataReady">): void {
    if (this.retryTimer !== null || this.requestedPrice === null) {
      return;
    }
    const retry = () => {
      this.retryTimer = null;
      this.scheduleDraw();
    };
    try {
      chart.dataReady(retry);
    } catch (error: unknown) {
      this.reportFailure(error);
    }
    this.retryTimer = setTimeout(retry, 50);
  }

  private reportFailure(error: unknown): void {
    if (this.failureReported) {
      return;
    }
    this.failureReported = true;
    console.error("Unable to draw mark price line", error);
  }

  private async drawLatest(): Promise<void> {
    if (this.drawing || this.requestedPrice === null) {
      return;
    }
    this.drawing = true;
    const price = this.requestedPrice;
    const symbol = this.symbol;
    const point = { time: Math.floor(Date.now() / 1000), price };
    let chart: MarkPriceChart | null = null;
    try {
      chart = this.instance.activeChart();
      if (this.line && this.lineId) {
        this.line.setPoints([point]);
        this.line.setProperties({
          text: `${i18n.t("tradingView.mark")} ${commify(price)}`,
        });
      } else {
        // The shipped declaration is synchronous, while some library builds
        // resolve the drawing ID after the chart has finished loading.
        const id = await Promise.resolve(
          chart.createShape(point, {
            shape: "horizontal_line",
            text: `${i18n.t("tradingView.mark")} ${commify(price)}`,
            lock: true,
            disableSelection: true,
            disableSave: true,
            disableUndo: true,
            zOrder: "bottom",
            overrides: {
              "linetoolhorzline.linecolor": MARK_LINE_COLOR,
              "linetoolhorzline.textcolor": MARK_LINE_COLOR,
              "linetoolhorzline.showLabel": true,
              "linetoolhorzline.showPrice": true,
              "linetoolhorzline.linewidth": 2,
            },
          }),
        );
        if (!id) {
          this.reportFailure(new Error("TradingView returned no mark line ID"));
          this.scheduleRetry(chart);
          return;
        }
        if (symbol !== this.symbol || this.requestedPrice === null) {
          chart.removeEntity(id);
          return;
        }
        this.lineId = id;
        this.line = await Promise.resolve(chart.getShapeById(id));
        if (this.requestedPrice !== null && this.requestedPrice !== price) {
          const latestPrice = this.requestedPrice;
          this.line.setPoints([
            { time: Math.floor(Date.now() / 1000), price: latestPrice },
          ]);
          this.line.setProperties({
            text: `${i18n.t("tradingView.mark")} ${commify(latestPrice)}`,
          });
        }
      }
      this.failureReported = false;
    } catch (error: unknown) {
      const failedLineId = this.lineId;
      this.lineId = null;
      this.line = null;
      this.reportFailure(error);
      if (failedLineId && chart) {
        try {
          chart.removeEntity(failedLineId);
        } catch (removeError: unknown) {
          this.reportFailure(removeError);
        }
      }
      if (this.requestedPrice !== null) {
        try {
          chart = chart ?? this.instance.activeChart();
          this.scheduleRetry(chart);
        } catch (retryError: unknown) {
          this.reportFailure(retryError);
        }
      }
    } finally {
      this.drawing = false;
    }
  }
}
