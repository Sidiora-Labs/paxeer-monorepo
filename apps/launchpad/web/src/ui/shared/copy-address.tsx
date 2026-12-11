'use client';

import { useState, type MouseEvent } from 'react';
import { Check, Copy } from 'lucide-react';
import { surfaceToken } from '@/core/app-foundation/surface-token';
import { cn } from '@/lib/utils';
import { shortAddress } from '@/utils/format';

interface CopyAddressProps {
  address: string;
  chars?: number;
  /** `icon` renders only the copy glyph; `text` (default) shows the shortened address with a copy glyph. */
  variant?: 'text' | 'icon';
  className?: string;
}

export default function CopyAddress({
  address,
  chars = 4,
  variant = 'text',
  className = '',
}: CopyAddressProps) {
  const [copied, setCopied] = useState(false);
  const short = shortAddress(address, chars, chars);

  const handleCopy = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), surfaceToken('--sl-duration-feedback'));
    } catch {
      setCopied(false);
    }
  };

  const Icon = copied ? Check : Copy;

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={address}
      aria-label={`Copy address ${short}`}
      // Keeps its text line on phones; the hit area gives it the 44 px touch target.
      data-keeps-size
      className={cn(
        'sl-hit-area inline-flex items-center gap-1 rounded-sm font-mono text-xs text-text-faint transition-colors hover:text-text',
        variant === 'icon' && 'size-4 justify-center hover:bg-surface-hover',
        copied && 'text-accent',
        className
      )}
    >
      {variant === 'text' ? <span aria-hidden="true">{short}</span> : null}
      <Icon aria-hidden="true" className="size-icon-sm" />
      <span className="sr-only" role="status">
        {copied ? 'Address copied' : ''}
      </span>
    </button>
  );
}
