import { mergePositionDetails, positionDetailFields } from "./positionDetails";

test("keeps a zero liquidation price so the UI can explain it", () => {
  expect(
    positionDetailFields({
      sizeBase: 2n,
      liquidationPrice: 0n,
      fundingOwedUsd: 3n,
    }),
  ).toEqual({
    sizeBase: "2",
    liquidationPrice: "0",
    fundingOwedUsd: "3",
  });
});

test("shows a set price and leaves out the side the chain holds as zero", () => {
  const [row] = mergePositionDetails([{ positionId: "1" }], {
    "1": { takeProfitPrice: "0", stopLossPrice: "2700000000000000000" },
  });
  expect(row).toMatchObject({
    full_tp_sl: { tp_trigger_price: undefined, sl_trigger_price: 2.7 },
  });
});
