// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  screen: { isMobile: true, isDesktop: false },
  stored: {} as Record<string, boolean>,
}));

vi.mock("@paxeer-network/hooks", () => ({
  useLocalStorage: (key: string, fallback: boolean) => [
    Object.prototype.hasOwnProperty.call(state.stored, key)
      ? state.stored[key]
      : fallback,
    vi.fn(),
  ],
  getStoredSlippage: vi.fn(),
  applyOpeningSlippage: vi.fn(),
  useMarkPrice: vi.fn(),
  usePositionStream: vi.fn(),
  useSubAccountMutation: vi.fn(),
  useSymbolsInfo: vi.fn(),
}));

vi.mock("@paxeer-network/ui", () => ({
  useScreen: () => state.screen,
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@paxeer-network/react-app", () => ({
  useDataTap: (value: unknown) => value ?? [],
}));

vi.mock("@paxeer-network/types", () => ({
  API: {},
  MarginMode: {},
  OrderSide: {},
  OrderType: {},
}));

vi.mock("@paxeer-network/utils", () => ({
  Decimal: class Decimal {},
}));

vi.mock("@paxeer-network/paxeer-backend/core/errors/classify", () => ({
  classifyError: vi.fn(),
  errorMessageForDisplay: vi.fn(),
  precompileErrorName: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/core/net/realtime", () => ({
  isPageActive: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/nativeTrading", () => ({
  nativeOrderFunding: vi.fn(),
  planNativeOrder: vi.fn(),
  prepareNativeQuote: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/runtime", () => ({
  getNativeSnapshot: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/nativeMetadata", () => ({
  nativeLotSize: vi.fn(),
}));
vi.mock("@paxeer-network/paxeer-backend/hooks/perps/usePortfolioStats", () => ({
  readFreeCollateralAt: vi.fn(),
  readPositionsAt: vi.fn(),
}));

const { useReversePositionEnabled } = await import("./reversePosition.script");

const mobileKey = "paxeerNetwork_reverse_position_enabled_mobile";

beforeEach(() => {
  state.screen = { isMobile: true, isDesktop: false };
  state.stored = {};
});

describe("useReversePositionEnabled", () => {
  it("defaults to enabled on mobile and desktop", () => {
    const mobile = renderHook(() => useReversePositionEnabled());
    expect(mobile.result.current.isEnabled).toBe(true);
    mobile.unmount();

    state.screen = { isMobile: false, isDesktop: true };
    const desktop = renderHook(() => useReversePositionEnabled());
    expect(desktop.result.current.isEnabled).toBe(true);
  });

  it("keeps a stored mobile false preference disabled", () => {
    state.stored[mobileKey] = false;

    const { result } = renderHook(() => useReversePositionEnabled());

    expect(result.current.isEnabled).toBe(false);
  });
});
