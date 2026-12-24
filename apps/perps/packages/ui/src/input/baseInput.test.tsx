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
  it.each([
    ["email", "a1"],
    ["number", "1"],
  ])(
    "accepts typed values for %s inputs without touching selection",
    (type, typedValue) => {
      const onValueChange = vi.fn();
      function ControlledInput() {
        const [value, setValue] = React.useState("");

        return (
          <BaseInput
            aria-label={type}
            type={type}
            value={value}
            onValueChange={(nextValue) => {
              onValueChange(nextValue);
              setValue(nextValue);
            }}
          />
        );
      }

      render(<ControlledInput />);
      const input = screen.getByLabelText(type) as HTMLInputElement;
      makeUnsupportedSelection(input);
      input.focus();

      expect(() =>
        fireEvent.change(input, { target: { value: typedValue } }),
      ).not.toThrow();
      expect(onValueChange).toHaveBeenCalledWith(typedValue);
    },
  );

  it("keeps the cursor in the middle of formatted text", () => {
    const setSelectionRange = vi.spyOn(
      HTMLInputElement.prototype,
      "setSelectionRange",
    );
    const onValueChange = vi.fn();
    function ControlledInput() {
      const [value, setValue] = React.useState("1234");

      return (
        <BaseInput
          aria-label="formatted"
          value={value}
          formatters={[
            {
              onRenderBefore: (nextValue) => String(nextValue),
              onSendBefore: (nextValue) => nextValue,
            },
          ]}
          onValueChange={(nextValue) => {
            onValueChange(nextValue);
            setValue(nextValue);
          }}
        />
      );
    }

    try {
      render(<ControlledInput />);
      const input = screen.getByLabelText("formatted") as HTMLInputElement;
      input.focus();
      fireEvent.change(input, {
        target: { value: "124", selectionStart: 2 },
      });

      expect(onValueChange).toHaveBeenCalledWith("124");
      expect(setSelectionRange).toHaveBeenCalledWith(2, 2);
    } finally {
      setSelectionRange.mockRestore();
    }
  });
});
