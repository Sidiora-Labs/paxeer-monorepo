'use client';

import { useEffect, useState } from 'react';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { Check, Copy, EyeOff } from 'lucide-react';
import { PhraseGrid, RevealCover } from '@/components/ui';
import { Checkbox } from '@/components/ui/controls';
import { Notice, Spinner } from '@/components/ui/feedback';
import { FOCUS } from '@/components/ui/kit-styles';
import { Button, SegmentedControl } from '@/components/ui/primitives';
import { useInterface } from '@/theme/interface';
import { cn } from '@/lib/cn';
import { choicesFor, isRightPick, pickPositions } from './phraseCheck';
import { SetupFrame, STEP_BODY, STEP_TITLE, type SetupFrameProps } from './SetupFrame';
import { useRevealTimer } from './useRevealTimer';
import { useSetupWords } from './wording';
import { localizeSetupNotice, type SetupNotice } from './errors';

export type FrameBase = Pick<
  SetupFrameProps,
  'host' | 'embedded' | 'onBack' | 'closes' | 'steps' | 'notice'
>;

/** How long the copy control shows its tick (the kit's copy confirmation). */
const COPIED_MS = 1200;

/** Desktop: 3 columns of the kit's phrase grid (phone: its 2). */
const PHRASE_COLUMNS = 'desktop:grid-cols-3';

/**
 * The shape of the phrase without a word in it (only the numbers): under the kit's cover and while the phrase
 * is drawn.
 */
function EmptyCells({ count }: { count: number }) {
  return (
    <div aria-hidden="true" className={cn('grid grid-cols-2 gap-2', PHRASE_COLUMNS)}>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className="flex h-hit min-w-0 items-center gap-2 rounded-control bg-pax-control px-3"
        >
          <span className="w-5 shrink-0 text-end text-footnote tabular-nums text-pax-tertiary">
            {index + 1}
          </span>
          <span className="h-2 w-12 rounded-full bg-pax-separator" />
        </div>
      ))}
    </div>
  );
}

