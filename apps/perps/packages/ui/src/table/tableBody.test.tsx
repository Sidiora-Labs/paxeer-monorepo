/** @vitest-environment jsdom */
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataTable } from "./dataTable";

type Market = { symbol: string; mark_price: number };
type Order = { symbol: string; order_id: string; quantity: number };

const columns = [
  { title: "Market", dataIndex: "symbol" },
  { title: "Mark", dataIndex: "mark_price" },
];

describe("DataTable live rows", () => {
  it("keeps a pressed row and cells through a quote update", () => {
    const onSelect = vi.fn();
    const onFavorite = vi.fn();
    const view = render(
      <DataTable<Market>
        columns={columns}
        dataSource={[{ symbol: "BTC", mark_price: 46000 }]}
        generatedRowKey={(record) => record.symbol}
        onRow={(record) => ({ onClick: () => onSelect(record.symbol) })}
        onCell={(column, record) =>
          column.id === "symbol"
            ? {
                children: (
                  <button
                    type="button"
                    data-testid="favorite"
                    onClick={(event) => {
                      event.stopPropagation();
                      onFavorite(record.symbol);
                    }}
                  >
                    {record.symbol}
                  </button>
                ),
              }
            : undefined
        }
      />,
    );

    const row = view.container.querySelector("tbody tr") as HTMLTableRowElement;
    const cells = [...row.querySelectorAll("td")];
    fireEvent.mouseDown(row);
    view.rerender(
      <DataTable<Market>
        columns={columns}
        dataSource={[{ symbol: "BTC", mark_price: 46001 }]}
        generatedRowKey={(record) => record.symbol}
        onRow={(record) => ({ onClick: () => onSelect(record.symbol) })}
        onCell={(column, record) =>
          column.id === "symbol"
            ? {
                children: (
                  <button
                    type="button"
                    data-testid="favorite"
                    onClick={(event) => {
                      event.stopPropagation();
                      onFavorite(record.symbol);
                    }}
                  >
                    {record.symbol}
                  </button>
                ),
              }
            : undefined
        }
      />,
    );

    const updatedRow = view.container.querySelector(
      "tbody tr",
    ) as HTMLTableRowElement;
    expect(updatedRow).toBe(row);
    expect([...updatedRow.querySelectorAll("td")]).toEqual(cells);
    fireEvent.mouseUp(row);
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("BTC");

    fireEvent.click(view.getByTestId("favorite"));
    expect(onFavorite).toHaveBeenCalledTimes(1);
    expect(onFavorite).toHaveBeenCalledWith("BTC");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("uses distinct index ids for repeated orders without a generated key", () => {
    let table:
      | { getRowModel: () => { rows: Array<{ id: string }> } }
      | undefined;
    const view = render(
      <DataTable<Order>
        columns={[
          { title: "Market", dataIndex: "symbol" },
          { title: "Order", dataIndex: "order_id" },
          { title: "Quantity", dataIndex: "quantity" },
        ]}
        dataSource={[
          { symbol: "BTC", order_id: "order-1", quantity: 1 },
          { symbol: "BTC", order_id: "order-2", quantity: 2 },
        ]}
        getTableInstance={(instance) => {
          table = instance;
        }}
      />,
    );

    expect(view.container.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(table?.getRowModel().rows.map((row) => row.id)).toEqual(["0", "1"]);
  });
});
