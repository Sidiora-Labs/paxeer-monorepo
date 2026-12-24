import React, { useEffect } from "react";
import type { AppProps } from "next/app";
import {
  startConsentErrorReporting,
  useCookieConsent,
} from "../legal/useCookieConsent";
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
export default function WebApp({ Component, pageProps }: AppProps) {
  useCookieConsent();
  useEffect(startConsentErrorReporting, []);
  return <div>{React.createElement(Component, pageProps)}</div>;
}
