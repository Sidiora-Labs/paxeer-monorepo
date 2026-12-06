'use client';

import {
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type InputHTMLAttributes,
  type MouseEventHandler,
  type ReactNode,
  type SelectHTMLAttributes,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { Checkbox as KonstaCheckbox, Radio as KonstaRadio } from 'konsta/react';
import { ArrowUpDown, Check, ChevronDown, Copy, Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { copyText } from '@/lib/copy-text';
import { COPY_FEEDBACK_MS } from '@/theme/motion';
import { FlipDisc, useFitText } from './amount';
import { FOCUS, FOCUS_WITHIN, PRESS_SCALE, PRESS_SCALE_ICON, TYPE } from './kit-styles';

/* ------------------------------------------------------------------ icon button (6.7) */

export function IconButton({
  label,
  children,
  variant = 'plain',
  glyph = 20,
  className,
  type = 'button',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  /** Accessible name, required. */
  label: string;
  children: ReactNode;
  /** plain: glyph only; disc: 32 control disc; accent: 32 fill disc. All in a 44 target. */
  variant?: 'plain' | 'disc' | 'accent';
  glyph?: 16 | 20 | 24;
}) {
  const glyphSize =
    glyph === 16
      ? '[&_svg]:size-icon-sm'
      : glyph === 24
        ? '[&_svg]:size-icon-lg'
        : '[&_svg]:size-glyph';
  return (
    <button
      type={type}
      data-ui="icon-button"
      aria-label={label}
      className={cn(
        'group inline-flex size-hit shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed',
        FOCUS,
        PRESS_SCALE_ICON,
        variant === 'plain' &&
          'text-pax-primary active:bg-pax-state-pressed disabled:text-pax-disabled disabled:active:bg-transparent',
        glyphSize,
        className
      )}
      {...props}
    >
      {variant === 'plain' ? (
        children
      ) : (
        <span
          className={cn(
            'inline-flex size-close-disc items-center justify-center rounded-full transition-colors motion-reduce:transition-none duration-fast group-disabled:bg-pax-control group-disabled:text-pax-disabled',
            variant === 'disc'
              ? 'bg-pax-control text-pax-primary group-active:bg-pax-pressed'
              : 'bg-pax-fill text-pax-on-fill group-active:bg-pax-fill-pressed'
          )}
        >
          {children}
        </span>
      )}
    </button>
  );
}

/* ------------------------------------------------------------------ chip (6.26, 6.27, B-12) */

type ChipVariant = 'choice' | 'filter' | 'token';

function chipFace(
  variant: ChipVariant,
  selected: boolean,
  empty: boolean,
  hasLeading: boolean,
  small = false
) {
  return cn(
    'inline-flex items-center whitespace-nowrap rounded-full transition-colors motion-reduce:transition-none duration-fast',
    'group-disabled:bg-pax-control group-disabled:text-pax-disabled',
    variant === 'token'
      ? cn(
          'h-chip gap-2 pr-3',
          hasLeading ? 'pl-2' : 'pl-4',
          TYPE.bodyStrong,
          empty
            ? 'bg-pax-fill text-pax-on-fill group-active:bg-pax-fill-pressed'
            : 'bg-pax-control text-pax-primary group-active:bg-pax-pressed',
          '[&_img]:size-icon-28 [&_img]:rounded-full [&>svg]:size-chevron'
        )
      : cn(
          small ? 'min-h-control-xs gap-1.5' : 'min-h-control-sm gap-2',
          variant === 'filter'
            ? cn(small ? 'px-3' : 'px-3.5', TYPE.subhead)
            : cn(small ? 'px-2.5' : 'px-3', TYPE.rowSubStrong),
          hasLeading && variant === 'choice' && 'pr-3.5',
          selected
            ? 'bg-pax-fill text-pax-on-fill group-active:bg-pax-fill-pressed'
            : 'bg-pax-control text-pax-primary group-active:bg-pax-pressed',
          '[&_svg]:size-icon-sm [&_img]:size-glyph [&_img]:rounded-full'
        )
  );
}

/**
 * Chip: a 32 pill in a 44 target (choice, filter) or the 44 token chip (28 icon, 17 symbol, 16 chevron; `empty`
 * draws the filled "Select token" form). With `href` it is a navigation link; `current` marks the current page.
 */
export function Chip({
  selected = false,
  current = false,
  href,
  empty = false,
  variant = 'choice',
  size = 'md',
  leading,
  children,
  className,
  type = 'button',
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  selected?: boolean;
  /** Link chips: the current page (`aria-current="page"`, selected fill). */
  current?: boolean;
  /** Renders a navigation link instead of a button. */
  href?: string;
  /** Token chip without a token: the filled "Select token" form. */
  empty?: boolean;
  /** choice: pill; filter: dropdown trigger with chevron; token: the token chip of an amount cell. */
  variant?: ChipVariant;
  /** choice / filter: `sm` draws a 28 face (dense toolbars) in the same 44 target. */
  size?: 'md' | 'sm';
  /** Leading logo (token chip 28, else 20) or icon 16. */
  leading?: ReactNode;
  children: ReactNode;
}) {
  const chevron = variant !== 'choice' && <ChevronDown aria-hidden="true" />;
  const face = (
    <span
      data-size={size === 'sm' && variant !== 'token' ? 'sm' : undefined}
      className={chipFace(
        variant,
        selected || current,
        empty,
        Boolean(leading),
        size === 'sm' && variant !== 'token'
      )}
    >
      {leading}
      {children}
      {chevron}
    </span>
  );
  const outer = cn(
    'group inline-flex shrink-0 items-center rounded-full',
    FOCUS,
    variant !== 'token' && 'min-h-hit min-w-hit justify-center',
    className
  );
  if (href) {
    return (
      <Link
        href={href}
        data-ui="chip"
        aria-current={current ? 'page' : undefined}
        onClick={onClick as unknown as MouseEventHandler<HTMLAnchorElement>}
        className={outer}
      >
        {face}
      </Link>
    );
  }
  return (
    <button
      type={type}
      data-ui="chip"
      data-variant={variant}
      aria-pressed={variant === 'choice' ? selected : undefined}
      className={cn(outer, 'disabled:cursor-not-allowed')}
      onClick={onClick}
      {...props}
    >
      {face}
    </button>
  );
}

/* ------------------------------------------------------------------ chip row (R38) */

/**
 * Chip row (R38): the picker for five or more options (two to four use `SegmentedControl`). One line that
 * scrolls sideways with snap; the chosen chip is scrolled into view; never wrapped, never cut (a chip grows
 * with its text). Selection as the segmented control: a radio group, one chosen, arrow keys / Home / End move
 * and skip disabled options, only the chosen chip is in the tab order.
 */
export function ChipRow<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  size = 'md',
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  /** The whole row is shown but cannot be changed (a step is running). */
  disabled?: boolean;
  /** md: 32 chips; sm: 28 chips (dense toolbars); both in a 44 target. */
  size?: 'md' | 'sm';
  className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const usable = (index: number) => !disabled && !options[index]?.disabled;
  useEffect(() => {
    const container = row.current;
    const chosen = container?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    if (!container || !chosen) return;
    // Scroll only the row (never the page): bring the chosen chip fully into the visible part.
    const start = chosen.offsetLeft - container.offsetLeft;
    const end = start + chosen.offsetWidth;
    if (start < container.scrollLeft) container.scrollLeft = start;
    else if (end > container.scrollLeft + container.clientWidth)
      container.scrollLeft = end - container.clientWidth;
  }, [value]);
  const move = (from: number, key: string) => {
    const step = ['ArrowRight', 'ArrowDown'].includes(key)
      ? 1
      : ['ArrowLeft', 'ArrowUp'].includes(key)
        ? -1
        : 0;
    let next: number | null =
      key === 'Home' ? 0 : key === 'End' ? options.length - 1 : step ? from : null;
    if (next === null) return null;
    for (let tries = 0; tries < options.length; tries += 1) {
      if (step) next = (next + step + options.length) % options.length;
      if (usable(next)) break;
      if (!step) next = (next + (key === 'End' ? -1 : 1) + options.length) % options.length;
    }
    return usable(next) ? next : null;
  };
  return (
    <div
      ref={row}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      data-ui="chip-row"
      className={cn(
        'flex w-full flex-nowrap gap-2 overflow-x-auto overscroll-x-contain snap-x snap-proximity [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <Chip
            key={option.value}
            role="radio"
            aria-checked={selected}
            aria-pressed={undefined}
            tabIndex={selected ? 0 : -1}
            selected={selected}
            size={size}
            disabled={disabled || option.disabled}
            className="snap-start"
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const next = move(index, event.key);
              if (next === null) return;
              event.preventDefault();
              onChange(options[next].value);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                [next]?.focus();
            }}
          >
            {option.label}
          </Chip>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ radio and checkbox (6.30, 6.32) */

const MARK_OFF = '[&>i]:bg-pax-page [&>i]:shadow-[inset_0_0_0_1.5px_var(--color-border-strong)]';
const MARK_ON = '[&>i]:bg-pax-fill [&>i]:shadow-none';
const MARK_BASE =
  '[&>i]:size-[22px]! [&>i]:[border-color:transparent]! [&>i]:text-pax-on-fill! [&>i]:transition-colors motion-reduce:[&>i]:transition-none [&>i]:duration-fast';
const MARK_FOCUS =
  'has-[input:focus-visible]:[&>i]:outline-2 has-[input:focus-visible]:[&>i]:outline-offset-2 has-[input:focus-visible]:[&>i]:outline-[var(--color-focus-ring)]';
const MARK_DISABLED =
  'has-[input:disabled]:[&>i]:bg-pax-control has-[input:disabled]:[&>i]:shadow-none';

/** Radio (6.30): wraps the library radio, re-pointed to the wallet colours; on = accent fill with an 8 dot. */
export function Radio({
  checked,
  onChange,
  name,
  value,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (value: string) => void;
  name: string;
  value: string;
  /** Accessible name when no visible label is linked. */
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <KonstaRadio
      component="span"
      data-ui="radio"
      name={name}
      value={value}
      checked={checked}
      disabled={disabled}
      onChange={() => onChange(value)}
      colors={{
        borderIos: '',
        borderCheckedIos: '',
        borderMaterial: '',
        borderCheckedMaterial: '',
        bgCheckedMaterial: 'bg-pax-on-fill',
      }}
      className={cn(
        'shrink-0',
        MARK_BASE,
        checked ? MARK_ON : MARK_OFF,
        MARK_FOCUS,
        MARK_DISABLED,
        "ios:[&>i>svg]:hidden ios:[&>i]:after:size-2 ios:[&>i]:after:rounded-full ios:[&>i]:after:bg-pax-on-fill ios:[&>i]:after:content-['']",
        !checked && '[&>i]:after:hidden',
        className
      )}
    >
      <RadioInputName label={label} />
    </KonstaRadio>
  );
}

/** Gives the library's hidden input the caller's accessible name. */
function RadioInputName({ label }: { label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const input = ref.current?.parentElement?.querySelector('input');
    if (input && label) input.setAttribute('aria-label', label);
  }, [label]);
  return <span ref={ref} hidden />;
}

/** Checkbox (6.32): wraps the library checkbox; square 22, radius 6, tick 14 on accent when on. */
export function Checkbox({
  checked,
  onCheckedChange,
  label,
  children,
  disabled,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Accessible name when there is no visible label child. */
  label?: string;
  /** Visible label line; the whole line toggles. */
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <KonstaCheckbox
      data-ui="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(event: ChangeEvent<HTMLInputElement>) => onCheckedChange(event.target.checked)}
      colors={{
        borderIos: '',
        borderCheckedIos: '',
        bgCheckedIos: 'bg-pax-fill',
        borderMaterial: '',
        borderCheckedMaterial: '',
        bgCheckedMaterial: 'bg-pax-fill',
      }}
      className={cn(
        'min-h-[var(--size-hit)] items-center gap-3 text-pax-primary',
        TYPE.body,
        '[&>input]:block! [&>input]:sr-only',
        MARK_BASE,
        '[&>i]:shrink-0 [&>i]:rounded-6! [&>i>svg]:size-3.5',
        checked ? MARK_ON : MARK_OFF,
        MARK_FOCUS,
        MARK_DISABLED,
        disabled && 'cursor-not-allowed text-pax-disabled',
        className
      )}
    >
      {children ?? <CheckboxName label={label} />}
    </KonstaCheckbox>
  );
}

function CheckboxName({ label }: { label?: string }) {
  return label ? <span className="sr-only">{label}</span> : null;
}

/* ------------------------------------------------------------------ search field (6.22) */

export function SearchField({
  value,
  onValueChange,
  label,
  placeholder,
  variant = 'header',
  clearLabel = 'Clear',
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  variant?: 'header' | 'sheet';
  clearLabel?: string;
}) {
  const sheet = variant === 'sheet';
  // B-20: a round 44 search on the control fill (the raised control inside a sheet); focus draws the primary
  // text inset, the clear control is a 44 target.
  return (
    <div
      data-ui="search-field"
      data-variant={variant}
      className={cn('flex h-search w-full items-center', className)}
    >
      <div
        className={cn(
          'flex h-full w-full items-center gap-2 rounded-full pl-4 pr-0',
          sheet ? 'bg-pax-raised-control' : 'bg-pax-control',
          'focus-within:shadow-[inset_0_0_0_var(--size-focus-ring)_var(--color-text-primary)]'
        )}
      >
        <Search aria-hidden="true" className="size-icon-sm shrink-0 text-pax-secondary" />
        <input
          type="search"
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          className={cn(
            'h-full min-w-0 flex-1 appearance-none bg-transparent text-pax-primary outline-none placeholder:text-pax-tertiary [&::-webkit-search-cancel-button]:appearance-none',
            TYPE.body
          )}
          {...props}
        />
        {value && (
          <button
            type="button"
            data-ui="search-clear"
            aria-label={clearLabel}
            onClick={() => onValueChange('')}
            className={cn(
              'inline-flex size-hit shrink-0 items-center justify-center rounded-full text-pax-secondary active:bg-pax-state-pressed',
              FOCUS
            )}
          >
            <X aria-hidden="true" className="size-icon-sm" />
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ paste pill (6.24) */

export function PastePill({
  onPaste,
  children = 'Paste',
  className,
}: {
  onPaste: () => void;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-ui="paste-pill"
      onClick={onPaste}
      className={cn('group inline-flex h-11 shrink-0 items-center rounded-full', FOCUS, className)}
    >
      <span
        className={cn(
          'inline-flex h-control-sm items-center rounded-full bg-pax-control px-3 text-pax-action-text group-active:bg-pax-pressed',
          TYPE.rowSubStrong
        )}
      >
        {children}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ copy controls (9.8) */

function useCopyFeedback() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );
  const copy = async (value: string) => {
    if (!(await copyText(value))) return false;
    if (timer.current !== null) window.clearTimeout(timer.current);
    setCopied(true);
    timer.current = window.setTimeout(() => {
      setCopied(false);
      timer.current = null;
    }, COPY_FEEDBACK_MS);
    return true;
  };
  return { copied, copy };
}

/** Copy icon button: copies, then swaps to a success tick for `COPY_FEEDBACK_MS`. */
export function CopyButton({
  value,
  label,
  copiedLabel = 'Copied',
  onCopied,
  onCopyFailed,
  glyph = 20,
  className,
}: {
  value: string;
  label: string;
  copiedLabel?: string;
  onCopied?: () => void;
  onCopyFailed?: () => void;
  glyph?: 16 | 20;
  className?: string;
}) {
  const { copied, copy } = useCopyFeedback();
  return (
    <span data-ui="copy-control" className={cn('relative inline-flex', className)}>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? copiedLabel : ''}
      </span>
      <IconButton
        label={copied ? copiedLabel : label}
        glyph={glyph}
        className={copied ? 'text-pax-success' : 'text-pax-secondary'}
        onClick={async () => {
          if (await copy(value)) onCopied?.();
          else onCopyFailed?.();
        }}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </IconButton>
    </span>
  );
}

/** Address pill: the whole pill copies, with an in-place check and a polite confirmation. */
export function AddressPill({
  address,
  display,
  label,
  copiedLabel = 'Copied',
  onCopied,
  onCopyFailed,
  className,
}: {
  address: string;
  /** Short form shown; the caller formats it (§8). */
  display: string;
  label: string;
  copiedLabel?: string;
  onCopied?: () => void;
  /** The clipboard refused (the caller may show the address to copy by hand). */
  onCopyFailed?: () => void;
  className?: string;
}) {
  const { copied, copy } = useCopyFeedback();
  return (
    <span className="relative inline-flex w-full">
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? copiedLabel : ''}
      </span>
      <button
        type="button"
        data-ui="address-pill"
        aria-label={copied ? copiedLabel : label}
        onClick={async () => {
          if (await copy(address)) onCopied?.();
          else onCopyFailed?.();
        }}
        className={cn(
          'inline-flex min-h-control-lg w-full items-center justify-center gap-3 rounded-full bg-pax-control px-4 font-mono text-pax-primary active:bg-pax-pressed',
          TYPE.body,
          FOCUS,
          PRESS_SCALE,
          className
        )}
      >
        <span className="min-w-0 break-all">{display}</span>
        {copied ? (
          <Check aria-hidden="true" className="size-icon-sm shrink-0 text-pax-success" />
        ) : (
          <Copy aria-hidden="true" className="size-icon-sm shrink-0 text-pax-secondary" />
        )}
      </button>
    </span>
  );
}

/* ------------------------------------------------------------------ underline tabs (6.56) */

export function UnderlineTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cn('flex gap-6 px-4', className)}>
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            data-ui="underline-tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              const next = options[(index + step + options.length) % options.length];
              onChange(next.value);
              const tabs =
                event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role=tab]');
              tabs?.[(index + step + options.length) % options.length]?.focus();
            }}
            className={cn(
              'relative h-11 rounded-6 transition-colors motion-reduce:transition-none duration-fast after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:content-[""]',
              TYPE.headline,
              FOCUS,
              active
                ? 'text-pax-strong after:bg-pax-fill'
                : 'text-pax-secondary after:bg-transparent'
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ select field */

/** Select field: the text-field shape over a native select, with a chevron. */
export function SelectField({
  label,
  hideLabel = false,
  options,
  className,
  id: suppliedId,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  hideLabel?: boolean;
  options: readonly { value: string; label: string }[];
}) {
  const generated = useId();
  const id = suppliedId ?? generated;
  const current =
    options.find((option) => option.value === props.value)?.label ?? options[0]?.label;
  return (
    <div data-ui="select-field" className={cn('w-full', className)}>
      <label
        htmlFor={id}
        className={cn('mb-2 block text-pax-secondary', TYPE.rowSub, hideLabel && 'sr-only')}
      >
        {label}
      </label>
      <div
        className={cn(
          'relative flex h-14 items-center rounded-14 bg-pax-control px-4 text-pax-primary',
          FOCUS_WITHIN,
          TYPE.body
        )}
      >
        <span aria-hidden="true" className="min-w-0 flex-1 truncate">
          {current}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-pax-tertiary" />
        <select
          id={id}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
          {...props}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ footnote link, divider, badge */

export function FootnoteLink({
  children,
  href,
  onClick,
  className,
}: {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  className?: string;
}) {
  const classes = cn(
    'inline-flex items-center rounded-6 py-[13px] text-pax-action-text no-underline active:opacity-60',
    TYPE.footnote,
    FOCUS,
    className
  );
  return href ? (
    <a data-ui="footnote-link" href={href} className={classes}>
      {children}
    </a>
  ) : (
    <button data-ui="footnote-link" type="button" onClick={onClick} className={classes}>
      {children}
    </button>
  );
}

export function OrDivider({
  children = 'or',
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex h-6 items-center gap-3', className)}>
      <span aria-hidden="true" className="h-px flex-1 bg-pax-control" />
      <span className={cn('text-pax-tertiary', TYPE.footnote)}>{children}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-pax-control" />
    </div>
  );
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-full bg-pax-action-muted px-2 text-pax-action-text',
        TYPE.badge,
        className
      )}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ amount entry (6.23) */

/**
 * Amount entry: hero amount input with the system decimal pad, unit suffix, converted line, flip disc and balance
 * line. The amount fits its width in ramp steps (display 44 down to the fit floor; R37); a typed figure stays at the floor and scrolls.
 */
export function AmountEntry({
  value,
  onValueChange,
  label,
  unit,
  converted,
  error,
  quoting = false,
  onFlip,
  flipLabel = 'Switch currency',
  balance,
  compact = false,
  id,
  enterKeyHint,
  describedBy,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  /** Passed to the input. */
  id?: string;
  enterKeyHint?: InputHTMLAttributes<HTMLInputElement>['enterKeyHint'];
  /** Extra `aria-describedby` ids of the input (the error line is added while shown). */
  describedBy?: string;
  label: string;
  unit?: string;
  converted?: ReactNode;
  /** Exceeds balance or similar: the converted line turns into this text in the danger colour. */
  error?: string;
  quoting?: boolean;
  onFlip?: () => void;
  flipLabel?: string;
  /** Balance line with its "Max" chip, built by the caller. */
  balance?: ReactNode;
  /** Swap fields use the 36 amount style. */
  compact?: boolean;
  className?: string;
}) {
  const fitBox = useRef<HTMLLabelElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const errorId = useId();
  useFitText(fitBox, `${value} ${unit ?? ''}`, { measure: mirror });
  const style = compact ? TYPE.amount : TYPE.display;
  return (
    <div data-ui="amount-entry" className={cn('relative w-full', className)}>
      <div className={cn('flex items-center justify-center', onFlip && 'px-hit')}>
        {/* 166 N12: at the fit floor a figure that still does not fit (double text) wraps its unit under it and the input
            scrolls inside its own box; nothing reaches past the cell. The keyboard ring is drawn on the cell. */}
        <label
          ref={fitBox}
          data-ui="amount-entry-field"
          className={cn(
            'relative flex w-full min-w-0 flex-wrap items-baseline justify-center gap-x-2 rounded-control',
            FOCUS_WITHIN,
            style
          )}
        >
          <span className="sr-only">{label}</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={value}
            aria-invalid={Boolean(error)}
            id={id}
            enterKeyHint={enterKeyHint}
            aria-describedby={
              [describedBy, error ? errorId : undefined].filter(Boolean).join(' ') || undefined
            }
            onChange={(event) => onValueChange(event.target.value.replace(',', '.'))}
            size={Math.max(1, value.length || 1)}
            className="min-w-0 bg-transparent text-center text-pax-primary caret-[var(--color-action-text)] outline-none placeholder:text-pax-tertiary"
          />
          {unit && <span className="shrink-0 text-pax-secondary">{unit}</span>}
          <span
            aria-hidden="true"
            className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 max-w-full overflow-hidden"
          >
            <span ref={mirror} className="inline-block whitespace-nowrap">
              {value || '0'} {unit}
            </span>
          </span>
        </label>
        {onFlip && (
          <FlipDisc
            label={flipLabel}
            onFlip={onFlip}
            className="absolute right-0 top-1/2 -translate-y-1/2"
          />
        )}
      </div>
      <div className={cn('mt-2 text-center', TYPE.converted)}>
        {quoting ? (
          <span
            aria-hidden="true"
            className="mx-auto block h-3 w-shimmer-line animate-pulse rounded-full bg-pax-control"
          />
        ) : error ? (
          <span id={errorId} aria-live="polite" className="text-pax-danger">
            {error}
          </span>
        ) : (
          <span className="text-pax-secondary tabular-nums">{converted ?? '—'}</span>
        )}
      </div>
      {balance && (
        <div
          className={cn(
            'mt-2 flex items-center justify-center gap-2 text-pax-secondary',
            TYPE.footnote
          )}
        >
          {balance}
        </div>
      )}
    </div>
  );
}
