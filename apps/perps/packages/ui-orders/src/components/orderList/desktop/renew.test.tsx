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
  confirm: vi.fn(async () => true),
}));

vi.mock("@paxeer-network/hooks", () => ({
  useMutation: () => [mocks.create, { isMutating: false }],
}));
vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@paxeer-network/ui", () => ({
  Button: (props: any) => <button {...props} />,
  modal: { confirm: mocks.confirm },
  Text: ({ children }: any) => <span>{children}</span>,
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
    mocks.confirm.mockClear();
    mocks.confirm.mockResolvedValue(true);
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

  it("asks before wallet funding and sends only after yes", async () => {
    mocks.create.mockImplementationOnce(
      async (_body: any, _params: any, config: any) => {
        const approved = await config.nativeOptions.beforeWalletFunding({
          source: "wallet",
          requiredAmount: 1_250_000n,
          depositAmount: 0n,
        });
        if (!approved) return { success: false, data: { cancelled: true } };
        return {
          success: true,
          data: { filled_quantity_known: true, filled_quantity: "0" },
        };
      },
    );
    const { getByRole } = render(<Renew record={record} />);
    fireEvent.click(getByRole("button"));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("does not notify or submit when the funding window is closed", async () => {
    mocks.confirm.mockRejectedValueOnce(new Error("closed"));
    mocks.create.mockImplementationOnce(
      async (_body: any, _params: any, config: any) => {
        const approved = await config.nativeOptions.beforeWalletFunding({
          source: "split",
          requiredAmount: 2_000_000n,
          depositAmount: 750_000n,
        });
        return approved
          ? {
              success: true,
              data: { filled_quantity_known: true, filled_quantity: "0" },
            }
          : { success: false, data: { cancelled: true } };
      },
    );
    const { getByRole } = render(<Renew record={record} />);
    fireEvent.click(getByRole("button"));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("opens one funding window for two quick presses", async () => {
    let resolveConfirm!: (value: boolean) => void;
    mocks.confirm.mockImplementationOnce(
      () => new Promise((resolve) => (resolveConfirm = resolve)),
    );
    mocks.create.mockImplementationOnce(
      async (_body: any, _params: any, config: any) => {
        await config.nativeOptions.beforeWalletFunding({
          source: "wallet",
          requiredAmount: 1_000_000n,
          depositAmount: 0n,
        });
        return {
          success: true,
          data: { filled_quantity_known: true, filled_quantity: "0" },
        };
      },
    );
    const { getByRole } = render(<Renew record={record} />);
    const button = getByRole("button");
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    resolveConfirm(true);
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("always asks before an opening renew, even when it uses margin", async () => {
    const opening = { ...record, reduce_only: false };
    mocks.create.mockImplementationOnce(
      async (_body: any, _params: any, config: any) => {
        await config.nativeOptions.beforeWalletFunding({
          source: "margin",
          requiredAmount: 2_000_000n,
          depositAmount: 0n,
          side: "BUY",
          quantity: 5n * 10n ** 18n,
          market: "PAX-USDC",
          price: 2_600000000000000000n,
          leverage: 5n * 10n ** 18n,
          collateralAmount: 2_000_000n,
        });
        return { success: true, data: { filled_quantity_known: true } };
      },
    );
    const { getByRole } = render(<Renew record={opening} />);
    fireEvent.click(getByRole("button"));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ reduce_only: false });
  });

  it("passes a reduce-only mark without opening a confirmation window", async () => {
    const closing = { ...record, reduce_only: true };
    const { getByRole } = render(<Renew record={closing} />);
    fireEvent.click(getByRole("button"));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ reduce_only: true });
  });
});
