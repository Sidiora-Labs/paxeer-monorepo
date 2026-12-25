// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@paxeer-network/types", () => ({ MarginMode: { CROSS: "CROSS" } }));
vi.mock("@paxeer-network/ui", () => ({
  Flex: ({ children }: any) => <div>{children}</div>,
  Spinner: () => <span role="progressbar" />,
  ListView: ({ dataSource, emptyView, renderItem }: any) => (
    <div>
      {dataSource.length > 0
        ? dataSource.map((item: any, index: number) => (
            <div key={index}>{renderItem(item, index)}</div>
          ))
        : (emptyView ?? "No results found")}
    </div>
  ),
}));
vi.mock("@paxeer-network/ui-connector", () => ({}));
vi.mock("../../provider/symbolProvider", () => ({
  SymbolProvider: ({ children }: any) => children,
}));
vi.mock("./desktop/useColumn", () => ({ useColumn: () => [] }));
vi.mock("./mobile/positionCell", () => ({
  PositionCellWidget: ({ item }: any) => <span>{item.symbol}</span>,
}));
vi.mock("./positionsRowProvider", () => ({
  PositionsRowProvider: ({ children }: any) => children,
}));

import { MobilePositions } from "./positions.ui";

afterEach(cleanup);

const list = (isLoading: boolean, dataSource: any[]) =>
  render(<MobilePositions {...({ isLoading, dataSource } as any)} />);

it("does not call the list empty while a new position is awaited", () => {
  list(true, []);
  expect(screen.queryByText("No results found")).toBeNull();
  expect(screen.getByRole("progressbar")).toBeTruthy();
});

it("calls the list empty when nothing is awaited", () => {
  list(false, []);
  expect(screen.getByText("No results found")).toBeTruthy();
});

it("shows the rows it has while loading", () => {
  list(true, [{ symbol: "PERP_PAX_USDC" }]);
  expect(screen.getByText("PERP_PAX_USDC")).toBeTruthy();
});