/** Create, step 1: the new phrase behind a reveal cover; continues once seen and written down. */
export function PhraseShown({
  frame,
  words,
  count,
  onCount,
  onContinue,
  wroteDown,
  onWroteDown,
  failure: givenFailure,
  onUnlock,
}: {
  frame: FrameBase;
  /** The phrase could not be drawn: what happened and what to do. */
  failure?: SetupNotice | null;
  onUnlock(): void;
  /** Null while the phrase is drawn. */
  words: readonly string[] | null;
  count: 12 | 24;
  onCount(count: 12 | 24): void;
  onContinue(): void;
  wroteDown: boolean;
  onWroteDown(value: boolean): void;
}) {
  const W = useSetupWords();
  const failure = localizeSetupNotice(givenFailure, W);
  const desktop = useInterface() === 'desktop';
  const { revealed, hiddenBy, reveal, hide } = useRevealTimer();
  const [seen, setSeen] = useState(false);
  const [copied, setCopied] = useState<'no' | 'tick' | 'warned'>('no');

  // A new phrase (other length) has not been seen.
  useEffect(() => {
    setSeen(false);
    setCopied('no');
    hide();
  }, [words, hide]);
  useEffect(() => {
    if (revealed) setSeen(true);
  }, [revealed]);
  useEffect(() => {
    if (copied !== 'tick') return;
    const timer = window.setTimeout(() => setCopied('warned'), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (!words) return;
    try {
      await navigator.clipboard.writeText(words.join(' '));
      setCopied('tick');
    } catch {
      // A refused clipboard leaves the control as it was.
    }
  };

  const ready = seen && wroteDown && words !== null;
  const label = !seen ? W.needReveal : !wroteDown ? W.needWroteDown : W.continueLabel;

  return (
    <SetupFrame
      {...frame}
      view="setup-phrase"
      wide
      pinned={
        <Button disabled={!ready} onClick={onContinue} size="block" data-setup-main="">
          {label}
        </Button>
      }
    >
      <h1 className={STEP_TITLE}>{W.phraseTitle}</h1>
      <p className={STEP_BODY}>{W.phraseBody}</p>
      <SegmentedControl
        className="mt-6"
        label={W.phraseLength}
        value={String(count) as '12' | '24'}
        options={[
          { value: '12', label: W.words12 },
          { value: '24', label: W.words24 },
        ]}
        onChange={(value) => onCount(value === '24' ? 24 : 12)}
      />
      <Notice tone="warning" className="mt-4">
        {W.phraseWarning}
      </Notice>
      <div className="relative mt-4" data-phrase-revealed={revealed ? '' : undefined}>
        {words ? (
          // The kit's cover mounts the words only once revealed; the placeholder carries none.
          <RevealCover
            revealed={revealed}
            onReveal={reveal}
            label={desktop ? W.revealDesktop : W.reveal}
            placeholder={<EmptyCells count={count} />}
          >
            <PhraseGrid readOnly words={words} wordLabel={W.wordLabel} className={PHRASE_COLUMNS} />
          </RevealCover>
        ) : (
          <>
            <EmptyCells count={count} />
            {!failure && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Spinner />
              </div>
            )}
          </>
        )}
      </div>
      {failure && (
        <Notice tone="error" title={failure.title} className="mt-4">
          {failure.body}
          {failure.unlock && (
            <Button variant="text" size="compact" onClick={onUnlock}>
              {W.unlockIt}
            </Button>
          )}
        </Notice>
      )}
      {revealed && (
        <div className="mt-2 flex items-center justify-between">
          <Button
            variant="text"
            size="compact"
            leading={<EyeOff aria-hidden="true" />}
            onClick={hide}
          >
            {W.hide}
          </Button>
          <Button
            variant="text"
            size="compact"
            leading={copied === 'tick' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            onClick={copy}
          >
            {copied === 'tick' ? W.copied : W.copy}
          </Button>
        </div>
      )}
      {copied !== 'no' && (
        <Notice tone="warning" className="mt-3">
          {W.copyWarning}
        </Notice>
      )}
      {!revealed && seen && hiddenBy && hiddenBy !== 'user' && (
        <p role="status" className="mt-3 text-footnote text-pax-secondary">
          {W.hiddenAgain}
        </p>
      )}
      <Checkbox className="mt-4" checked={wroteDown} onCheckedChange={onWroteDown}>
        <span>{W.wroteDown}</span>
      </Checkbox>
    </SetupFrame>
  );
}

/** Create, step 2: three positions, six choices each; only the words the user picks are checked. */
export function PhraseConfirm({
  frame,
  words,
  onConfirmed,
  onRestart,
  busy = false,
}: {
  frame: FrameBase;
  words: readonly string[] | null;
  onConfirmed(): void;
  onRestart(): void;
  busy?: boolean;
}) {
  useEffect(() => {
    if (words === null) onRestart();
  }, [words, onRestart]);
  return words === null ? null : (
    <PhraseChoices frame={frame} words={words} onConfirmed={onConfirmed} busy={busy} />
  );
}

function PhraseChoices({
  frame,
  words,
  onConfirmed,
  busy,
}: {
  frame: FrameBase;
  words: readonly string[];
  onConfirmed(): void;
  busy: boolean;
}) {
  const W = useSetupWords();
  const [positions] = useState(() => pickPositions(3, words.length));
  const [choices] = useState(() =>
    positions.map((position) => choicesFor(words, position, wordlist))
  );
  const [right, setRight] = useState<readonly boolean[]>(() => positions.map(() => false));
  const [wrong, setWrong] = useState<{ row: number; word: string; tick: number } | null>(null);
  const left = right.filter((done) => !done).length;

  const pick = (row: number, word: string) => {
    if (right[row]) return;
    if (isRightPick(words, positions[row], word)) {
      setRight((previous) => previous.map((done, index) => (index === row ? true : done)));
      setWrong(null);
    } else {
      setWrong((previous) => ({ row, word, tick: (previous?.tick ?? 0) + 1 }));
    }
  };

  return (
    <SetupFrame
      {...frame}
      view="setup-confirm"
      pinned={
        <Button
          disabled={left > 0}
          loading={busy}
          busyLabel={W.saving}
          onClick={onConfirmed}
          size="block"
          data-setup-main=""
        >
          {left > 0 ? W.confirmNeed(left) : W.continueLabel}
        </Button>
      }
    >
      <h1 className={STEP_TITLE}>{W.confirmTitle}</h1>
      <p className={STEP_BODY}>{W.confirmBody}</p>
      <div className="mt-6 flex flex-col gap-6">
        {positions.map((position, row) => (
          <section key={position} aria-label={W.confirmChoices(position + 1)}>
            <h2 className="mb-2 text-subhead font-semibold text-pax-secondary">
              {W.confirmWord(position + 1)}
            </h2>
            <div
              key={wrong?.row === row ? wrong.tick : 0}
              className={cn(
                'grid grid-cols-3 gap-2',
                wrong?.row === row &&
                  'motion-safe:animate-[pin-shake_var(--motion-shake)_ease-in-out]'
              )}
            >
              {choices[row].map((word) => {
                const isRight = right[row] && words[position] === word;
                const isWrong = wrong?.row === row && wrong.word === word;
                return (
                  <button
                    key={word}
                    type="button"
                    data-choice=""
                    aria-pressed={isRight}
                    disabled={right[row] && !isRight}
                    onClick={() => pick(row, word)}
                    className={cn(
                      'flex h-hit min-w-0 items-center justify-center rounded-full px-2 text-subhead font-semibold transition-colors duration-fast',
                      FOCUS,
                      isRight
                        ? 'bg-pax-success-container text-pax-success'
                        : isWrong
                          ? 'bg-pax-danger-container text-pax-danger'
                          : 'bg-pax-control text-pax-primary active:bg-pax-pressed disabled:text-pax-disabled'
                    )}
                  >
                    {word}
                  </button>
                );
              })}
            </div>
            {wrong?.row === row && (
              <p role="alert" className="mt-2 text-footnote text-pax-danger">
                {W.confirmWrong}
              </p>
            )}
          </section>
        ))}
      </div>
    </SetupFrame>
  );
}
