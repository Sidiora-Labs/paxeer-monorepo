import { positionDetailFields } from "./positionDetails";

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
