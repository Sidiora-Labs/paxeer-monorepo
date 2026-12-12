'use client';

import { BRAND_LOGOS, PRODUCT_NAME, brandSrcSet, type BrandImage } from '@/core/brand';
import { useColorMode } from '@/core/app-foundation/use-color-mode';
import { cn } from '@/lib/utils';

function BrandImg({ image, alt, className }: { image: BrandImage; alt: string; className?: string }) {
  return (
    <img
      src={image.src}
      srcSet={brandSrcSet(image)}
      alt={alt}
      width={image.width}
      height={image.height}
      decoding="async"
      fetchPriority={image === BRAND_LOGOS.mark ? 'high' : 'auto'}
      className={className}
    />
  );
}

/** The square logo: the mark alone, the same file on either scheme. */
export function BrandMark({ alt = PRODUCT_NAME, className }: { alt?: string; className?: string }) {
  return <BrandImg image={BRAND_LOGOS.mark} alt={alt} className={cn('size-7 shrink-0', className)} />;
}

/**
 * The wordmark where there is room for it: light letters on the dark scheme, dark letters on the light
 * one. Its box keeps the file's proportions; it is never stretched or cropped.
 */
export function BrandWordmark({ alt = PRODUCT_NAME, className }: { alt?: string; className?: string }) {
  const { scheme } = useColorMode();
  return <BrandImg image={BRAND_LOGOS.wordmark[scheme]} alt={alt} className={cn('h-7 w-auto shrink-0', className)} />;
}
