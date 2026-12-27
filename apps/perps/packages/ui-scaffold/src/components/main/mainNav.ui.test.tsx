/** @vitest-environment jsdom */
import "@oddbird/popover-polyfill";
import React from "react";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MainNav } from "./mainNav.ui";

vi.mock("@paxeer-network/ui", async (original) => ({
  ...(await original<typeof import("@paxeer-network/ui")>()),
  useScreen: () => ({ isDesktop: true }),
}));
vi.mock("../accountMenu/menu.widget", () => ({
  WalletConnectButtonExtension: () => null,
}));
vi.mock("../accountSummary", () => ({ AccountSummaryWidget: () => null }));
vi.mock("../chainMenu", () => ({ ChainMenuWidget: () => null }));
vi.mock("../languageSwitcher", () => ({ LanguageSwitcherWidget: () => null }));
vi.mock("../messageCenter/msgCenter.widget", () => ({
  MessageCenterWidget: () => null,
}));
vi.mock("../subAccount", () => ({ SubAccountWidget: () => null }));
vi.mock("./campaignButton", () => ({ CampaignButton: () => null }));
vi.mock("./linkDevice", () => ({ LinkDeviceWidget: () => null }));
vi.mock("./mainLogo", () => ({ MainLogo: () => null }));
vi.mock("./mainMenus/mainNavMenus.widget", () => ({
  MainNavMenusExtension: () => null,
}));
vi.mock("./mainNav.script", () => ({
  CampaignPositionEnum: { navTailing: "navTailing" },
}));

it.each([
  ["/trade", true, "oui-h-16"],
  ["/markets", false, "oui-h-12"],
] as const)(
  "keeps the desktop height on %s as the band fills",
  (_, reserveBand, height) => {
    const props = { reserveBand } as React.ComponentProps<typeof MainNav>;
    const { container, unmount } = render(<MainNav {...props} />);
    const header = container.querySelector("header")!;
    const heights = () =>
      Array.from(header.classList).filter((name) => name.includes("oui-h-"));
    expect(heights()).toEqual([height]);
    header.querySelector(".oui-main-nav-band")!.append("Market");
    expect(heights()).toEqual([height]);
    unmount();
  },
);
