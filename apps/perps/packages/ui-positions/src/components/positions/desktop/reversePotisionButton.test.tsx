// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isMobile: true,
  show: vi.fn(),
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
  state.show.mockClear();
});

afterEach(() => {
  cleanup();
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
});
