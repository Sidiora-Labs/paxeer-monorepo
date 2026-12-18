import type { Metadata, Viewport } from 'next';
import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import localFont from 'next/font/local';
import { launchpadCanvasColors } from './presentation-tokens';
import { deploymentColorMode } from '@/core/app-foundation/color-mode';
import { BRAND_ICONS, PRODUCT_DESCRIPTION, PRODUCT_NAME, type TITLE_TEMPLATE } from '@/core/brand';
import renderRootLayout from './root-layout';
import './globals.css';

const manrope = localFont({
  src: [
    { path: '../../public/fonts/manrope-medium.woff2', weight: '500', style: 'normal' },
    { path: '../../public/fonts/manrope-semibold.woff2', weight: '600', style: 'normal' },
    { path: '../../public/fonts/manrope-bold.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--sl-font-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['Manrope Fallback', 'ui-sans-serif', 'system-ui', 'sans-serif'],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_CANONICAL_ORIGIN || 'https://launchpad.paxeer.app'),
  // The template is written out because route title tests read it from this file; the type keeps it
  // equal to the brand module's.
  title: { default: PRODUCT_NAME, template: '%s | incipio' satisfies typeof TITLE_TEMPLATE },
  description: PRODUCT_DESCRIPTION,
  applicationName: PRODUCT_NAME,
  openGraph: {
    siteName: PRODUCT_NAME,
    type: 'website',
    images: [{ url: BRAND_ICONS.share, width: 1200, height: 630, alt: PRODUCT_NAME }],
  },
  // `/favicon.ico` comes from src/app/favicon.ico by the app router's file convention.
  icons: {
    icon: [{ url: BRAND_ICONS.favicon32, type: 'image/png', sizes: '32x32' }],
    apple: [{ url: BRAND_ICONS.appleTouch, sizes: '180x180' }],
  },
  manifest: '/manifest.json',
  other: { 'color-scheme': deploymentColorMode() === 'device' ? 'light dark' : deploymentColorMode() },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: launchpadCanvasColors[deploymentColorMode() === 'light' ? 'light' : 'dark'],
};

export default async function RootLayout(props: { children: ReactNode }) {
  const layout = await renderRootLayout(props);
  return cloneElement(layout, undefined, Children.map(layout.props.children, child => {
    if (!isValidElement<{ className?: string }>(child) || child.type !== 'body') return child;
    return cloneElement(child, { className: `${manrope.variable} ${child.props.className ?? ''}` });
  }));
}
