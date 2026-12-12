import { launchpadGeometry } from '@/app/presentation-tokens';

/**
 * The platform's name and logos. Every title, label, manifest entry and logo reads them from here, so a
 * rename is one edit. The product is written all lower case, as its wordmark writes it, also at the start
 * of a sentence. The company's name is used only where the company itself is meant: the copyright line,
 * the operator, a company contact.
 */
export const PRODUCT_NAME = 'incipio' as const;
export const COMPANY_NAME = 'Sidiora' as const;

/** The browser tab's title of a page: `<page> | incipio`. The home page's title is the name alone. */
export const TITLE_TEMPLATE = `%s | ${PRODUCT_NAME}` as const;
export const PRODUCT_DESCRIPTION = 'Launch and trade coins on Paxeer';

export type BrandImage = { readonly src: string; readonly src2x: string; readonly width: number; readonly height: number };

/**
 * Logos at their display sizes (1x and 2x), made from the originals by resizing only. The mark is the
 * square logo; the wordmark has a file per surface: light letters on dark surfaces and the reverse.
 */
export const BRAND_LOGOS = {
  mark: { src: '/brand/incipio-mark-28.png', src2x: '/brand/incipio-mark-56.png', width: launchpadGeometry.images.brand, height: launchpadGeometry.images.brand },
  wordmark: {
    dark: { src: '/brand/incipio-wordmark-on-dark-70x28.png', src2x: '/brand/incipio-wordmark-on-dark-140x56.png', width: 70, height: 28 },
    light: { src: '/brand/incipio-wordmark-on-light-70x28.png', src2x: '/brand/incipio-wordmark-on-light-140x56.png', width: 70, height: 28 },
  },
} as const satisfies { mark: BrandImage; wordmark: Record<'dark' | 'light', BrandImage> };

/** Browser, home screen and share images. `/favicon.ico` is the app router's own `src/app/favicon.ico`. */
export const BRAND_ICONS = {
  favicon: '/favicon.ico',
  favicon32: '/brand/incipio-icon-32.png',
  appleTouch: '/brand/incipio-apple-touch-icon-180.png',
  app192: '/brand/incipio-icon-192.png',
  app512: '/brand/incipio-icon-512.png',
  maskable512: '/brand/incipio-icon-maskable-512.png',
  share: '/brand/incipio-share-1200x630.png',
} as const;

/** The delivered originals every file above is made from; not shown on screens at this size. */
export const BRAND_ORIGINALS = {
  mark: '/brand/incipio-mark.png',
  wordmarkOnDark: '/brand/incipio-wordmark-on-dark.png',
  wordmarkOnLight: '/brand/incipio-wordmark-on-light.png',
} as const;

/** `srcSet` of a display-size logo. */
export function brandSrcSet(image: BrandImage): string {
  return `${image.src} 1x, ${image.src2x} 2x`;
}
