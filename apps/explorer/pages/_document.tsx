import type { DocumentContext } from 'next/document';
import Document, { Html, Head, Main, NextScript } from 'next/document';
import React from 'react';

import { homeRequests, homeStart } from 'nextjs/homeRequests';
import logRequestFromBot from 'nextjs/utils/logRequestFromBot';
import * as serverTiming from 'nextjs/utils/serverTiming';

import config from 'configs/app';

const marketplaceFeature = config.features.marketplace;

class MyDocument extends Document<{ requests?: string }> {
  static async getInitialProps(ctx: DocumentContext) {
    const originalRenderPage = ctx.renderPage;
    ctx.renderPage = async() => {
      const start = Date.now();
      const result = await originalRenderPage();
      const end = Date.now();

      serverTiming.appendValue(ctx.res, 'renderPage', end - start);

      return result;
    };

    await logRequestFromBot(ctx.req, ctx.res, ctx.pathname);

    const initialProps = await Document.getInitialProps(ctx);

    const privateMode = ctx.req?.headers['x-app-profile'] === 'private' || ctx.query['app-profile'] === 'private';
    return { ...initialProps, requests: homeRequests(ctx.pathname, privateMode) };
  }

  render() {
    return (
      <Html lang="en" suppressHydrationWarning>
        <Head>
          { this.props.requests && (
            <script data-requests={ this.props.requests } dangerouslySetInnerHTML={{ __html: homeStart }}/>
          ) }
          { /* FONTS */ }
          <style>{ `
            @font-face {
              font-family: InterFallback;
              src: local("Arial"), local("Liberation Sans");
              size-adjust: 107.4%;
              ascent-override: 90.2%;
              descent-override: 22.48%;
              line-gap-override: 0%;
            }
          ` }</style>
          { config.UI.fonts.body?.url ? (
            <link href={ config.UI.fonts.body.url } rel="stylesheet"/>
          ) : (
            <link rel="preload" as="font" type="font/woff2" crossOrigin="anonymous" href="/explorer/static/fonts/Inter-latin.woff2"/>
          ) }

          { /* Deferred classic scripts execute in document order before the application bundles. */ }
          <script defer src="/explorer/assets/envs.js"/>
          { config.features.multichain.isEnabled && (
            <>
              { /* eslint-disable-next-line @next/next/no-sync-scripts */ }
              <script src="/explorer/assets/multichain/config.js"/>
            </>
          ) }
          { marketplaceFeature.isEnabled && marketplaceFeature.essentialDapps && (
            <>
              { /* eslint-disable-next-line @next/next/no-sync-scripts */ }
              <script src="/explorer/assets/essential-dapps/chains.js"/>
            </>
          ) }

          { /* FAVICON */ }
          <link rel="icon" type="image/png" sizes="16x16" href="/explorer/assets/favicon/favicon-16x16.png"/>
          <link rel="icon" type="image/png" sizes="32x32" href="/explorer/assets/favicon/favicon-32x32.png"/>
          <link rel="icon" type="image/png" sizes="48x48" href="/explorer/assets/favicon/favicon-48x48.png"/>
          <link rel="shortcut icon" href="/explorer/assets/favicon/favicon.ico"/>
          <link rel="apple-touch-icon" sizes="180x180" href="/explorer/assets/favicon/apple-touch-icon-180x180.png"/>
          <link rel="icon" type="image/png" sizes="192x192" href="/explorer/assets/favicon/android-chrome-192x192.png"/>
        </Head>
        <body>
          <Main/>
          <NextScript/>
        </body>
      </Html>
    );
  }
}

export default MyDocument;
