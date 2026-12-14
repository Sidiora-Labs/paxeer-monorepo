// @vitest-environment jsdom
import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { defineChain } from 'viem';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { adaptForAppRouterInstance } from 'next/dist/shared/lib/router/adapters';
import singletonRouter from 'next/router';
import CreateWizard from './create-wizard';
import { CreateFormFields } from './create-form-fields';
import { MEDIA_RULES } from './media-validation';
import { feeStrategies } from './strategy-picker';
import type { CreationDraftV2 } from './creation-storage';

beforeAll(() => {
  applySurfaceTestStyle();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

// Real wagmi, react-query and router contexts; the RPC is a closed local port.
const appRouter = adaptForAppRouterInstance(singletonRouter);
const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [chain], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });

const mounted: Array<{ root: Root; container: HTMLElement; queryClient: QueryClient }> = [];

function mount(node: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root.render(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <AppRouterContext.Provider value={appRouter}>
          <SearchParamsContext.Provider value={new URLSearchParams()}>
            {node}
          </SearchParamsContext.Provider>
        </AppRouterContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  mounted.push({ root, container, queryClient });
  return container;
}

afterEach(() => {
  for (const { root, container, queryClient } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
    queryClient.clear();
  }
  window.localStorage.clear();
});

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const classes = (node: Element | null | undefined) => (node?.getAttribute('class') ?? '').split(/\s+/);
const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
const radioNamed = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLElement>('[role="radio"]')].find(radio => radio.textContent?.trim() === name);

const draft: CreationDraftV2 = {
  draftId: 'layout', version: 2, creator: '0x1234567890abcdef1234567890abcdef12345678', chainId: 125,
  name: 'Science Inu', symbol: 'SCINU', description: 'A coin for science.', tags: [], socialLinks: [],
  uploadRefs: [], firstBuyRaw: '0', opticalSelection: 'standard', feeStrategy: 0, updatedAt: Date.now(),
};

function Fields({ initial, errors = {} }: { initial: CreationDraftV2; errors?: Record<string, string> }) {
  const [value, setValue] = React.useState(initial);
  const onEdit = React.useCallback(<K extends keyof CreationDraftV2>(key: K, next: CreationDraftV2[K]) => setValue(current => ({ ...current, [key]: next })), []);
  return <CreateFormFields draft={value} errors={errors} locked={false} onEdit={onEdit} registeredOpticals={[]} registry={{ state: 'ready' }} opticalReason={() => null} />;
}

