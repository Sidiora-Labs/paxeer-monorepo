import assert from "node:assert/strict";
import { after, test as it } from "node:test";
import React, { createElement as h } from "react";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html>", {
  pretendToBeVisual: true,
  url: "https://example.test/",
});
after(() => dom.window.close());
Object.assign(globalThis, {
  React,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
});
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "NodeFilter",
  "CustomEvent",
  "Event",
  "HTMLInputElement",
  "MutationObserver",
  "getComputedStyle",
]) {
  Object.defineProperty(globalThis, key, {
    value: dom.window[key as keyof typeof dom.window],
    configurable: true,
  });
}
const { cleanup, fireEvent, render, waitFor } =
  require("@testing-library/react") as typeof import("@testing-library/react");
const notice =
  require("../apps/web/src/legal/RegionNotice") as typeof import("../apps/web/src/legal/RegionNotice");
const wrap = (
  place: "restricted" | "unknown" | "open",
  child?: React.ReactNode,
) => h(notice.RegionNotice, { page: { place } }, child);

it("shows the exact restricted copy and opens the full original explanation, Escape restores focus", async (t) => {
  t.after(cleanup);
  const page = render(
    wrap("restricted", h("section", null, h(notice.RegionStrip))),
  );
  const region = page.getByRole("region");
  assert.equal(
    region.querySelector(".region-desktop")?.textContent,
    "You're accessing xTrades from a restricted jurisdiction. You can still close positions, cancel orders and withdraw.",
  );
  assert.equal(
    region.querySelector(".region-phone")?.textContent,
    "Restricted jurisdiction. You can still close positions and withdraw.",
  );
  assert.equal(region.querySelector("details, a"), null);
  const trigger = page.getByRole("button", { name: "Learn more" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await page.findByRole("dialog");
  assert.equal(
    dialog.querySelector("p")?.textContent,
    "You are accessing our products and services from a restricted jurisdiction. We do not allow access from certain jurisdictions including locations subject to sanctions restrictions and other jurisdictions where our services are ineligible for use. For more information, see our Terms of Use. If you think this is an error, try refreshing the page or opening a support ticket.",
  );
  assert.equal(dialog.querySelector("h3")?.textContent, "What still works");
  assert.equal(
    dialog.querySelector("h3 + p")?.textContent,
    "You can close and reduce positions, cancel orders, sell spot holdings, withdraw, and use funds already on the exchange to protect an open position; new positions, spot purchases and deposits from a wallet are not available.",
  );
  assert.deepEqual(
    Array.from(dialog.querySelectorAll("a"), (a) => [
      a.textContent,
      a.getAttribute("href"),
    ]),
    [
      ["Terms of Use", "/terms"],
      [
        "opening a support ticket",
        "mailto:legal@paxeer.network?subject=Wrong%20location",
      ],
      ["Terms of Use", "/terms"],
      ["legal@paxeer.network", "mailto:legal@paxeer.network"],
    ],
  );
  // A new trigger replaces the loading frame while the dialog is still open.
  page.rerender(wrap("restricted", h("main", null, h(notice.RegionStrip))));
  assert.ok(page.getByRole("dialog") === dialog);
  const liveTrigger = page.container.querySelector("button");
  assert.ok(liveTrigger && liveTrigger !== trigger);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => assert.ok(document.activeElement === liveTrigger));
  assert.equal(page.queryByRole("dialog"), null);
});

it("keeps unknown details on the info button and retries once until the open answer", async (t) => {
  t.after(cleanup);
  const pending = Promise.withResolvers<Response>();
  const fetch = t.mock.method(globalThis, "fetch", () => pending.promise);
  const page = render(wrap("unknown"));
  assert.equal(
    page.container.querySelector(".region-desktop")?.textContent,
    "We can't read your location. Opening and deposits are off for now; closing, cancelling and withdrawing work.",
  );
  assert.equal(
    page.container.querySelector(".region-phone")?.textContent,
    "Location unavailable. You can still close positions and withdraw.",
  );
  fireEvent.click(page.getByRole("button", { name: "Learn more" }));
  const dialog = await page.findByRole("dialog");
  assert.equal(
    dialog.querySelector("p")?.textContent,
    "Location unavailable. We could not read where you are connecting from, so opening new positions and depositing are off for the moment. Closing, reducing, cancelling and withdrawing work as usual.",
  );
  fireEvent.click(page.getByRole("button", { name: "Close" }));
  fireEvent.click(await page.findByRole("button", { name: "Try again" }));
  assert.equal(
    page.getByRole("button", { name: "Checking…" }).getAttribute("aria-busy"),
    "true",
  );
  assert.equal(fetch.mock.callCount(), 1);
  pending.resolve(Response.json({ place: "open" }));
  await waitFor(() => assert.ok(!page.queryByRole("region")));
});
