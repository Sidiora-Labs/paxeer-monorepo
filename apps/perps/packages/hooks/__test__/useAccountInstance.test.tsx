import { renderHook } from "@testing-library/react-hooks";
import { useAccountInstance } from "../src/useAccountInstance";

describe("useAccount", () => {
  test("refuses to run outside the network provider", () => {
    const { result } = renderHook(() => {
      return useAccountInstance();
    });

    expect(result.error?.message).toContain(
      "configStore is not defined, please use PaxeerNetworkProvider",
    );
  });
});
