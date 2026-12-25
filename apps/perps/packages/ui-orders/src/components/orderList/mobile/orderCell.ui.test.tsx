/** @jest-environment jsdom */
import React from "react";
import { render } from "@testing-library/react";

jest.mock("../../orders.widget", () => ({
  TabType: {
    all: "all",
    pending: "pending",
    tp_sl: "tp_sl",
    filled: "filled",
    cancelled: "cancelled",
    rejected: "rejected",
    orderHistory: "orderHistory",
  },
}));
jest.mock("@paxeer-network/types", () => ({
  AlgoOrderRootType: { TRAILING_STOP: "TRAILING_STOP" },
}));
jest.mock("@paxeer-network/ui", () => ({
  Divider: () => null,
  Flex: ({ children }: any) => <div>{children}</div>,
  Grid: ({ children }: any) => <div>{children}</div>,
  Text: ({ children }: any) => <span>{children}</span>,
}));
jest.mock("./bracketOrderPrice", () => ({
  BracketOrderPriceWidget: () => null,
}));
jest.mock("./cancelBtn", () => ({ CancelBtnWidget: () => null }));
jest.mock("./editBtn", () => ({ EditBtnWidget: () => null }));
jest.mock("./items", () => {
  const item = (name: string) => () => <span data-testid={name} />;
  return {
    OrderTime: item("OrderTime"),
    SymbolToken: item("SymbolToken"),
    OrderTypeView: item("OrderTypeView"),
    Qty: item("Qty"),
    Filled: item("Filled"),
    EstTotal: item("EstTotal"),
    TriggerPrice: item("TriggerPrice"),
    LimitPrice: item("LimitPrice"),
    MarkPrice: item("MarkPrice"),
    TPTrigger: item("TPTrigger"),
    TPPrice: item("TPPrice"),
    TPSLQuantity: item("TPSLQuantity"),
    SLTrigger: item("SLTrigger"),
    SLPrice: item("SLPrice"),
    AvgPrice: item("AvgPrice"),
    OrderPrice: item("OrderPrice"),
    RealizedPnL: item("RealizedPnL"),
    OrderState: item("OrderState"),
    Fee: item("Fee"),
    TrailingCallback: item("TrailingCallback"),
    TrailingPrice: item("TrailingPrice"),
  };
});

import { Body } from "./orderCell.ui";

const state = (type: string) =>
  ({
    type,
    item: { type: "LIMIT" },
  }) as any;

describe("mobile pending order card", () => {
  it("renders five compact fields for a limit order without a trigger field", () => {
    const { queryByTestId, getByTestId } = render(
      <Body {...state("pending")} />,
    );
    expect(queryByTestId("TriggerPrice")).toBeNull();
    for (const name of ["Qty", "Filled", "EstTotal", "LimitPrice", "MarkPrice"])
      expect(getByTestId(name)).toBeTruthy();
  });

  it("keeps the trigger field for a stop order", () => {
    const { getByTestId } = render(
      <Body {...{ ...state("pending"), item: { type: "STOP_LIMIT" } }} />,
    );
    expect(getByTestId("TriggerPrice")).toBeTruthy();
  });

  it("keeps the trigger field for an algo stop limit", () => {
    const { getByTestId } = render(
      <Body
        {...{
          ...state("pending"),
          item: { type: "LIMIT", algo_type: "STOP" },
        }}
      />,
    );
    expect(getByTestId("TriggerPrice")).toBeTruthy();
  });
});
