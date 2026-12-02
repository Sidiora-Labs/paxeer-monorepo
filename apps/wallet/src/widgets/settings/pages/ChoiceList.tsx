'use client';

/**
 * A one-of-many choice (currency, language). On the phone it is the inset group of tick rows
 * (a radiogroup); on the desktop it is the listbox body of a 320 popover: arrow keys, Home and
 * End move the focus, Enter, Space or a click chooses and closes the popover.
 */
import { useRef, type KeyboardEvent } from 'react';
import { Check } from 'lucide-react';
import { ListRow } from '@/components/ui';
import { FOCUS_INSET, TYPE } from '@/components/ui/kit-styles';
import { useInterface } from '@/theme/interface';
import { SettingsGroup } from '../SettingsGroup';

export interface Choice<T extends string> {
  value: T;
  label: string;
}

export function ChoiceList<T extends string>({
  label,
  choices,
  selected,
  onChoose,
  onDone,
}: {
  label: string;
  choices: readonly Choice<T>[];
  selected: T;
  onChoose(value: T): void;
  /** Closes the desktop popover after a choice. */
  onDone?(): void;
}) {
  const desktop = useInterface() === 'desktop';
  const list = useRef<HTMLUListElement>(null);

  if (!desktop) {
    return (
      <SettingsGroup role="radiogroup" label={label}>
        {choices.map((choice) => (
          <ListRow
            key={choice.value}
            kind="tick"
            title={choice.label}
            checked={selected === choice.value}
            onClick={() => onChoose(choice.value)}
          />
        ))}
      </SettingsGroup>
    );
  }

  const choose = (value: T) => {
    onChoose(value);
    onDone?.();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const options = Array.from(list.current?.querySelectorAll<HTMLLIElement>('[role="option"]') ?? []);
    const index = options.indexOf(document.activeElement as HTMLLIElement);
    if (index < 0) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(choices[index].value);
      return;
    }
    const next =
      event.key === 'ArrowDown'
        ? options[Math.min(options.length - 1, index + 1)]
        : event.key === 'ArrowUp'
          ? options[Math.max(0, index - 1)]
          : event.key === 'Home'
            ? options[0]
            : event.key === 'End'
              ? options[options.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <ul
      ref={list}
      role="listbox"
      aria-label={label}
      data-settings-listbox=""
      onKeyDown={onKeyDown}
      className="flex flex-col py-2"
    >
      {choices.map((choice) => {
        const current = selected === choice.value;
        return (
          <li
            key={choice.value}
            role="option"
            aria-selected={current}
            tabIndex={current ? 0 : -1}
            data-option={choice.value}
            onClick={() => choose(choice.value)}
            className={`flex min-h-hit cursor-pointer items-center gap-3 px-4 text-pax-light hover:bg-pax-control ${TYPE.body} ${FOCUS_INSET}`}
          >
            <span className="min-w-0 flex-1 truncate">{choice.label}</span>
            {current ? <Check aria-hidden="true" className="size-glyph shrink-0 text-pax-accent" strokeWidth={2} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
