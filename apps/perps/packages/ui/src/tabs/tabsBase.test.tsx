/** @vitest-environment jsdom */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TabsBase, TabsContent } from "./tabsBase";

afterEach(cleanup);

function renderPanel(focusVisible: () => boolean) {
  const onFocus = vi.fn();
  const view = render(
    <TabsBase defaultValue="markets">
      <TabsContent value="markets" onFocus={onFocus}>
        <div>Market</div>
        <button type="button">Favorite</button>
      </TabsContent>
    </TabsBase>,
  );
  const panel = view.getByRole("tabpanel");
  const matches = panel.matches.bind(panel);
  panel.matches = (selector) =>
    selector === ":focus-visible" ? focusVisible() : matches(selector);
  const scrollIntoView = vi.fn();
  panel.scrollIntoView = scrollIntoView;
  return { view, panel, scrollIntoView, onFocus };
}

describe("TabsContent focus", () => {
  it("keeps the row in place when a mouse press focuses the panel", () => {
    const { view, panel, scrollIntoView, onFocus } = renderPanel(() => false);
    fireEvent.mouseDown(view.getByText("Market"));
    panel.focus();
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("scrolls the panel into view once on keyboard focus", () => {
    const { panel, scrollIntoView, onFocus } = renderPanel(() => true);
    panel.focus();
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      inline: "nearest",
    });
  });

  it("forwards child focus without scrolling the panel", () => {
    const { view, scrollIntoView, onFocus } = renderPanel(() => true);
    view.getByRole("button").focus();
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("forwards focus when the selector is unsupported", () => {
    const { panel, scrollIntoView, onFocus } = renderPanel(() => {
      throw new DOMException("Unsupported selector", "SyntaxError");
    });
    panel.focus();
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
