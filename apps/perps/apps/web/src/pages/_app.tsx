import React, { useEffect } from "react";
import { RegionNotice } from "../legal/RegionNotice";
import App, { type AppContext, type AppProps } from "next/app";
import {
  startConsentErrorReporting,
  useCookieConsent,
} from "../legal/useCookieConsent";
import { PublicOrigin } from "../PageMetadata";
import "../styles/globals.css";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import "../../../../packages/layout-grid/src/styles.css";
import { readAuthenticatedFeedMarkets } from "@paxeer-network/paxeer-backend/nativeFeedMarkets";
import { preconnectMarketsStream } from "@paxeer-network/paxeer-backend/hooks/perps/useMarketsStream";

// Begin the single public quote read while the workspace chunk is still loading.
// NativeRuntime consumes the same deduplicated promise and publishes it to the
// market store used by the trade header.
if (typeof window !== "undefined") {
  preconnectMarketsStream();
  void readAuthenticatedFeedMarkets().catch(() => undefined);
}
export default function WebApp({ Component, pageProps, origin }: AppProps & { origin: string }) {
  useCookieConsent();
  useEffect(startConsentErrorReporting, []);
  return (
    <PublicOrigin.Provider value={origin}>
      <div>
        <RegionNotice page={pageProps}>
          {React.createElement(Component, pageProps)}
        </RegionNotice>
      </div>
    </PublicOrigin.Provider>
  );
}

// Use the deployment's runtime origin for server-rendered previews.
WebApp.getInitialProps = async (context: AppContext) => {
  const props = await App.getInitialProps(context);
  const origin = typeof window === "undefined"
    ? process.env.MARKET_PROXY_ORIGIN || ""
    : window.location.origin;
  return { ...props, origin };
};
