'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';

import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { CircleAlert, ImagePlus, LoaderCircle, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/primitives';
import { MEDIA_TYPES, MediaValidationError, formatMiB, stageMedia, type StagedMedia, type StagedMediaDescriptor } from './media-validation';

export interface MediaDropzoneProps {
  id: string;
  staged: StagedMedia | null;
  onStaged: (staged: StagedMedia) => void;
  onClear: () => void;
  /** Descriptor restored from a saved draft when the file itself is no longer in memory. */
  remembered?: StagedMediaDescriptor | null;
  disabled?: boolean;
  headline?: string;
  footer?: ReactNode;
  className?: string;
}

export function MediaDropzone({ id, staged, onStaged, onClear, remembered = null, disabled = false, headline = 'Select image to upload', footer, className }: MediaDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  async function accept(files: FileList | null) {
    const file = files?.[0];
    if (!file || disabled) return;
    setBusy(true);
    setError(null);
    try {
      onStaged(await stageMedia(file));
    } catch (cause) {
      if (cause instanceof MediaValidationError) {
        setError(cause.message);
        return;
      }
      console.error('[create] media', cause);
      setError("This file can't be used. Try another one.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    void accept(event.dataTransfer?.files ?? null);
  }

  const selectLabel = busy ? 'Loading...' : staged ? 'Replace image' : headline;

  return (
    <div data-create-media className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div
        onDragOver={event => { if (disabled) return; event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={cn('flex min-w-0 items-center gap-3 rounded-sm transition-colors duration-fast', dragOver && 'bg-surface-hover')}
      >
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={MEDIA_TYPES.join(',')}
          hidden
          disabled={disabled || busy}
          aria-describedby={error ? errorId : hintId}
          aria-invalid={error ? true : undefined}
          onChange={event => void accept(event.target.files)}
        />
        <button
          type="button"
          data-create-media-tile
          disabled={disabled || busy}
          aria-label={selectLabel}
          aria-describedby={error ? errorId : hintId}
          onClick={() => inputRef.current?.click()}
          className={cn(
            'flex size-18 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-2 transition-colors duration-fast',
            error && 'text-danger',
            disabled ? 'cursor-not-allowed' : 'hover:bg-surface-hover',
          )}
        >
          {staged
            ? <img src={staged.previewUrl} alt={`Selected image ${staged.descriptor.name}`} width={launchpadGeometry.images.preview} height={launchpadGeometry.images.preview} decoding="async" className="size-full object-cover" />
            : busy
              ? <LoaderCircle aria-hidden="true" className="size-icon-lg animate-spin text-text-faint" />
              : <ImagePlus aria-hidden="true" className={cn('size-icon-lg', dragOver ? 'text-accent' : 'text-text-muted')} />}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {staged ? (
              <>
                <Button variant="secondary" size="md" disabled={disabled || busy} onClick={() => inputRef.current?.click()}>Replace</Button>
                <Button variant="ghost" size="md" disabled={disabled || busy} onClick={() => { setError(null); onClear(); }}>Remove</Button>
                <p dir="auto" className="min-w-0 text-xs text-text-faint [overflow-wrap:anywhere]" title={staged.descriptor.name}>
                  <span className="font-semibold text-text">{staged.descriptor.name}</span>
                  {' · '}{staged.descriptor.type.replace('image/', '').toUpperCase()}, {formatMiB(staged.descriptor.size)}
                  {staged.descriptor.width && staged.descriptor.height ? `, ${staged.descriptor.width} x ${staged.descriptor.height} px` : ''}
                </p>
              </>
            ) : (
              <>
                <Button variant="secondary" size="md" disabled={disabled || busy} onClick={() => inputRef.current?.click()}>Select file</Button>
                <span id={hintId} className={cn('text-sm [overflow-wrap:anywhere]', dragOver ? 'text-accent' : 'text-text-muted')}>
                  {busy
                    ? 'Loading...'
                    : remembered
                      ? `Pick ${remembered.name} (${formatMiB(remembered.size)}) again. Images aren't kept between visits.`
                      : 'or drag and drop it here'}
                </span>
              </>
            )}
          </div>
        </div>
      </div>
      {footer}
      {staged && staged.warnings.length > 0 ? (
        <ul role="status" className="flex flex-col gap-1 text-xs text-warning">
          {staged.warnings.map(warning => (
            <li key={warning} className="inline-flex items-start gap-1">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-icon-md shrink-0" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="inline-flex items-start gap-1 text-sm text-danger">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-icon-md shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
