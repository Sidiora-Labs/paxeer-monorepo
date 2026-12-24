import { describe, expect, it } from "vitest";
import { OrderType } from "@paxeer-network/types";
import { positions } from "@paxeer-network/i18n/locale/module/positions";
import { getPositionCloseToastKey } from "./positionToast";

describe("position close feedback", () => {
  it.each([
    [OrderType.MARKET, 5, 5, "positions.toast.closed"],
    [OrderType.MARKET, 5, -5, "positions.toast.closed"],
    [OrderType.MARKET, 2, 5, "positions.toast.reduced"],
    [OrderType.MARKET, 2, -5, "positions.toast.reduced"],
    [OrderType.LIMIT, 5, 5, "positions.toast.closePlaced"],
  ])(
    "selects the truthful close notice for %s",
    (type, quantity, positionQuantity, key) => {
      expect(
        getPositionCloseToastKey({ type, quantity, positionQuantity }),
      ).toBe(key);
    },
  );

  it("names the position side and limit price", () => {
    expect(positions["positions.positionSide.long"]).toBe("long");
    expect(positions["positions.positionSide.short"]).toBe("short");
    expect(positions["positions.toast.closed"]).toBe(
      "{{market}} {{positionSide}} closed: {{quantity}} {{market}}.",
    );
    expect(positions["positions.toast.reduced"]).toBe(
      "{{market}} {{positionSide}} reduced by {{quantity}} {{market}}.",
    );
    expect(positions["positions.toast.closePlaced"]).toBe(
      "{{market}} {{positionSide}} closing order placed: {{quantity}} {{market}} at {{price}}.",
    );
  });
});
