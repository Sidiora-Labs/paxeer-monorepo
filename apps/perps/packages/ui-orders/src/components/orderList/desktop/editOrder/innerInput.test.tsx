/** @jest-environment jsdom */

import { fireEvent, render } from "@testing-library/react";
import { TooltipProvider } from "@paxeer-network/ui";
import { InnerInput } from "./innerInput";

test("passes typed text to the quantity editor", () => {
  const setValue = jest.fn();
  const handleKeyDown = jest.fn();
  const inputRef = { current: null as HTMLInputElement | null };
  const { getByRole } = render(
    <TooltipProvider>
      <InnerInput
        inputRef={inputRef}
        dp={2}
        value="10"
        setValue={setValue}
        setEditing={jest.fn()}
        handleKeyDown={handleKeyDown}
        onClick={jest.fn()}
        onClose={jest.fn()}
      />
    </TooltipProvider>,
  );

  fireEvent.change(getByRole("textbox"), { target: { value: "15" } });

  expect(setValue).toHaveBeenCalledWith("15");
  fireEvent.keyDown(getByRole("textbox"), { key: "Enter" });
  expect(handleKeyDown).toHaveBeenCalled();
});
