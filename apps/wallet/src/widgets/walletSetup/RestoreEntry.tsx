'use client';

import { useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { validatePhrase } from '@/lib/wallet/v2/phrase';
import { PastePill } from '@/components/ui/controls';
import { Notice } from '@/components/ui/feedback';
import { FOCUS, FOCUS_WITHIN } from '@/components/ui/kit-styles';
import { Button, SegmentedControl } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { localizeSetupNotice, type SetupFailure } from './errors';
import {
  firstUnknownWord,
  phraseProblem,
  placePaste,
  splitPaste,
  suggestionsFor,
  wordState,
  type PhraseProblem,
} from './phraseCheck';
import type { FrameBase } from './PhraseSteps';
import { SetupFrame, STEP_BODY, STEP_TITLE } from './SetupFrame';
import { useSetupWords } from './wording';

function problemLine(problem: PhraseProblem, W: ReturnType<typeof useSetupWords>): string {
  if (problem.kind === 'missing') return W.wordMissing(problem.word);
  if (problem.kind === 'unknown') return W.wordUnknown(problem.word);
  return W.phraseChecksum;
}

/** Restore, step 1: 12 or 24 word fields with a per-word check, typing or paste. */
export function RestoreEntry({
  frame,
  count,
  words,
  onCount,
  onWords,
  onSubmit,
  failure: givenFailure,
  onUnlock,
  busy,
}: {
  frame: FrameBase;
  count: 12 | 24;
  words: readonly string[];
  onCount(count: 12 | 24): void;
  onWords(words: string[]): void;
  /** Called with a phrase that passed every check. */
  onSubmit(): void;
  failure: Extract<SetupFailure, { kind: 'message' }> | null;
  onUnlock(): void;
  busy: boolean;
}) {
  const W = useSetupWords();
  const failure = localizeSetupNotice(givenFailure, W);
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  const [committed, setCommitted] = useState<ReadonlySet<number>>(new Set());
  const [focused, setFocused] = useState<number | null>(null);
  const [problem, setProblem] = useState<PhraseProblem | null>(null);
  const [pasteFailed, setPasteFailed] = useState(false);

  const commit = (index: number) =>
    setCommitted((previous) => (previous.has(index) ? previous : new Set(previous).add(index)));

  const setWord = (index: number, value: string) => {
    const next = Array.from({ length: count }, (_, at) => words[at] ?? '');
    next[index] = value;
    onWords(next);
    setProblem(null);
    setCommitted((previous) => {
      if (!previous.has(index)) return previous;
      const copy = new Set(previous);
      copy.delete(index);
      return copy;
    });
  };

  const fill = (text: string) => {
    const placed = placePaste(splitPaste(text));
    if (placed.count !== count) onCount(placed.count);
    onWords(placed.words);
    setProblem(null);
    setCommitted(
      new Set(placed.words.map((word, index) => (word ? index : -1)).filter((index) => index >= 0))
    );
    const firstEmpty = placed.words.findIndex((word) => !word);
    window.requestAnimationFrame(() =>
      fields.current[firstEmpty >= 0 ? firstEmpty : placed.count - 1]?.focus()
    );
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error('empty');
      setPasteFailed(false);
      fill(text);
    } catch {
      setPasteFailed(true);
    }
  };

  const onFieldPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    if (splitPaste(text).length > 1) {
      event.preventDefault();
      fill(text);
    }
  };

  const advance = (index: number) => {
    commit(index);
    fields.current[index + 1]?.focus();
  };

  const onKey = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (event.key === 'Enter' && index === count - 1) submit();
      else advance(index);
    } else if (event.key === 'Backspace' && !words[index] && index > 0) {
      event.preventDefault();
      fields.current[index - 1]?.focus();
    }
  };

  const suggestions = focused === null ? [] : suggestionsFor(words[focused] ?? '', wordlist);
  const unknown = useMemo(() => {
    // Every cell drawn as wrong is named: a committed word, or one no list word starts with (red while typed).
    const visible = words.map((word, index) =>
      wordState(word, wordlist, committed.has(index)) === 'invalid' ? word : ''
    );
    return firstUnknownWord(visible, wordlist);
  }, [words, committed]);

  const filled = words.slice(0, count).every((word) => word.trim().length > 0);

  function submit() {
    const found = phraseProblem(words.slice(0, count), wordlist, validatePhrase);
    setCommitted(new Set(Array.from({ length: count }, (_, index) => index)));
    setProblem(found);
    if (found) {
      if (found.kind !== 'checksum') fields.current[found.word - 1]?.focus();
      return;
    }
    onSubmit();
  }

  const line = problem ? problemLine(problem, W) : unknown ? W.wordUnknown(unknown) : null;

  return (
    <SetupFrame
      {...frame}
      view="setup-restore"
      pinned={
        <Button
          disabled={!filled}
          loading={busy}
          busyLabel={W.saving}
          onClick={submit}
          size="block"
          data-setup-main=""
        >
          {filled ? W.restoreAction : W.restoreNeed}
        </Button>
      }
    >
      <h1 className={STEP_TITLE}>{W.restoreTitle}</h1>
      <p className={STEP_BODY}>{W.restoreBody}</p>
      <div className="mt-6">
        <SegmentedControl
          label={W.phraseLength}
          value={String(count) as '12' | '24'}
          options={[
            { value: '12', label: W.words12 },
            { value: '24', label: W.words24 },
          ]}
          onChange={(value) => {
            const next = value === '24' ? 24 : 12;
            onCount(next);
            onWords(Array.from({ length: next }, (_, at) => words[at] ?? ''));
            setProblem(null);
          }}
        />
      </div>
      {/* Its own row: under large text the two lengths keep the whole width. */}
      <div className="mt-3 flex justify-end">
        <PastePill onPaste={pasteFromClipboard}>{W.paste}</PastePill>
      </div>
      {pasteFailed && <p className="mt-2 text-footnote text-pax-secondary">{W.pasteFailed}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {Array.from({ length: count }, (_, index) => {
          const state = wordState(words[index] ?? '', wordlist, committed.has(index));
          const flagged =
            state === 'invalid' ||
            (problem !== null && problem.kind !== 'checksum' && problem.word === index + 1);
          return (
            <label
              key={index}
              // The cell draws the focus boundary of its field (the kit's own-focus rule).
              data-ui="word-field"
              data-word-state={flagged ? 'invalid' : state}
              className={cn(
                'relative flex h-hit min-w-0 items-center rounded-control bg-pax-control',
                // The standard's ring on every cell, filled or flagged, while its field has keyboard focus.
                FOCUS_WITHIN,
                flagged
                  ? 'shadow-[inset_0_0_0_1.5px_var(--color-status-danger)]'
                  : 'focus-within:shadow-[inset_0_0_0_1.5px_var(--color-text-primary)]'
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute left-3 text-footnote tabular-nums',
                  flagged ? 'text-pax-danger' : 'text-pax-tertiary'
                )}
              >
                {index + 1}
              </span>
              <input
                dir="ltr"
                ref={(element) => {
                  fields.current[index] = element;
                }}
                aria-label={W.wordLabel(index + 1)}
                aria-invalid={flagged}
                value={words[index] ?? ''}
                onChange={(event) => setWord(index, event.target.value.replace(/\s/gu, ''))}
                onKeyDown={(event) => onKey(index, event)}
                onPaste={onFieldPaste}
                onFocus={() => setFocused(index)}
                onBlur={() => {
                  commit(index);
                  setFocused((current) => (current === index ? null : current));
                }}
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint={index === count - 1 ? 'done' : 'next'}
                data-word-field=""
                className="h-full min-w-0 flex-1 rounded-control bg-transparent pl-9 pr-3 text-body text-pax-primary outline-none"
              />
            </label>
          );
        })}
      </div>
      {suggestions.length > 0 && focused !== null && (
        <div
          role="group"
          aria-label={W.suggestions(focused + 1)}
          className="mt-3 flex flex-wrap gap-2"
        >
          {suggestions.map((word) => (
            <button
              key={word}
              type="button"
              // Keeps the focus in the field the suggestion is for.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                setWord(focused, word);
                advance(focused);
              }}
              className={cn(
                'inline-flex h-control-sm items-center rounded-full bg-pax-control px-3 text-subhead font-semibold text-pax-primary active:bg-pax-pressed',
                FOCUS
              )}
            >
              {word}
            </button>
          ))}
        </div>
      )}
      {line && (
        <p role="alert" className="mt-3 text-footnote text-pax-danger" data-first-wrong="">
          {line}
        </p>
      )}
      {failure && (
        <Notice
          tone="error"
          title={failure.title}
          className="mt-4"
          action={failure.unlock ? { label: W.unlockIt, onClick: onUnlock } : undefined}
        >
          {failure.body}
        </Notice>
      )}
    </SetupFrame>
  );
}
