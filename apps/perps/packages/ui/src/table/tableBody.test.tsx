/** @vitest-environment jsdom */
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataTable } from "./dataTable";

type Market = { symbol: string; mark_price: number };

const columns = [
  { title: "Market", dataIndex: "symbol" },
  { title: "Mark", dataIndex: "mark_price" },
];

describe("DataTable live rows", () => {
  it("keeps a pressed row through a quote update and selects it once", () => {
    const onSelect = vi.fn();
    const view = render(
      <DataTable<Market>
        columns={columns}
        dataSource={[{ symbol: "BTC", mark_price: 46000 }]}
        generatedRowKey={(record) => record.symbol}
        onRow={(record) => ({ onClick: () => onSelect(record.symbol) })}
      />,
    );

    const row = view.container.querySelector("tbody tr") as HTMLTableRowElement;
    fireEvent.mouseDown(row);
    view.rerender(
      <DataTable<Market>
        columns={columns}
        dataSource={[{ symbol: "BTC", mark_price: 46001 }]}
        generatedRowKey={(record) => record.symbol}
        onRow={(record) => ({ onClick: () => onSelect(record.symbol) })}
      />,
    );

    const updatedRow = view.container.querySelector(
      "tbody tr",
    ) as HTMLTableRowElement;
    expect(updatedRow).toBe(row);
    fireEvent.mouseUp(row);
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("BTC");
  });
});
