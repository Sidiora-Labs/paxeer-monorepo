'use client';

import { Check } from 'lucide-react';
import { STROKE_STRONG } from '@/components/ui';
import { FOCUS_INSET, TYPE } from '@/components/ui/kit-styles';
import { SettingsGroup } from '@/widgets/settings/SettingsGroup';
import { THEME_IDS } from './catalogue';
import { useTheme } from './ThemeProvider';
import type { ThemeSelection } from './schema';

interface Option<T extends string> {
  id: T;
  label: string;
  swatch?: string;
}

function OptionGroup<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
}: {
  name: keyof ThemeSelection;
  label: string;
  options: ReadonlyArray<Option<T>>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    // The kit's inset group: its surface, its separators and the escape from the page's control fill.
    <div data-group={name} className="contents">
    <SettingsGroup role="radiogroup" label={label}>
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(event) => {
              const index = options.findIndex((entry) => entry.id === option.id);
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? options.length - 1
                    : ['ArrowRight', 'ArrowDown'].includes(event.key)
                      ? (index + 1) % options.length
                      : ['ArrowLeft', 'ArrowUp'].includes(event.key)
                        ? (index - 1 + options.length) % options.length
                        : null;
              if (next === null) return;
              event.preventDefault();
              onChange(options[next].id);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                [next].focus();
            }}
            data-option={option.id}
            onClick={() => onChange(option.id)}
            className={`flex min-h-14 w-full items-center gap-3 bg-transparent px-4 text-left text-pax-light transition-colors duration-fast active:bg-pax-control ${TYPE.body} ${FOCUS_INSET}`}
          >
            {option.swatch && (
              <span
                aria-hidden="true"
                className={`size-5 shrink-0 rounded-full ${STROKE_STRONG}`}
                style={{ background: option.swatch }}
              />
            )}
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {selected ? (
              <Check aria-hidden="true" className="size-5 shrink-0 text-pax-accent" strokeWidth={2} />
            ) : null}
          </button>
        );
      })}
    </SettingsGroup>
    </div>
  );
}

export interface AppearanceLabels {
  colourTheme: string;
  system: string;
  /** Theme names by id; the catalogue's label stands in for a missing one. */
  themes?: Partial<Record<string, string>>;
  balance: string;
  pending: string;
  send: string;
}

const ENGLISH: AppearanceLabels = {
  colourTheme: 'Colour theme',
  system: 'System',
  balance: 'Balance',
  pending: 'Pending',
  send: 'Send',
};

/** A sample of the resolved theme: a card in the card recipe, read-only. */
export function ThemePreview({ labels = ENGLISH }: { labels?: AppearanceLabels }) {
  const { resolved, catalogue } = useTheme();
  return (
    <div
      data-testid="theme-preview"
      data-theme-preview={resolved.id}
      aria-hidden="true"
      className="flex flex-col gap-2 rounded-card bg-pax-card p-4 shadow-card"
    >
      <p className={`text-pax-off-white ${TYPE.headline}`}>
        {labels.themes?.[resolved.id] ?? catalogue.themes[resolved.id].label}
      </p>
      <p className={`text-pax-subtle ${TYPE.rowSub}`}>{labels.balance}</p>
      <p className={`tabular-nums text-pax-off-white ${TYPE.title2}`}>1,024.50 PAX</p>
      <div className={`flex flex-wrap items-center gap-3 ${TYPE.rowSub}`}>
        <span className="text-pax-success">+2.4%</span>
        <span className="text-pax-error">-0.8%</span>
        <span className="text-pax-warning">{labels.pending}</span>
      </div>
      <span
        className={`mt-2 flex min-h-button w-full items-center justify-center rounded-full bg-pax-accent text-pax-on-accent ${TYPE.button}`}
      >
        {labels.send}
      </span>
    </div>
  );
}

export function AppearanceSettings({ labels = ENGLISH }: { labels?: AppearanceLabels }) {
  const { selection, setSelection, catalogue } = useTheme();
  const themeOptions: Array<Option<ThemeSelection['theme']>> = [
    // System follows the device: its swatch is the light and dark bases split in half.
    {
      id: 'system',
      label: labels.system,
      swatch: `linear-gradient(135deg, ${catalogue.themes.light.colors.surface.base} 50%, ${catalogue.themes.dark.colors.surface.base} 50%)`,
    },
    ...THEME_IDS.map((id) => ({
      id,
      label: labels.themes?.[id] ?? catalogue.themes[id].label,
      swatch: catalogue.themes[id].colors.surface.base,
    })),
  ];
  return (
    <div className="flex flex-col gap-6" data-testid="appearance-settings">
      <ThemePreview labels={labels} />
      <OptionGroup
        name="theme"
        label={labels.colourTheme}
        options={themeOptions}
        value={selection.theme}
        onChange={(theme) => setSelection({ theme })}
      />
    </div>
  );
}
