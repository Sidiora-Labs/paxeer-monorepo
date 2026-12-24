import { i18n } from "@paxeer-network/i18n";
import { commify } from "@paxeer-network/utils";
import type {
  EntityId,
  IChartingLibraryWidget,
  ILineDataSourceApi,
  VisiblePriceRange,
} from "../charting_library";

const MARK_LINE_COLOR = "#F0B90B";
const MAX_SCALE_EXPANSION_RATIO = 0.05;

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

  const distance =
    markPrice < range.from ? range.from - markPrice : markPrice - range.to;
  const ratio = distance / Math.max(range.to - range.from, Math.abs(markPrice));
  if (ratio > MAX_SCALE_EXPANSION_RATIO) {
    return null;
  }

  const padding = Math.max(
    (range.to - range.from) * 0.02,
    Math.abs(markPrice) * 0.002,
  );
  return {
    from: Math.min(range.from, markPrice) - padding,
    to: Math.max(range.to, markPrice) + padding,
  };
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
      this.keepMarkInView(price);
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

  private keepMarkInView(markPrice: number): void {
    const pane = this.instance
      .activeChart()
      .getPanes()
      .find((candidate) => candidate.hasMainSeries());
    const scale = pane?.getMainSourcePriceScale();
    const range = scale?.getVisiblePriceRange() ?? null;
    const expanded = expandPriceRangeForMark(range, markPrice);
    if (expanded) scale?.setVisiblePriceRange(expanded);
  }
}
