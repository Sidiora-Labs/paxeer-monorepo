import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withSentryConfig } from '@sentry/nextjs';
import { retiredWorkerRewrites } from './scripts/retired-workers.mjs';
import { finalizeOfflinePrecache } from './scripts/offline-precache.mjs';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const walletSdk = path.resolve(appDir, '../../sdk/wallet/src/index.ts');
const layerxSdk = path.resolve(appDir, '../../services/agent/sdk/typescript/src/index.ts');
const layerxSdkBrowser = path.resolve(appDir, '../../services/agent/sdk/typescript/src/browser.ts');
const walletSdkDir = path.resolve(appDir, '../../sdk/wallet');
const walletVaultSrc = path.resolve(appDir, '../../sdk/wallet-vault/src');
const walletCoreSrc = path.resolve(appDir, '../../sdk/wallet-core/src');
const layerxSdkDir = path.resolve(appDir, '../../services/agent/sdk/typescript');
// The preview of the new Paxport, served by its own service beside the wallet: /next/ on the wallet's own
// address is proxied there, outside the wallet's /wallet/ scope, so the preview updates without a wallet deploy.
const paxportNextOrigin = 'https://paxport-next-beta.up.railway.app';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  typescript: { tsconfigPath: 'tsconfig.build.json' },
  basePath: '/wallet',
  trailingSlash: true,
  outputFileTracingRoot: path.resolve(appDir, '../..'),
  reactStrictMode: true,
  compiler: {
    runAfterProductionCompile: finalizeOfflinePrecache,
  },
  experimental: {
    externalDir: true,
    extensionAlias: {
      '.js': ['.js', '.ts', '.tsx'],
    },
  },
  images: {
    loader: 'custom',
    loaderFile: './src/lib/safe-image-loader.ts',
  },
  async rewrites() {
    return {
      beforeFiles: [
        ...retiredWorkerRewrites,
        { source: '/next', destination: `${paxportNextOrigin}/next/`, basePath: false },
        { source: '/next/:path*', destination: `${paxportNextOrigin}/next/:path*`, basePath: false },
        {
          source: '/api/pns/api/v1/addresses\\:lookup/',
          destination: '/api/pns/api/v1/addresses-lookup/',
        },
        {
          source: '/api/pns/api/v1/domains\\:lookup/',
          destination: '/api/pns/api/v1/domains-lookup/',
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  // PWA headers
  async headers() {
    return [
      ...retiredWorkerRewrites.map(({ source }) => ({
        source,
        basePath: false,
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      })),
      {
        source: '/(.*)',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          {
            key: 'Permissions-Policy',
            value:
              'camera=(self), clipboard-read=(self), clipboard-write=(self), geolocation=(), microphone=(), payment=(), usb=()',
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        source: '/retire-worker.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/wallet/' },
        ],
      },
      {
        source: '/manifest.json',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json' }],
      },
    ];
  },
  webpack: (config) => {
    // Polyfill for wallet-core crypto deps
    config.resolve.alias = {
      ...config.resolve.alias,
      '@sidioralabs/paxeer-wallet$': walletSdk,
      '@sidioralabs/paxeer-wallet-vault': walletVaultSrc,
      '@sidioralabs/paxeer-wallet-core': walletCoreSrc,
      '@sidioralabs/layerx-sdk/browser$': layerxSdkBrowser,
      '@sidioralabs/layerx-sdk$': layerxSdk,
    };
    config.module.rules.push({
      test: /\.(m?js|tsx?)$/,
      include: [walletSdkDir, walletVaultSrc, walletCoreSrc, layerxSdkDir],
      exclude: /node_modules/,
      resolve: {
        modules: [
          path.resolve(appDir, 'node_modules'),
          ...(config.resolve.modules ?? ['node_modules']),
        ],
      },
    });
    config.resolve.fallback = {
      ...config.resolve.fallback,
      crypto: false,
      stream: false,
      buffer: false,
    };
    return config;
  },
};

export default withSentryConfig(nextConfig, {
  org: 'syncron-labs-ltd',
  project: 'paxport-wallet',
  // Upload source maps in CI only — avoids slowing local builds
  silent: true,
  widenClientFileUpload: true,
  hideSourceMaps: true,
  disableLogger: true,
  automaticVercelMonitors: false,
});
