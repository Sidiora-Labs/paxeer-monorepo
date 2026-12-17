'use client';

import { useState } from 'react';
import { avatarImage } from '@/ui/primitives/avatar';
import { cn } from '@/lib/utils';
import { metadataApiUrl } from '@/core/sdk-config';

interface TokenLogoProps {
  tokenAddress: string;
  symbol?: string;
  size?: number;
  className?: string;
}

export default function TokenLogo({ tokenAddress, symbol, size, className = '' }: TokenLogoProps) {
  const [logo, setLogo] = useState({ tokenAddress, failed: false });
  const sameToken = logo.tokenAddress === tokenAddress;

  if (!sameToken) {
    setLogo({ tokenAddress, failed: false });
  }

  const src =
    tokenAddress && (!sameToken || !logo.failed)
      ? metadataApiUrl(`/logo/${tokenAddress}.png`)
      : null;

  if (!src) {
    return (
      <img
        src="/shadcn.png"
        alt={symbol || ''}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className={cn('size-avatar-md rounded-coin object-cover', className)}
      />
    );
  }

  return (
    <img
      {...avatarImage(src, size ?? 32)}
      alt={symbol || ''}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={cn('size-avatar-md rounded-coin object-cover', className)}
      onError={() =>
        setLogo((current) =>
          current.tokenAddress === tokenAddress ? { tokenAddress, failed: true } : current
        )
      }
    />
  );
}
