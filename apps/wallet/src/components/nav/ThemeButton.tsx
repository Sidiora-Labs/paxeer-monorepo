'use client';

/**
 * The theme control of the desktop header: one press steps light → dark → system. Its label
 * names the theme in force.
 */
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '@/theme/ThemeProvider';
import type { ThemeChoice } from '@/theme/schema';
import { useDesktopCopy } from '@/widgets/shell/desktop/copy';
import { HEADER_CIRCLE } from '@/widgets/shell/desktop/styles';

const NEXT: Record<ThemeChoice, ThemeChoice> = { light: 'dark', dark: 'system', system: 'light' };

/** The next choice of the cycle. */
export function nextTheme(choice: ThemeChoice): ThemeChoice {
  return NEXT[choice];
}

export function ThemeButton(): JSX.Element | null {
  const copy = useDesktopCopy();
  const { selection, setSelection } = useTheme();
  const choice = selection.theme;
  const label =
    choice === 'light'
      ? copy.desktop.themeLight
      : choice === 'dark'
        ? copy.desktop.themeDark
        : copy.desktop.themeSystem;
  const Icon = choice === 'light' ? Sun : choice === 'dark' ? Moon : Monitor;
  return (
    <button
      type="button"
      data-theme-button={choice}
      aria-label={label}
      title={label}
      onClick={() => setSelection({ theme: nextTheme(choice) })}
      className={HEADER_CIRCLE}
    >
      <Icon aria-hidden="true" className="size-glyph" />
    </button>
  );
}
