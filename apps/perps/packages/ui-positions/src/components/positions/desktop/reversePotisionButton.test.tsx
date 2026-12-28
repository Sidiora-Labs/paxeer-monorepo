// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { applyRegion } from "@paxeer-network/paxeer-backend/region";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isMobile: true,
  paused: false,
  show: vi.fn(),
}));

vi.mock("@paxeer-network/paxeer-backend/marketPause", () => ({
  useMarketPause: () => (state.paused ? { since: 1 } : undefined),
}));

vi.mock("@paxeer-network/i18n", () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key === "positions.reverse.title" ? "Reverse Position" : key,
  }),
}));

vi.mock("@paxeer-network/ui", async () => {
  const React = await import("react");
  return {
    ArrowLeftRightIcon: (props: { size: number }) => (
      <svg data-size={props.size} />
    ),
    Button: (props: React.ComponentProps<"button">) => <button {...props} />,
    Tooltip: ({
      content,
      children,
    }: React.PropsWithChildren<{ content: string }>) => (
      <div data-tooltip={content}>{children}</div>
    ),
    modal: { show: state.show },
    useScreen: () => ({ isMobile: state.isMobile, isDesktop: !state.isMobile }),
  };
});

vi.mock("../../reversePosition", () => ({
  ReversePositionDialogId: "ReversePositionDialogId",
}));

const { ReversePositionButton } = await import("./reversePotisionButton");

beforeEach(() => {
  state.isMobile = true;
  state.paused = false;
  state.show.mockClear();
});

afterEach(() => {
  cleanup();
  applyRegion("open");
});

describe("ReversePositionButton", () => {
  it("is a named, thumb-sized mobile button that opens the position dialog", () => {
    const position = { position_id: "position-7" };
    render(<ReversePositionButton position={position} />);

    const button = screen.getByRole("button", { name: "Reverse Position" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.className).toContain("oui-size-11");

    fireEvent.click(button);

    expect(state.show).toHaveBeenCalledWith("ReversePositionDialogId", {
      position,
    });
  });

  it("keeps the compact desktop control", () => {
    state.isMobile = false;
    render(<ReversePositionButton position={{ position_id: "position-7" }} />);

    const button = screen.getByRole("button", { name: "Reverse Position" });
    expect(button.className).toContain("oui-size-4");
    expect(button.className).not.toContain("oui-size-11");
  });

  it.each([
    ["restricted", "Not available in your region"],
    ["unknown", "Location unavailable"],
  ] as const)("explains %s without replacing the icon", (place, reason) => {
    applyRegion(place);
    const name = `Reverse Position: ${reason}`;
    for (const isMobile of [false, true]) {
      state.isMobile = isMobile;
      const { unmount } = render(
        <ReversePositionButton position={{ symbol: "BTC" }} />,
      );
      const button = screen.getByRole("button", { name });
      expect(button.hasAttribute("disabled")).toBe(true);
      expect(
        button.closest("[data-tooltip]")?.getAttribute("data-tooltip"),
      ).toBe(name);
      expect(button.className).toContain(
        isMobile ? "oui-size-11" : "oui-size-4",
      );
      expect(button.querySelector("svg")?.getAttribute("data-size")).toBe("16");
      expect(button.textContent).toBe("");
      fireEvent.click(button);
      expect(state.show).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("keeps a paused market disabled without a region warning", () => {
    state.paused = true;
    render(<ReversePositionButton position={{ symbol: "BTC" }} />);
    const button = screen.getByRole("button", { name: "Reverse Position" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.closest("[data-tooltip]")).toBeNull();
    fireEvent.click(button);
    expect(state.show).not.toHaveBeenCalled();
  });
});
