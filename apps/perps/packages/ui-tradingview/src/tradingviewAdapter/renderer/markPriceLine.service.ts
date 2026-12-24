import { i18n } from "@paxeer-network/i18n";
import { commify } from "@paxeer-network/utils";
import type {
  EntityId,
  IChartingLibraryWidget,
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

export class MarkPriceLineService {
  private readonly instance: IChartingLibraryWidget;
  private lineId: EntityId | null = null;
  private line: ILineDataSourceApi | null = null;
  private symbol = "";

  constructor(instance: IChartingLibraryWidget) {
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

    const price = markPrice as number;
    const point = { time: Math.floor(Date.now() / 1000), price };
    try {
      if (!this.lineId || !this.line) {
        const id = this.instance.activeChart().createShape(point, {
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
        });
        if (!id) return;
        this.lineId = id;
        this.line = this.instance.activeChart().getShapeById(id);
      } else {
        this.line.setPoints([point]);
        this.line.setProperties({
          text: `${i18n.t("tradingView.mark")} ${commify(price)}`,
        });
      }
    } catch {
      // TradingView can briefly invalidate its drawing API during a symbol switch.
    }
  }

  remove(): void {
    if (this.lineId) {
      try {
        this.instance.activeChart().removeEntity(this.lineId);
      } catch {
        // The chart may already have been removed during widget teardown.
      }
    }
    this.lineId = null;
    this.line = null;
  }
}