describe('create page frame', () => {
  it('createPageFrameHasTitleQuietChainLinkAndOneCardPerSection', () => {
    const container = mount(<CreateWizard />);
    const h1 = container.querySelector('h1')!;
    expect(h1.textContent).toBe('Create new coin');
    expect(classes(h1)).toEqual(expect.arrayContaining(['text-md', 'font-semibold']));
    // The chain link is a quiet text link directly under the title.
    const link = h1.nextElementSibling as HTMLAnchorElement;
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/create/chain');
    expect(link.textContent).toContain('Launch a chain and token instead');
    // The image has no card of its own any more.
    expect(container.querySelector('#create-media-title')).toBeNull();
    const titles = ['create-details-title', 'create-settings-title', 'create-costs-title'].map(id => container.querySelector(`#${id}`)!);
    titles.forEach(title => expect(title).not.toBeNull());
    expect(follows(titles[0], titles[1]) && follows(titles[1], titles[2])).toBe(true);
    for (const title of titles) {
      expect(classes(title)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
      expect(classes(title)).not.toContain('uppercase');
      const section = title.closest('section')!;
      expect(section.getAttribute('aria-labelledby')).toBe(title.id);
      const muted = title.nextElementSibling!;
      expect(muted.tagName).toBe('P');
      expect(classes(muted)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
      // One card holds the whole section.
      const cards = [...section.querySelectorAll('[data-create-card]')];
      expect(cards).toHaveLength(1);
      expect(cards[0].parentElement).toBe(section);
      expect(classes(cards[0])).toEqual(expect.arrayContaining(['rounded-sm', 'bg-surface-1', 'p-4']));
    }
  });

  it('createImageTileIsOneRowInsideTheDetailsCard', () => {
    const container = mount(<CreateWizard />);
    const card = container.querySelector('#create-details-title')!.closest('section')!.querySelector('[data-create-card]')!;
    const media = card.querySelector('[data-create-media]')!;
    expect(media).not.toBeNull();
    // Image first, then name and ticker.
    expect(follows(media, card.querySelector('#create-name')!)).toBe(true);
    const tile = media.querySelector('[data-create-media-tile]')!;
    expect(classes(tile)).toEqual(expect.arrayContaining(['size-18', 'shrink-0']));
    expect(tile.querySelector('svg')).not.toBeNull();
    expect(media.querySelector('input[type="file"]#create-media')).not.toBeNull();
    const actions = [...media.querySelectorAll('button')].map(button => button.textContent?.trim());
    expect(actions).toEqual(expect.arrayContaining(['Select file']));
    expect(media.textContent).toContain(MEDIA_RULES.format);
    expect(media.textContent).toContain('or drag and drop it here');
  });

  it('createMainActionIsFilledWithTheAccentWhenSignedOut', () => {
    const container = mount(<CreateWizard />);
    const action = container.querySelector('[data-create-action] button')!;
    expect(classes(action)).toContain('bg-accent');
    expect(classes(action)).not.toContain('bg-surface-inverse');
    expect(classes(action)).toContain('disabled:bg-accent');
    expect(classes(action)).toContain('disabled:text-on-accent');
    // The fee line and the signed-out prompt keep their content.
    expect(container.textContent).toContain('You can fill in everything now. A wallet is only needed when you create.');
    expect(action.closest('section')!.textContent).toContain('Creation fee');
  });

  it('createPreviewFillsTheReferenceCardAndOpensFromARowOnPhones', () => {
    const container = mount(<CreateWizard />);
    const aside = container.querySelector('aside')!;
    expect(classes(aside)).toEqual(expect.arrayContaining(['hidden', 'lg:block']));
    const title = aside.querySelector('#create-preview-title')!;
    expect(classes(title)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
    const frame = aside.querySelector('[data-create-preview-frame]')!;
    expect(frame.getAttribute('data-create-preview-frame')).toBe('reference');
    expect(classes(frame)).toEqual(expect.arrayContaining(['items-center', 'justify-center']));
    expect(frame.textContent).toBe('A preview of how your coin will look');
    type(container.querySelector<HTMLInputElement>('#create-name')!, 'Science Inu');
    const filled = aside.querySelector('[data-create-preview-frame]')!;
    expect(filled.querySelector('article')?.textContent).toContain('Science Inu');
    // On a phone the preview is a collapsed row just above the action.
    const row = container.querySelector<HTMLElement>('#create-preview-row')!;
    expect(row).not.toBeNull();
    expect(classes(row.closest('details'))).toContain('lg:hidden');
    expect(follows(row, container.querySelector('[data-create-action]')!)).toBe(true);
    expect(row.getAttribute('aria-expanded')).toBe('false');
    act(() => row.click());
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('#create-preview-row-panel article')?.textContent).toContain('Science Inu');
    expect(container.querySelectorAll('#create-preview-title')).toHaveLength(1);
  });
});

describe('create choices are shown', () => {
  function show(initial = draft, errors: Record<string, string> = {}) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Fields initial={initial} errors={errors} />));
    mounted.push({ root, container, queryClient: new QueryClient() });
    return container;
  }

  it('createFieldsSitInTheDetailsCardWithLabelsAbove', () => {
    const host = show();
    const card = host.querySelector('#create-details-title')!.closest('section')!.querySelector('[data-create-card]')!;
    const row = card.querySelector('#create-name')!.closest('.grid')!;
    expect(classes(row)).toEqual(expect.arrayContaining(['sm:grid-cols-2', 'sm:gap-3']));
    expect(row.contains(card.querySelector('#create-symbol'))).toBe(true);
    for (const id of ['create-name', 'create-symbol', 'create-description']) {
      const label = card.querySelector(`label[for="${id}"]`)!;
      expect(follows(label, card.querySelector(`#${id}`)!)).toBe(true);
      expect(classes(label.parentElement)).toContain('gap-2');
    }
    // Social links stay one quiet row with an icon, the words and a chevron.
    const links = card.querySelector<HTMLElement>('#create-social-links')!;
    expect(links.textContent).toContain('Add social links');
    expect(links.querySelectorAll('svg').length).toBe(2);
    expect(links.getAttribute('aria-expanded')).toBe('false');
    expect(follows(card.querySelector('#create-description')!, links)).toBe(true);
    act(() => links.click());
    expect(host.querySelector('#create-link-x')).not.toBeNull();
  });

  it('createPairIsShownAsOneChosenOptionCard', () => {
    const host = show();
    expect(host.querySelector('summary#create-pair')).toBeNull();
    const group = host.querySelector('[role="radiogroup"][aria-labelledby="create-pair-label"]')!;
    expect(host.querySelector('#create-pair-label')?.textContent).toBe('Pair');
    const options = [...group.querySelectorAll('[role="radio"]')];
    expect(options).toHaveLength(1);
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(options[0].hasAttribute('data-create-option')).toBe(true);
    expect(classes(options[0])).toEqual(expect.arrayContaining(['min-h-control-height-md', 'rounded-sm']));
    expect(options[0].textContent).toContain('USDL');
    expect(options[0].querySelector('svg')).not.toBeNull();
    const note = host.querySelector(`#${group.getAttribute('aria-describedby')}`)!;
    expect(classes(note)).toContain('text-text-muted');
    expect(note.textContent).toContain('USDL');
  });

  it('createRewardsIsATwoWayChoiceWithMoreOptionsBelow', () => {
    const host = show();
    expect(host.querySelector('summary#create-rewards')).toBeNull();
    const group = host.querySelector<HTMLElement>('[role="radiogroup"][aria-labelledby="create-rewards-label"]')!;
    expect(host.querySelector('#create-rewards-label')?.textContent).toBe('Creator rewards');
    expect(group.hasAttribute('data-create-two-way')).toBe(true);
    expect(classes(group)).toEqual(expect.arrayContaining(['grid-cols-2', 'gap-2']));
    expect([...group.querySelectorAll('[role="radio"]')].map(radio => radio.textContent?.trim())).toEqual(['Creator', 'Holders']);
    const note = () => host.querySelector(`#${group.getAttribute('aria-describedby')}`)!.textContent ?? '';
    expect(note()).toContain(feeStrategies[0].summary);
    act(() => radioNamed(group, 'Holders')!.click());
    expect(radioNamed(group, 'Holders')!.getAttribute('aria-checked')).toBe('true');
    expect(note()).toContain(feeStrategies[1].summary);
    // Further options sit behind one quiet row under the choice.
    const more = host.querySelector<HTMLElement>('#create-rewards-more')!;
    expect(follows(group, more)).toBe(true);
    expect(more.textContent).toContain('More options');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(radioNamed(host, 'Burn')).toBeUndefined();
    act(() => more.click());
    act(() => radioNamed(host, 'Burn')!.click());
    act(() => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('false');
    // A chosen further option stays visible.
    expect(radioNamed(host, 'Burn')?.getAttribute('aria-checked')).toBe('true');
    expect(radioNamed(host, 'LP rewards')).toBeUndefined();
    expect(host.querySelectorAll('[role="radio"][aria-checked="true"]').length).toBe(3);
  });

  it('createInformationSitsInItsOwnCardAndRulesStayShown', () => {
    const host = show();
    const info = host.querySelector('[data-create-info]')!;
    expect(info).not.toBeNull();
    const icon = info.querySelector('[aria-hidden="true"]')!;
    expect(classes(icon)).toEqual(expect.arrayContaining(['size-9', 'rounded-pill']));
    expect(info.querySelector('.font-semibold')?.textContent).toContain('Creator rewards pass');
    expect(info.querySelector('.text-text-muted')).not.toBeNull();
    expect(host.querySelector('summary#create-rules')).toBeNull();
    expect(radioNamed(host, 'Standard') ?? [...host.querySelectorAll('[role="radio"]')].find(radio => radio.textContent?.includes('Standard'))).toBeTruthy();
    const order = ['#create-pair-label', '#create-rewards-label', '[data-create-info]', '#create-rules-label'].map(selector => host.querySelector(selector)!);
    order.forEach(node => expect(node).not.toBeNull());
    for (let index = 1; index < order.length; index += 1) expect(follows(order[index - 1], order[index])).toBe(true);
  });

  it('createChoiceMessagesShowUnderTheirChoices', () => {
    const host = show(draft, { feeStrategy: 'Pick where creator rewards go.', opticalSelection: 'Pick Standard to continue.' });
    const alerts = [...host.querySelectorAll('[role="alert"]')].map(alert => alert.textContent);
    expect(alerts).toEqual(expect.arrayContaining(['Pick where creator rewards go.', 'Pick Standard to continue.']));
    const rewardsAlert = [...host.querySelectorAll('[role="alert"]')].find(alert => alert.textContent === 'Pick where creator rewards go.')!;
    expect(follows(host.querySelector('#create-rewards-label')!, rewardsAlert)).toBe(true);
    expect(follows(rewardsAlert, host.querySelector('#create-rules-label')!)).toBe(true);
  });
});
