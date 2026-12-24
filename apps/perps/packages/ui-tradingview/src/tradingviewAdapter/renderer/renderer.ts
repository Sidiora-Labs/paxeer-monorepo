import {
  IChartingLibraryWidget,
  IBrokerConnectionAdapterHost,
} from "../charting_library";
import useBroker from "../hooks/useBroker";
import { ChartPosition } from "../type";
import { ExecutionService } from "./execution.service";
import {
  LiquidationLineService,
  type LiquidationLineRenderParams,
} from "./liquidationLine.service";
import { OrderLineService } from "./orderLine.service";
import { PositionLineService } from "./positionLine.service";
import { TPSLService } from "./tpsl.service";
import { MarkPriceLineService } from "./markPriceLine.service";

export class Renderer {
  private instance: IChartingLibraryWidget;
  private positionLineService: PositionLineService;
  private orderLineService: OrderLineService;
  private executionService: ExecutionService;
  private tpslService: TPSLService;
  private liquidationLineService: LiquidationLineService;
  private markPriceLineService: MarkPriceLineService;

  constructor(
    instance: IChartingLibraryWidget,
    host?: IBrokerConnectionAdapterHost,
    broker?: ReturnType<typeof useBroker>,
  ) {
    this.instance = instance;
    // Public charts are rendered before an account exists. Keep every service
    // drawable while making all broker actions harmless until one is supplied.
    const safeBroker =
      broker ??
      ({
        colorConfig: {},
        cancelOrder: () => undefined,
        closePosition: () => undefined,
        editOrder: () => undefined,
        sendLimitOrder: () => undefined,
        sendMarketOrder: () => undefined,
        getSymbolInfo: () => undefined,
        mode: undefined,
      } as unknown as ReturnType<typeof useBroker>);
    this.positionLineService = new PositionLineService(instance, safeBroker);
    this.orderLineService = new OrderLineService(instance, safeBroker);
    this.executionService = new ExecutionService(instance, safeBroker);
    this.tpslService = new TPSLService(instance, safeBroker);
    this.liquidationLineService = new LiquidationLineService(
      instance,
      safeBroker,
    );
    this.markPriceLineService = new MarkPriceLineService(instance);
  }

  async renderPositions(positions: ChartPosition[] | null) {
    await this.chartReady();
    await this.onDataLoaded();
    this.positionLineService.renderPositions(positions);
    this.orderLineService.updatePositions(positions);
    this.tpslService.updatePositions(positions);
  }

  /** Update liquidation price lines (positions + optional estimated from Order Entry). */
  renderLiquidationLine(params: LiquidationLineRenderParams): void {
    this.liquidationLineService.renderLiquidationLine(params);
  }

  renderMarkPrice(symbol: string, markPrice?: number | null): void {
    this.markPriceLineService.render(symbol, markPrice);
  }

  async renderPendingOrders(pendingOrders: any) {
    await this.chartReady();
    this.orderLineService.renderPendingOrders(pendingOrders);
  }

  async renderFilledOrders(filledOrders: any, basePriceDecimal: number) {
    await this.chartReady();
    await this.onDataLoaded();

    this.executionService.renderExecutions(filledOrders, basePriceDecimal);
  }

  remove() {
    this.orderLineService.removeAll();
    this.positionLineService.removePositions();
    this.liquidationLineService.remove();
    this.executionService.destroy();
    this.markPriceLineService.remove();
  }

  onDataLoaded(): Promise<void> {
    if (this.instance.activeChart().symbolExt()) {
      return Promise.resolve();
    }

    return new Promise((resolve) =>
      this.instance
        .activeChart()
        .onDataLoaded()
        .subscribe(
          null,
          () => {
            resolve();
          },
          true,
        ),
    );
  }

  chartReady(): Promise<void> {
    return new Promise((resolve) =>
      this.instance.onChartReady(() => {
        try {
          this.instance.activeChart().dataReady(() => resolve());
        } catch (err: any) {
          if (err!.toString().includes("tradingViewApi")) {
            // hot reload error will be silent
          } else {
            console.log("-- chartReady error", err);
            // throw err;
          }
        }
      }),
    );
  }
}
