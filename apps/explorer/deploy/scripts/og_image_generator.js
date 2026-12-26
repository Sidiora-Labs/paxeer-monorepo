import { existsSync } from 'node:fs';

// The default image ships in public/static. Configured overrides use the asset downloader.
if (!process.env.NEXT_PUBLIC_OG_IMAGE_URL && !existsSync('public/static/og_image.png')) {
  // eslint-disable-next-line no-console
  console.warn('Default share image is missing.');
}
