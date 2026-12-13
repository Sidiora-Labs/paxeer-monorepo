'use client';

import { useCallback, useId, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ClipboardPaste, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { ModalDialog } from '@/core/app-foundation/modal-dialog';

const ADDRESS = /(?<![0-9a-fA-F])0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/;

/** First 0x address found in free text (a bare address, an explorer URL or a coin page URL), lowercased. */
export function addressFromText(text: string): string | null {
  const match = ADDRESS.exec(text);
  return match ? match[0].toLowerCase() : null;
}

/** Coin page for a pool or token address. */
export function coinPath(address: string): string {
  const normalized = addressFromText(address);
  if (!normalized || normalized.length !== 42) throw new Error('Invalid address');
  return `/coin/${normalized}`;
}

/**
 * Paste control that sits inside the right end of the top bar's search field: a 28 px chip
 * with its word from lg, the clipboard icon alone on narrower widths. Reads the clipboard and
 * opens the coin; when the clipboard cannot be read it falls back to a small address dialog.
 */
export default function PasteAddress({ className, onSearch }: { className?: string; onSearch?: (text: string) => void } = {}) {
  const router = useRouter();
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [manual, setManual] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const inputId = useId();
  const close = useCallback(() => {
    setFallbackOpen(false);
    anchorRef.current?.querySelector('button')?.focus();
  }, []);

  const go = (address: string) => {
    router.push(coinPath(address));
    setFallbackOpen(false);
    setManual('');
    setError(null);
  };

  const paste = async () => {
    if (reading) return;
    setReading(true);
    try {
      const text = await navigator.clipboard.readText();
      const address = addressFromText(text);
      if (onSearch) onSearch(address ?? text.trim());
      else if (address) go(address);
      else toast('No coin address on your clipboard');
    } catch {
      if (onSearch) onSearch('');
      else setFallbackOpen(true);
    } finally {
      setReading(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const address = addressFromText(manual);
    if (!address) {
      setError('Enter a valid coin address (0x...)');
      return;
    }
    go(address);
  };

  return (
    <div ref={anchorRef} className={cn('relative flex shrink-0', className)}>
      {/* The button keeps the phone touch target; the chip face inside it carries the look. */}
      <button
        type="button"
        aria-label="Open a coin from a pasted address"
        title="Open a coin from a pasted address"
        aria-haspopup="dialog"
        aria-expanded={fallbackOpen}
        aria-busy={reading || undefined}
        disabled={reading}
        onClick={() => {
          void paste();
        }}
        className="group inline-flex shrink-0 items-center justify-center rounded-xs disabled:cursor-progress"
      >
        <span
          data-paste-face=""
          className="inline-flex h-7 items-center gap-1.5 rounded-xs bg-surface-3 px-2 text-xs font-medium text-text-muted transition-colors duration-fast group-hover:bg-surface-hover group-hover:text-text [&_svg]:size-icon-sm"
        >
          <span data-paste-word="" className="hidden lg:inline">
            Paste
          </span>
          {reading ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" />
          ) : (
            <ClipboardPaste aria-hidden="true" />
          )}
        </span>
      </button>
      <ModalDialog
        open={fallbackOpen}
        onClose={close}
        aria-label="Open a coin by address"
        className="sl-sheet sl-floating w-72 max-w-[calc(100dvw-var(--sl-space-6))] rounded-md p-3"
      >
        <form onSubmit={submit} className="flex w-full min-w-0 flex-col gap-2">
          <label htmlFor={inputId} className="text-xs font-medium text-text-muted">
            Paste the coin address here
          </label>
          <input
            id={inputId}
            value={manual}
            onChange={(event) => {
              setManual(event.target.value);
              setError(null);
            }}
            autoFocus
            data-autofocus
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            placeholder="0x…"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${inputId}-error` : undefined}
            className="sl-field min-h-control-height-md py-2 w-full rounded-sm bg-surface-2 px-3 font-mono text-sm text-text placeholder:text-text-faint"
          />
          {error ? (
            <p id={`${inputId}-error`} role="alert" className="text-xs text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Open coin
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
