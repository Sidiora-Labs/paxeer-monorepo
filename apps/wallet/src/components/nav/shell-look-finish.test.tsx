// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { surfaceTokens, PHONE_RAMP } from '@/theme/tokens';
import { GateLoading } from '@/widgets/shell/InterfaceGate';
import { CHROME_GLASS, CHROME_PRESS, KitSheetHeader, titleFit } from '@/widgets/shell/kit';
import { PHONE_WORDING } from '@/widgets/shell/phoneWording';
import { BottomNav } from './BottomNav';
import { ShellHeader } from './ShellHeader';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.documentElement.removeAttribute('data-platform');
});

async function render(node: ReactNode) {
  await act(async () => root.render(node));
}

async function sheetControlsShareTheSameDiscAndHitArea() {
  await render(
    <ShellHeader
      variant="sheet-root"
      title="Accounts"
      onClose={() => undefined}
      trailing={[{ label: 'Settings', icon: 'settings', onPress: () => undefined }]}
    />
  );
  const controls = [...container.querySelectorAll('button')];
  expect(controls).toHaveLength(2);
  for (const control of controls) {
    expect(control.className).toContain('size-hit');
    expect(control.querySelector('span')?.className).toContain('size-close-disc');
  }
  expect(controls[0].className).toContain('[&>span]:bg-pax-container-high');
  expect(controls[1].querySelector('span')?.className).toContain('bg-pax-container-high');
  expect(surfaceTokens['--size-hit']).toBe('2.75rem');
  expect(surfaceTokens['--size-close-disc']).toBe('2rem');
  expect(container.querySelector('[data-shell-header-trailing]')?.className).not.toContain(
    'bg-pax-glass'
  );
  await render(<KitSheetHeader variant="sheet-pushed" title="Settings" onBack={() => undefined} />);
  const back = container.querySelector('[data-shell-back]');
  expect(back?.className).toContain('size-hit');
  expect(back?.querySelector('span')?.className).toContain('size-close-disc');
  expect(back?.querySelector('span')?.className).toContain('bg-pax-container-high');
}
test(sheetControlsShareTheSameDiscAndHitArea.name, sheetControlsShareTheSameDiscAndHitArea);

async function pushedHeadersFollowThePhonePlatform() {
  document.documentElement.dataset.platform = 'android';
  await render(<ShellHeader variant="pushed" title="Token rankings" onBack={() => undefined} />);
  expect(container.querySelector('[data-shell-back] .lucide-arrow-left')).not.toBeNull();
  expect(container.querySelector('[data-shell-back] .lucide-chevron-left')).toBeNull();
  expect(container.querySelector('[data-shell-back] svg')?.getAttribute('class')).toContain(
    'size-icon-tab'
  );
  expect(container.querySelector('[data-fit]')?.parentElement?.parentElement?.className).toContain(
    'android:text-start'
  );
  await act(async () => {
    document.documentElement.dataset.platform = 'ios';
  });
  expect(container.querySelector('[data-shell-back] .lucide-chevron-left')).not.toBeNull();
  expect(container.querySelector('[data-shell-back] .lucide-arrow-left')).toBeNull();
}
test(pushedHeadersFollowThePhonePlatform.name, pushedHeadersFollowThePhonePlatform);

async function androidChromeUsesAnOpaqueSurfaceAndPressFeedback() {
  await render(
    <>
      <ShellHeader
        variant="pushed"
        title="Token rankings"
        glass
        onBack={() => undefined}
        trailing={[{ label: 'More', icon: 'more', onPress: () => undefined }]}
      />
      <BottomNav active="portfolio" onNavigate={() => undefined} />
    </>
  );
  for (const selector of [
    'nav',
    '[data-shell-glass]',
    '[data-shell-back]',
    '[data-shell-capsule]',
  ]) {
    const element = container.querySelector<HTMLElement>(selector);
    expect(element).not.toBeNull();
    for (const utility of CHROME_GLASS.split(' ')) expect(element?.className).toContain(utility);
    expect(element?.style.backgroundColor).toBe('');
    expect(element?.style.getPropertyValue('backdrop-filter')).toBe('');
    expect(element?.style.backdropFilter ?? '').toBe('');
  }
  for (const button of container.querySelectorAll('button')) {
    for (const utility of CHROME_PRESS.split(' ')) expect(button.className).toContain(utility);
  }
}
test(
  androidChromeUsesAnOpaqueSurfaceAndPressFeedback.name,
  androidChromeUsesAnOpaqueSurfaceAndPressFeedback
);

