import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';

const jsQR = createRequire(import.meta.url)('jsqr') as typeof import('jsqr').default;

export function readQr(image: Buffer): string | undefined {
  try {
    const decoded = jpeg.decode(image, { useTArray: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 64 });
    return jsQR(new Uint8ClampedArray(decoded.data), decoded.width, decoded.height)?.data;
  } catch { return undefined; }
}
