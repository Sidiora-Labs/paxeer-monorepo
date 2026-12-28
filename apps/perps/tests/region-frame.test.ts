import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, test as it } from "node:test";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Window } from "happy-dom";
import * as notice from "../apps/web/src/legal/RegionNotice";

Object.assign(globalThis, { React });

const { WorkspaceFrame } = require("../apps/web/src/native/WorkspaceFrame");

// Keep the shell real and isolate its wallet and notification dependencies.
const load = createRequire(
  require.resolve("../packages/ui-scaffold/src/components/scaffold/scaffold.ui"),
);
for (const [name, exports] of Object.entries({
  "@paxeer-network/react-app": {},
  "@paxeer-network/ui": {
    Box: "div",
    Flex: "div",
    Grid: "div",
    Text: "span",
    cn: (...values: unknown[]) => values.filter(Boolean).join(" "),
  },
  "../footer": {},
  "../icons": {},
  "../main/mainNav.widget": {},
  "../main/mainNav.ui.mobile": {},
  "../sidebar": {},
  "../bottomNav": {},
  "../notification/notification.widget": { NotificationWidget: () => null },
  "../restrictedInfo": { RestrictedInfoWidget: () => null },
})) {
  const id = load.resolve(name);
  load.cache[id] = { id, loaded: true, exports } as NodeJS.Module;
}
const { DesktopScaffold } = load("./scaffold.ui");
const { MobileScaffold } = load("./scaffold.mobile.ui");
const portfolio = createRequire(
  require.resolve("../packages/portfolio/src/layout/layout.ui.mobile"),
);
for (const [name, exports] of Object.entries({
  "@paxeer-network/ui-scaffold": {
    MainNavMobile: () => null,
    BottomNav: () => null,
  },
  "./layout.script": { PortfolioLeftSidebarPath: { Overview: "/portfolio" } },
  "./layout.ui": {},
})) {
  const id = portfolio.resolve(name);
  portfolio.cache[id] = { id, loaded: true, exports } as NodeJS.Module;
}
const { PortfolioLayoutMobile } = portfolio("./layout.ui.mobile");
const dom = new Window();
const { document } = dom;
after(() => dom.happyDOM.close());
const wrap = (
  place: "restricted" | "unknown" | "open",
  child?: React.ReactNode,
) => h(notice.RegionNotice, { page: { place } }, child);

it("renders the same single named strip after the top bar in the frame and both live layouts", () => {
  const slot = h(notice.RegionStrip);
  const props = {
    rail: { items: [] },
    footerHeight: 33,
    topBar: h("button"),
    footer: h("span"),
    bottomNav: h("span"),
    belowTopBar: slot,
  };
  const frames = [
    "/trade",
    "/trade/grid",
    "/markets",
    "/portfolio",
    "/portfolio/orders",
  ].map((path) => h(WorkspaceFrame, { path, failed: false }));
  for (const place of ["restricted", "unknown", "open"] as const) {
    let markup: string | undefined;
    for (const view of [
      ...frames,
      h(DesktopScaffold, props),
      h(MobileScaffold, props),
      h(PortfolioLayoutMobile, props),
    ]) {
      const root = document.body;
      root.innerHTML = renderToStaticMarkup(wrap(place, view));
      assert.equal(
        root.querySelectorAll(".region-notice").length,
        place === "open" ? 0 : 1,
      );
      if (place === "open") continue;
      const strip = root.querySelector(
        ".oui-scaffold-topNavbar + .region-notice",
      );
      assert.equal(strip?.getAttribute("role"), "region");
      assert.equal(
        strip?.getAttribute("aria-label"),
        place === "restricted"
          ? "Restricted jurisdiction"
          : "Location unavailable",
      );
      assert.equal(
        strip?.nextElementSibling?.matches(
          ".frame-market, .oui-scaffold-container",
        ),
        true,
      );
      markup ??= strip!.outerHTML;
      assert.deepEqual(strip!.outerHTML, markup);
    }
  }
});

it("renders one strip before legal and missing-page content without a workspace", () => {
  for (const route of ["terms", "privacy", "cookies", "404"]) {
    const Page = require("../apps/web/src/pages/" + route).default;
    document.body.innerHTML = renderToStaticMarkup(wrap("restricted", h(Page)));
    assert.equal(document.querySelectorAll(".region-notice").length, 1);
    assert.ok(document.body.firstElementChild?.matches(".region-notice"));
    assert.ok(document.querySelector("h1"));
  }
});

it("shares desktop and phone sizing and exposes one copy at 360, 390 and the breakpoint", () => {
  const css = readFileSync("apps/web/src/styles/globals.css", "utf8");
  const style = document.createElement("style");
  style.textContent = css.slice(css.indexOf(".region-notice {"));
  document.head.appendChild(style);
  for (const width of [360, 390, 1023, 1024, 1280, 1440, 1905]) {
    dom.happyDOM.setViewport({ width });
    const mobile = width < 1024;
    for (const place of ["restricted", "unknown"] as const) {
      document.body.innerHTML = renderToStaticMarkup(wrap(place));
      const rule = (selector: string) =>
        dom.getComputedStyle(document.querySelector(selector)!);
      const strip = rule(".region-notice");
      assert.equal(strip.height, mobile ? "48px" : "34px");
      assert.equal(strip.marginTop, mobile ? "8px" : "12px");
      assert.equal(strip.marginLeft, mobile ? "16px" : "12px");
      assert.equal(rule(".region-phone").display === "none", !mobile);
      assert.equal(rule(".region-desktop").display === "none", mobile);
      assert.equal(rule(".region-notice p button").minHeight, "24px");
    }
  }
});
