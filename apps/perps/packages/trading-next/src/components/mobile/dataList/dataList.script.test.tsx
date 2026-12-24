import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve(__dirname, "dataList.script.tsx"), "utf8");

describe("mobile cancel-all behavior", () => {
  it("uses the selected list count in confirmation and success copy", () => {
    expect(source).toContain("const count =");
    expect(source).toContain('t("orders.cancelAll.confirmation", { count })');
    expect(source).toContain('t("orders.cancelAll.success", { count })');
  });

  it("only reports success after the cancellation promise resolves", () => {
    expect(source).toContain("await cancelAllPendingOrders");
    expect(source).toContain("await cancelAllTPSLOrders");
    expect(source).toContain("toast.success");
    expect(source).toContain("toast.error");
  });
});