function titlesStayOnTheTypeRampAndWrapAfterTwoSteps() {
  for (const size of [17, 34] as const) {
    const index = PHONE_RAMP.findIndex(([step]) => step === size);
    const allowed = PHONE_RAMP.slice(index - 2, index + 1).map(([step]) => step);
    for (const available of [390, 350, 300, 200, 100, 1]) {
      const result = titleFit(400, available, size);
      expect(allowed).toContain(size * result.scale);
      if (result.wrap) expect(size * result.scale).toBe(allowed[0]);
      else expect(400 * result.scale).toBeLessThanOrEqual(available);
    }
  }
}
test(titlesStayOnTheTypeRampAndWrapAfterTwoSteps.name, titlesStayOnTheTypeRampAndWrapAfterTwoSteps);

async function sheetAndPageTitlesKeepTheirFullText() {
  for (const variant of ['sheet-root', 'pushed'] as const) {
    await render(
      <ShellHeader
        variant={variant}
        title="Accounts"
        onClose={() => undefined}
        onBack={() => undefined}
      />
    );
    const title = container.querySelector<HTMLElement>('[data-fit]');
    expect(title?.textContent).toBe('Accounts');
    expect(title?.style.fontSize).toBe('var(--font-size-17)');
    expect(title?.className).not.toMatch(/truncate|line-clamp/);
    expect(title?.parentElement?.className).not.toContain('overflow-hidden');
    expect(container.querySelectorAll('h1')).toHaveLength(1);
  }
}
test(sheetAndPageTitlesKeepTheirFullText.name, sheetAndPageTitlesKeepTheirFullText);

async function rootSearchHasItsOwnWrappingRow() {
  await render(
    <ShellHeader
      variant="root-search"
      title="Discover"
      largeTitle
      search={{ value: 'pax', placeholder: 'Search tokens and apps', onChange: () => undefined }}
    />
  );
  const row = container.querySelector<HTMLElement>('[data-shell-search]');
  expect(row?.previousElementSibling?.hasAttribute('data-shell-large-title')).toBe(true);
  expect(row?.className).toContain('flex-wrap');
  expect(row?.style.minHeight).toBe('var(--size-header)');
  expect(row?.firstElementChild?.className).toContain(
    'basis-[min(100%,calc(var(--font-size-17)*16))]'
  );
  expect(row?.firstElementChild?.className).toContain('min-w-hit');
  expect(row?.querySelector('input')?.getAttribute('aria-label')).toBe('Search tokens and apps');
}
test(rootSearchHasItsOwnWrappingRow.name, rootSearchHasItsOwnWrappingRow);

async function gateLoadingUsesTheShellBrandAndPageSurface() {
  await render(<GateLoading />);
  const loader = container.querySelector('[role="status"]');
  expect(loader?.className).toContain('desktop:bg-pax-page');
  expect(loader?.querySelector('img')?.getAttribute('src')).toBe('/wallet/paxport_wallet.png');
  expect(loader?.querySelector('img')?.getAttribute('width')).toBe('64');
  expect(loader?.querySelector('img')?.getAttribute('height')).toBe('64');
  expect(loader?.textContent).toBe(PHONE_WORDING.loading);
  expect(loader?.querySelector('[data-ui="spinner"]')).toBeNull();
}
test(gateLoadingUsesTheShellBrandAndPageSurface.name, gateLoadingUsesTheShellBrandAndPageSurface);

function chromeReadsFrameWordsFromItsWordingFile() {
  for (const file of [
    'components/nav/BottomNav.tsx',
    'widgets/shell/kit.tsx',
    'widgets/shell/InterfaceGate.tsx',
  ]) {
    const source = readFileSync(`src/${file}`, 'utf8');
    expect(source).not.toMatch(
      /['"](?:Primary|Main|Discard changes\?|Discard|Keep editing|Loading wallet|Account 1)['"]/
    );
    expect(source).toContain('PHONE_WORDING');
  }
  const kit = readFileSync('src/widgets/shell/kit.tsx', 'utf8');
  expect(kit).not.toMatch(/className=[^\n]*(?:\bsize-[3-8]\b|\bh-4 w-4\b)/);
}
test(chromeReadsFrameWordsFromItsWordingFile.name, chromeReadsFrameWordsFromItsWordingFile);
