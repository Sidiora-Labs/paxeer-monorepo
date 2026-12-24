/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(async () => ({
    success: true,
    data: { filled_quantity_known: true, filled_quantity: "0" },
  })),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@paxeer-network/hooks", () => ({
  useMutation: () => [mocks.create, { isMutating: false }],
}));
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@paxeer-network/ui", () => ({
  Button: (props: any) => <button {...props} />,
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock("@paxeer-network/utils", () => ({
  formatSymbol: (symbol: string) => symbol,
}));
vi.mock("@paxeer-network/paxeer-backend/core/errors/classify", () => ({
  errorMessageForDisplay: (error: any) => String(error?.message ?? error),
}));

import { Renew } from "./renew";

describe("Renew submission", () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.create.mockClear();
    mocks.success.mockClear();
    mocks.error.mockClear();
  });

  const record = {
    symbol: "PAX-USDC",
    type: "LIMIT",
    price: "2.6",
    quantity: "5",
    amount: "13",
    side: "BUY",
  };

  it("sends one order for two quick presses and shows one notice", async () => {
    const { getByRole } = render(<Renew record={record} />);
    const button = getByRole("button");
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("shows a returned venue refusal once", async () => {
    mocks.create.mockResolvedValueOnce({
      success: false,
      message: "PerpsSlippageExceeded",
    });
    const { getByRole } = render(<Renew record={record} />);
    fireEvent.click(getByRole("button"));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("catches a wallet rejection instead of leaving an unhandled rejection", async () => {
    mocks.create.mockRejectedValueOnce(new Error("User rejected the request"));
    const { getByRole } = render(<Renew record={record} />);
    fireEvent.click(getByRole("button"));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
    expect(mocks.error).toHaveBeenCalledWith("User rejected the request");
  });
});
