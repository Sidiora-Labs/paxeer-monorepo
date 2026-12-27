import type CspDev from 'csp-dev';

import { getFeaturePayload } from 'configs/app/features/types';

import config from 'configs/app';

import { KEY_WORDS } from '../utils';

const MAIN_DOMAINS = [
  `*.${ config.app.host }`,
  config.app.host,
].filter(Boolean);

const externalFontsDomains = (() => {
  try {
    return [
      config.UI.fonts.heading?.url,
      config.UI.fonts.body?.url,
    ]
      .filter(Boolean)
      .map((urlString) => new URL(urlString))
      .map((url) => url.hostname);
  } catch (error) {}
})();

const apiDocsSpecDomains = (() => {
  try {
    const coreApiSpecUrl = getFeaturePayload(config.features.apiDocs)?.coreApiSpecUrl;
    if (!coreApiSpecUrl) {
      return [];
    }
    return [ new URL(coreApiSpecUrl).origin ];
  } catch (error) {
    return [];
  }
})();

export function app(isPrivateMode = false): CspDev.DirectiveDescriptor {
  return {
    'default-src': [
      // KEY_WORDS.NONE,
      // https://bugzilla.mozilla.org/show_bug.cgi?id=1242902
      // need 'self' here to avoid an error with prefetch nextjs chunks in firefox
      KEY_WORDS.SELF,
    ],

    'connect-src': [
      KEY_WORDS.SELF,
      ...MAIN_DOMAINS,

      // webpack hmr in safari doesn't recognize localhost as 'self' for some reason
      config.app.isDev ? 'ws://localhost:3000/_next/webpack-hmr' : '',

      // APIs
      ...Object.values(config.apis).filter(Boolean).map((api) => api.endpoint),
      ...Object.values(config.apis).filter(Boolean).map((api) => api.socketEndpoint),

      // chain RPC server
      ...config.chain.rpcUrls,
      'https://infragrid.v.network', // RPC providers

      // github (spec for api-docs page)
      'raw.githubusercontent.com',

      // custom location of the core API spec (api-docs page)
      ...apiDocsSpecDomains,

      // github api (used for Stylus contract verification)
      'api.github.com',
    ].filter(Boolean),

    'script-src': [
      KEY_WORDS.SELF,
      ...MAIN_DOMAINS,

      // next.js generates and rebuilds source maps in dev using eval()
      // https://github.com/vercel/next.js/issues/14221#issuecomment-657258278
      config.app.isDev ? KEY_WORDS.UNSAFE_EVAL : '',

      // Public home snapshot, before hydration.
      ...(isPrivateMode ? [] : [ '\'sha256-KUv/YEm3KMS7PuO4SXtbM5baU+SWii91jQzjCDjLIUs=\'' ]),

      // Theme initialization: system, light and dark.
      '\'sha256-PbrzcDgamFVCwFbb0hKpXUmeKK7b36Wr/22Kv+urCfU=\'',
      '\'sha256-hTEzbAz9HxiizGIN1daKKtkXOvmLJEtdhtLbiUCPrUI=\'',
      '\'sha256-Y3pcyxw0dAuHMErSqBgBdPsIwF0fXU2UTjwB0Xvue8k=\'',

      '\'sha256-64E7bdCYMOCExWXPn2+wrx0TdDDXCcRPqhYOu6BfFzY=\'',
      '\'sha256-szf+GBxePo0B1QhwOnNxLY7+/COIQC+CjHcdxNGMR5U=\'',
      '\'sha256-Lkf363vIhw+1uP6SgZwLqcElYR/b0xErUxU1HxuLScY=\'',

      // CapybaraRunner
      '\'sha256-5+YTmTcBwCYdJ8Jetbr6kyjGp0Ry/H7ptpoun6CrSwQ=\'',
    ],

    'style-src': [
      KEY_WORDS.SELF,
      ...MAIN_DOMAINS,

      // yes, it is unsafe as it stands, but
      // - we cannot use hashes because all styles are generated dynamically
      // - we cannot use nonces since we are not following along SSR path
      // - and still there is very small damage that can be cause by CSS-based XSS-attacks
      // so we hope we are fine here till the first major incident :)
      KEY_WORDS.UNSAFE_INLINE,
    ],

    'img-src': [
      KEY_WORDS.SELF,
      KEY_WORDS.DATA,
      ...MAIN_DOMAINS,

      // we agreed that using wildcard for images is mostly safe
      // why do we have to use it? the main reason is that for NFT and inventory pages we get resources urls from API only on the client
      // so they cannot be added to the policy on the server
      // there could be 3 possible workarounds
      //    a/ use server side rendering approach, that we don't want to do
      //    b/ wrap every image/video in iframe with a source to static page for which we enforce certain img-src rule;
      //        the downsides is page performance slowdown and code complexity (have to manage click on elements, color mode for
      //        embedded page, etc)
      //    c/ use wildcard for img-src directive; this can lead to some security vulnerabilities but we were unable to find evidence
      //        that loose img-src directive alone could cause serious flaws on the site as long as we keep script-src and connect-src strict
      //
      // feel free to propose alternative solution and fix this
      '*',
    ],

    'media-src': [
      KEY_WORDS.BLOB,
      '*', // see comment for img-src directive
    ],

    'font-src': [
      KEY_WORDS.DATA,
      KEY_WORDS.SELF,
      ...MAIN_DOMAINS,
      ...(externalFontsDomains || []),
    ],

    'object-src': [
      KEY_WORDS.NONE,
    ],

    'base-uri': [
      KEY_WORDS.NONE,
    ],

    // Restrict frame-src in private mode to prevent iframe tracking
    // In normal mode, frame-src is also set by marketplace.ts when marketplace is enabled
    ...(isPrivateMode ? {} as CspDev.DirectiveDescriptor : {
      'frame-src': [
        // could be a marketplace app or NFT media (html-page)
        '*',
      ],
    }),

    'frame-ancestors': [
      KEY_WORDS.SELF,

      // allow remix.ethereum.org to embed our contract page in iframe
      'remix.ethereum.org',
    ],
  };
}
