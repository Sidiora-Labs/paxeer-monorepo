import { useRef, type ReactNode } from 'react';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { FrameContext, type ShellCore } from '@/widgets/shell/context';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShellCore } from '@/widgets/shell/useShell';
import type { Interface } from '@/theme/interface';

export const contactsTestConfig = {
  hasRoute: () => true,
  hasPage: (_name: string, page: string) => /^contacts(?:\/(?:new|edit\/[a-z0-9-]+))?$/.test(page),
};

export function ContactTestShell({
  children,
  onShell,
  isTop = true,
  interface: iface = 'desktop',
}: {
  children: ReactNode;
  onShell?: (shell: ShellCore) => void;
  isTop?: boolean;
  interface?: Interface;
}) {
  return (
    <LocaleProvider>
      <ShellProvider config={contactsTestConfig} interface={iface}>
        <ContactTestFrame onShell={onShell} isTop={isTop}>
          {children}
        </ContactTestFrame>
      </ShellProvider>
    </LocaleProvider>
  );
}

function ContactTestFrame({
  children,
  onShell,
  isTop,
}: {
  children: ReactNode;
  onShell?: (shell: ShellCore) => void;
  isTop: boolean;
}) {
  const shell = useShellCore();
  const scrollRef = useRef<HTMLDivElement>(null);
  onShell?.(shell);
  const sheet = shell.location.sheets.at(-1);
  const frame = sheet?.at(-1);
  if (!sheet || !frame) return null;
  return (
    <FrameContext.Provider
      value={{
        id: frame.id,
        route: frame.route,
        sheetId: sheet[0].id,
        kind: 'sheet-page',
        isTop,
        scrollRef,
      }}
    >
      {children}
    </FrameContext.Provider>
  );
}
