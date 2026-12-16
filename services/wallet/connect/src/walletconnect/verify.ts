import type { OriginStatus } from './index.js';

export interface VerificationContext {
  verified: {
    origin: string;
    validation: 'UNKNOWN' | 'VALID' | 'INVALID';
    verifyUrl: string;
    isScam?: boolean;
  };
}

function webOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.origin;
  } catch { /* Invalid metadata cannot establish an origin. */ }
  return undefined;
}

export function verificationOrigin(metadataUrl: string, context?: VerificationContext): { origin: string; origin_status: OriginStatus } {
  const origin = webOrigin(metadataUrl) ?? '';
  const verified = context?.verified;
  const attested = verified && verified.validation === 'VALID' && verified.isScam !== true
    && origin !== '' && webOrigin(verified.origin) === origin;
  return { origin, origin_status: attested ? 'attested' : 'unverified' };
}
