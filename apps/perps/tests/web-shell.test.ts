import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test, type TestContext } from "node:test";
import type { ComponentType, ReactNode } from "react";
import { Window } from "happy-dom";
import postcss from "postcss";
import { APPLICATION_NAME } from "../apps/web/src/PageMetadata";
import "./consent-privacy-native-venue-terms.test";

const webRequire = createRequire(
  new URL("../apps/web/package.json", import.meta.url),
);
const React: typeof import("react") = webRequire("react");
const { createElement: h, act } = React;
const { renderToStaticMarkup }: typeof import("react-dom/server") =
  webRequire("react-dom/server");
const {
  HeadManagerContext,
}: typeof import("next/dist/shared/lib/head-manager-context.shared-runtime") =
  webRequire("next/dist/shared/lib/head-manager-context.shared-runtime");

function installGlobals(t: TestContext, values: Record<string, unknown>) {
  const previous = new Map(
    Object.keys(values).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(values))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
}

function renderPage(t: TestContext, Page: ComponentType) {
  let head: ReactNode[] = [];
  const html = renderToStaticMarkup(
    h(
      HeadManagerContext.Provider,
      {
        value: {
          mountedInstances: new Set(),
          updateHead(elements: ReactNode[]) {
            head = elements;
          },
        },
      },
      h(Page),
    ),
  );
  const dom = new Window();
  t.after(() => dom.happyDOM.close());
  dom.document.head.innerHTML = renderToStaticMarkup(
    h(React.Fragment, null, head),
  );
  dom.document.body.innerHTML = html;
  return dom.document;
}

async function legalPagesCarryATitleAndTheIcon(t: TestContext) {
  installGlobals(t, { React });
  const routes = [
    [await import("../apps/web/src/pages/terms"), "Terms of Service"],
    [await import("../apps/web/src/pages/privacy"), "Privacy Policy"],
    [await import("../apps/web/src/pages/cookies"), "Cookie Policy"],
  ] as const;
  for (const [page, title] of routes) {
    const document = renderPage(t, page.default);
    assert.equal(document.title, `${title} | ${APPLICATION_NAME}`);
    assert.equal(document.querySelector("h1")?.textContent, title);
    assert.equal(
      document.querySelector('link[rel="icon"]')?.getAttribute("href"),
      "/icons/favicon.ico",
    );
    assert.equal(
      document.querySelector('link[rel="icon"]')?.getAttribute("type"),
      "image/x-icon",
    );
    assert.equal(
      document
        .querySelector('link[rel="apple-touch-icon"]')
        ?.getAttribute("href"),
      "/icons/apple-touch-icon.png",
    );
  }
}

async function viewsCarryADescriptionAndAPreviewTitle(t: TestContext) {
  installGlobals(t, { React });
  const routes = [
    [await import("../apps/web/src/pages/[[...route]]"), undefined],
    [await import("../apps/web/src/pages/terms"), "Terms of Service"],
    [await import("../apps/web/src/pages/privacy"), "Privacy Policy"],
    [await import("../apps/web/src/pages/cookies"), "Cookie Policy"],
  ] as const;
  assert.equal(APPLICATION_NAME, "xTrades");
  for (const [page, documentTitle] of routes) {
    const document = renderPage(t, page.default);
    const title = documentTitle
      ? `${documentTitle} | ${APPLICATION_NAME}`
      : APPLICATION_NAME;
    const description = documentTitle
      ? `Read the ${documentTitle} for ${APPLICATION_NAME}.`
      : `${APPLICATION_NAME} provides a perpetual futures trading workspace on the Paxeer Network.`;
    const content = (selector: string) =>
      document.querySelector(selector)?.getAttribute("content");
    assert.equal(document.title, title);
    assert.equal(content('meta[name="application-name"]'), APPLICATION_NAME);
    assert.equal(content('meta[name="description"]'), description);
    assert.equal(content('meta[property="og:site_name"]'), APPLICATION_NAME);
    assert.equal(content('meta[property="og:title"]'), "xTrades — Perpetual futures");
    assert.equal(content('meta[property="og:description"]'), description);
    assert.equal(content('meta[name="twitter:title"]'), "xTrades — Perpetual futures");
    assert.equal(content('meta[name="twitter:description"]'), description);
    assert.equal(content('meta[name="twitter:card"]'), "summary_large_image");
    assert.equal(document.querySelectorAll("title").length, 1);
    if (!documentTitle) {
      const preloads = document.querySelectorAll('link[rel="preload"]');
      assert.equal(preloads.length, 2);
      assert.equal(
        document.querySelector('link[rel="preload"][as="font"]')?.getAttribute("href"),
        "/fonts/Inter/InterVariable.woff2",
      );
      assert.equal(
        document.querySelector('link[rel="preload"][as="script"]')?.getAttribute("href"),
        "/static/charting_library/charting_library.standalone.js",
      );
      assert.equal(
        document.querySelector('link[rel="icon"]')?.getAttribute("href"),
        "/icons/favicon.ico",
      );
    }
  }
}

