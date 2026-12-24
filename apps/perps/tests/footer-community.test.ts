import assert from "node:assert/strict";
import test from "node:test";

test("footer renders community text and icons only for non-empty addresses", async () => {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "https://perps-api.paxeer.app";
  const React = await import("react");
  (globalThis as any).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const footerModule =
    await import("../packages/ui-scaffold/src/components/footer/footer.ui.tsx");
  const Footer =
    (footerModule as any).Footer ?? (footerModule as any).default?.Footer;
  const trailing = React.createElement("span", null, "trailing");
  const render = (props: Record<string, unknown>) =>
    renderToStaticMarkup(
      React.createElement(Footer, {
        wsStatus: "connected",
        poweredBy: false,
        trailing,
        ...props,
      }),
    );

  const empty = render({ telegramUrl: "", discordUrl: "", twitterUrl: "" });
  assert.doesNotMatch(empty, /Join our community/);
  assert.match(empty, /trailing/);

  const configured = render({ telegramUrl: "https://t.me/example" });
  assert.match(configured, /Join our community/);
  assert.equal((configured.match(/oui-cursor-pointer/g) ?? []).length, 1);
  assert.match(configured, /trailing/);
});
