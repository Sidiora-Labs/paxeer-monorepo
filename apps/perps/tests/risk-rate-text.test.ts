import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

type RiskRateModule = typeof import("../packages/trading-next/src/components/desktop/riskRate/riskRate.script");

const copies = {
  "trading-next": () =>
    import("../packages/trading-next/src/components/desktop/riskRate/riskRate.script"),
  trading: () =>
    import("../packages/trading/src/components/desktop/riskRate/riskRate.script"),
};

// The rate is mmr / marginRatio * 100; with a margin ratio of 1 the rate is mmr * 100.
const shown: [rate: number, text: string][] = [
  [0, "0%"],
  [10, "10%"],
  [80, "80%"],
  [90, "90%"],
  [100, "100%"],
  [90.5, "90.5%"],
  [90.1, "90.1%"],
  [99.99, "99.99%"],
];

async function load(context: TestContext, copy: keyof typeof copies) {
  const previousGateway = process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
  context.after(() => {
    if (previousGateway === undefined)
      delete process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL;
    else process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = previousGateway;
  });
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://app.hyperpax.xyz";
  return (await copies[copy]()) as RiskRateModule;
}

for (const copy of Object.keys(copies) as (keyof typeof copies)[]) {
  test(`${copy}: the risk rate keeps the zeros of a whole number`, async (context) => {
    const { riskRateText, getRiskRateColor } = await load(context, copy);
    for (const [rate, text] of shown) {
      const mmr = rate / 100;
      const actual = riskRateText(true, 1, mmr);
      assert.equal(actual, text, `rate ${rate}`);
      // the colour is read from the shown text and must match the true number
      assert.deepEqual(
        getRiskRateColor(parseFloat(actual)),
        getRiskRateColor(rate),
        `colour at rate ${rate}`,
      );
    }
    assert.equal(riskRateText(true, 1, 0.901), "90.1%");
    assert.deepEqual(getRiskRateColor(90), {
      isHigh: true,
      isMedium: false,
      isLow: false,
      isDefault: false,
    });
    assert.deepEqual(getRiskRateColor(10), {
      isHigh: false,
      isMedium: false,
      isLow: true,
      isDefault: false,
    });
  });

  test(`${copy}: the risk rate's early returns are unchanged`, async (context) => {
    const { riskRateText } = await load(context, copy);
    assert.equal(riskRateText(false, 1, 0.5), "--");
    assert.equal(riskRateText(true, null, 0.5), "--");
    assert.equal(riskRateText(true, 1, null), "--");
    assert.equal(riskRateText(true, 0, 0.5), "0%");
    assert.equal(riskRateText(true, 1, 0), "0%");
  });
}
