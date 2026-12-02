'use client';

import type { ReactNode } from 'react';
import { ListGroup, ListRow } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import type { MessageCatalog } from '@/lib/locale/messages';
import { useInterface } from '@/theme/interface';

/** The name of a theme choice in the active language. */
export function themeName(theme: string, t: MessageCatalog): string {
  if (theme === 'system') return t.settings.themeSystem;
  if (theme === 'light') return t.settings.themeLight;
  if (theme === 'dark') return t.settings.themeDark;
  return theme;
}

/**
 * A settings row group: the kit's inset group (r24, hairline dividers after the glyph), on the
 * raised colour inside the phone sheet and on the card colour in the desktop page.
 */
export function SettingsGroup(props: Parameters<typeof ListGroup>[0]) {
  const desktop = useInterface() === 'desktop';
  return <ListGroup variant="inset" surface={desktop ? 'card' : 'raised'} {...props} />;
}

/**
 * A read-only row: the label in the primary colour like every row label, the value in the secondary colour,
 * no chevron, not pressable. Drawn on the kit's value row, whose own colours (label secondary, value primary
 * strong) read as a disabled row beside the nav rows (169 need 15 asks the kit to take this form).
 */
export function ReadRow({ title, value }: { title: ReactNode; value: ReactNode }) {
  return (
    <ListRow
      kind="value"
      title={<span data-read-row-title="" className="text-pax-primary">{title}</span>}
      value={<span data-read-row-value="" className={`text-pax-secondary ${TYPE.body}`}>{value}</span>}
    />
  );
}
