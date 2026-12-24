/** @vitest-environment jsdom */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BaseInput } from "./baseInput";

function makeUnsupportedSelection(input: HTMLInputElement) {
  Object.defineProperty(input, "selectionStart", {
    configurable: true,
    get: () => null,
  });
  input.setSelectionRange = () => {
    throw new DOMException("selection is unsupported", "InvalidStateError");
  };
}

describe("BaseInput selection handling", () => {
  it.each(["email", "number"])(
    "accepts typed values for %s inputs without touching selection",
    (type) => {
      const onValueChange = vi.fn();
      render(<BaseInput aria-label={type} type={type} onValueChange={onValueChange} />);
      const input = screen.getByLabelText(type) as HTMLInputElement;
      makeUnsupportedSelection(input);

      expect(() => fireEvent.change(input, { target: { value: "a1" } })).not.toThrow();
      expect(onValueChange).toHaveBeenCalledWith("a1");
    },
  );

  it("keeps the cursor in the middle of formatted text", () => {
    const setSelectionRange = vi.spyOn(HTMLInputElement.prototype, "setSelectionRange");
    const onValueChange = vi.fn();
    render(
      <BaseInput
        aria-label="formatted"
        value="1234"
        formatters={[{ onRenderBefore: (value) => String(value), onSendBefore: (value) => value }]}
        onValueChange={onValueChange}
      />,
    );
    const input = screen.getByLabelText("formatted") as HTMLInputElement;
    input.focus();
    fireEvent.change(input, {
      target: { value: "124", selectionStart: 2 },
    });

    expect(onValueChange).toHaveBeenCalledWith("124");
    expect(setSelectionRange).toHaveBeenCalled();
    setSelectionRange.mockRestore();
  });
});
