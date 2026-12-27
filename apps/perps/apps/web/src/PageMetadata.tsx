import React from "react";
import Head from "next/head";

export const APPLICATION_NAME = "xTrades";

export const PublicOrigin = React.createContext("");
const previewTitle = "xTrades — Perpetual futures";
const previewAlt = previewTitle + ". A cobalt glass symbol on black.";

export function PageMetadata({ documentTitle }: { documentTitle?: string }) {
  const image = React.useContext(PublicOrigin) + "/social/xTrades-OG-dark.png";
  const title = documentTitle
    ? `${documentTitle} | ${APPLICATION_NAME}`
    : APPLICATION_NAME;
  const description = documentTitle
    ? `Read the ${documentTitle} for ${APPLICATION_NAME}.`
    : `${APPLICATION_NAME} provides a perpetual futures trading workspace on the Paxeer Network.`;

  return (
    <Head>
      <title>{title}</title>
      <meta name="application-name" content={APPLICATION_NAME} />
      <meta name="description" content={description} />
      <meta property="og:title" content={previewTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:site_name" content={APPLICATION_NAME} />
      <meta property="og:type" content="website" />
      <meta property="og:image" content={image} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content={previewAlt} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:image" content={image} />
      <meta name="twitter:image:alt" content={previewAlt} />
      <meta name="twitter:title" content={previewTitle} />
      <meta name="twitter:description" content={description} />
      <link rel="icon" type="image/x-icon" href="/icons/favicon.ico" sizes="16x16 32x32 48x48" />
      <link rel="icon" type="image/svg+xml" href="/icons/favicon.svg" sizes="any" />
      <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />
      <link rel="manifest" href="/manifest.json" />
    </Head>
  );
}