async function cookieNoticeLeavesTheBottomNavigationFree(t: TestContext) {
  const dom = new Window({ width: 390, height: 844 });
  installGlobals(t, {
    React,
    window: dom,
    self: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    localStorage: dom.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const style = dom.document.createElement("style");
  const stylesheet = await readFile(
    new URL("../apps/web/src/styles/globals.css", import.meta.url),
    "utf8",
  );
  style.textContent = stylesheet;
  dom.document.head.append(style);
  dom.document.documentElement.style.fontSize = "16px";

  const { CookieBanner } = await import("../apps/web/src/legal/CookieBanner");
  const { cookieConsentStore, COOKIE_CONSENT_STORAGE_KEY } =
    await import("../apps/web/src/legal/useCookieConsent");
  const { BottomNav } =
    await import("../packages/ui-scaffold/src/components/bottomNav/bottomNav.ui.mobile");
  const previousConsent = cookieConsentStore.getState();
  cookieConsentStore.setState({ value: null, loading: false });
  const { createRoot }: typeof import("react-dom/client") =
    webRequire("react-dom/client");
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container as unknown as HTMLElement);
  try {
    await act(async () => {
      root.render(h(CookieBanner));
    });
    const banner = container.querySelector('[role="dialog"]');
    assert.ok(banner);
    assert.equal(banner.getAttribute("aria-modal"), "false");
    const nav = dom.document.createElement("footer");
    nav.innerHTML = renderToStaticMarkup(
      h(BottomNav, {
        current: "/trade",
        mainMenus: [
          {
            name: "Trade",
            href: "/trade",
            activeIcon: null,
            inactiveIcon: null,
          },
        ],
      }),
    );
    const navStyle = nav.firstElementChild?.getAttribute("style") ?? "";
    const navHeight = /--oui-height:(\d+)px/.exec(navStyle);
    assert.ok(navHeight, `bottom navigation height missing: ${navStyle}`);
    const navPx = Number(navHeight[1]);
    assert.ok(navPx > 0);

    for (const width of [390, 1023]) {
      dom.happyDOM.setWindowSize({ width });
      style.textContent = stylesheet;
      const mobile = dom.getComputedStyle(banner);
      assert.equal(mobile.position, "sticky");
      assert.equal(
        mobile.bottom,
        "calc(64px + env(safe-area-inset-bottom, 0px) + 12px)",
      );
      assert.equal(mobile.marginBottom, mobile.bottom);
      const reserved = /^calc\((\d+)px \+/.exec(mobile.bottom);
      assert.ok(reserved);
      assert.ok(
        Number(reserved[1]) >= navPx,
        `cookie notice reserves ${reserved[1]}px above a ${navPx}px bottom navigation`,
      );
      assert.equal(mobile.transform, "none");
      assert.equal(mobile.overflowY, "auto");
      assert.equal(
        mobile.maxHeight,
        "calc(100dvh - 64px - env(safe-area-inset-bottom, 0px) - 24px)",
      );
    }
    for (const width of [1024, 1440]) {
      dom.happyDOM.setWindowSize({ width });
      style.textContent = stylesheet;
      const desktop = dom.getComputedStyle(banner);
      assert.equal(desktop.position, "fixed");
      const bottom = desktop.bottom;
      assert.match(bottom, /^([0-9.]+)(px|rem)$/);
      assert.equal(parseFloat(bottom) * (bottom.endsWith("rem") ? 16 : 1), 24);
      assert.equal(desktop.left, "50%");
      assert.equal(desktop.transform, "translateX(-50%)");
    }
    const close = banner.querySelector(
      'button[aria-label="Dismiss cookie banner"]',
    );
    assert.ok(close);
    assert.ok(
      close.querySelector("svg")?.classList.contains("oui-text-base-contrast"),
    );
    assert.equal(
      close.querySelector("path")?.getAttribute("fill-opacity"),
      "1",
    );
    assert.match(banner.textContent, /xTrades uses essential cookies/);
    assert.ok(banner.querySelector('a[href="/cookies"]'));
    assert.ok(banner.querySelector('a[href="/privacy"]'));
    await act(async () => close.click());
    assert.equal(container.querySelector('[role="dialog"]'), null);
    assert.equal(COOKIE_CONSENT_STORAGE_KEY, "hyperpax_cookie_consent");
    assert.equal(
      dom.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY),
      "declined",
    );
  } finally {
    await act(async () => root.unmount());
    cookieConsentStore.setState(previousConsent);
    await dom.happyDOM.close();
  }
}

async function focusRingStaysOnControlsAndLeavesFieldsAndOverlays() {
  const stylesheet = await readFile(
    new URL("../apps/web/src/styles/globals.css", import.meta.url),
    "utf8",
  );
  const rules: { selectors: string[]; outline: string; important: boolean }[] =
    [];
  postcss.parse(stylesheet).walkRules((rule) => {
    if (rule.parent?.type !== "root") return;
    rule.walkDecls("outline", (decl) => {
      rules.push({
        selectors: rule.selectors,
        outline: decl.value,
        important: decl.important,
      });
    });
  });
  const ring = rules.findIndex(
    (rule) =>
      rule.selectors.includes(":focus-visible") &&
      rule.outline === "2px solid currentColor" &&
      rule.important,
  );
  assert.ok(ring >= 0, "global keyboard focus ring missing");
  const cleared = rules
    .slice(ring + 1)
    .filter((rule) => rule.outline === "none" && rule.important)
    .flatMap((rule) => rule.selectors)
    .filter((selector) => selector.endsWith(":focus-visible"))
    .map((selector) => selector.slice(0, -":focus-visible".length));
  assert.ok(cleared.length > 0, "no rule after the ring clears it");

  const dom = new Window({ width: 1440, height: 900 });
  try {
    const body = dom.document.body;
    body.innerHTML = [
      '<button data-k="ring">Buy</button>',
      '<a data-k="ring" href="/trade">Trade</a>',
      '<button data-k="ring" role="tab">Book</button>',
      '<button data-k="ring" role="switch">Reduce only</button>',
      '<input data-k="clear" />',
      '<textarea data-k="clear"></textarea>',
      '<div data-k="clear" role="dialog"></div>',
      '<div data-k="clear" role="menu"></div>',
      '<div data-k="clear" role="listbox"></div>',
      '<div data-k="clear" role="option"></div>',
      '<div data-k="clear" role="tabpanel"></div>',
    ].join("");
    for (const element of body.querySelectorAll("[data-k]")) {
      const clearedHere = cleared.some((selector) => element.matches(selector));
      const label = element.outerHTML;
      if (element.getAttribute("data-k") === "ring")
        assert.equal(clearedHere, false, `${label} must keep the focus ring`);
      else assert.equal(clearedHere, true, `${label} must draw no focus ring`);
    }
  } finally {
    await dom.happyDOM.close();
  }
}

test(legalPagesCarryATitleAndTheIcon);
test(viewsCarryADescriptionAndAPreviewTitle);
test(cookieNoticeLeavesTheBottomNavigationFree);
test(focusRingStaysOnControlsAndLeavesFieldsAndOverlays);

test("the initial header keeps the workspace brand before the market row", async (t) => {
  installGlobals(t, { React });
  const { WorkspaceFrame } = await import("../apps/web/src/native/WorkspaceFrame");
  const dom = new Window();
  t.after(() => dom.happyDOM.close());
  const { body } = dom.document;
  for (const path of ["/trade", "/markets", "/portfolio"]) {
    body.innerHTML = renderToStaticMarkup(
      h(WorkspaceFrame, { path, failed: false }),
    );
    const header = body.querySelector(".oui-scaffold-topNavbar")!;
    assert.ok(
      header.querySelector('[data-brand="logo"][aria-label="xTrades"]'),
      path,
    );
    assert.ok(body.querySelector('.oui-scaffold-rail [data-brand="symbol"]'), path);
    assert.equal(body.querySelectorAll("[data-brand]").length, 2, path);
    const trading = path === "/trade";
    assert.ok(header.classList.contains(trading ? "xl:oui-h-16" : "xl:oui-h-12"));
    assert.equal(header.nextElementSibling?.matches(".frame-market"), trading);
  }
});
