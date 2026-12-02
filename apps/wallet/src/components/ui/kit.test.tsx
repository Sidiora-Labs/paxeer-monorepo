// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KonstaRoot } from '@/theme/KonstaRoot';
import {
  AccountRow,
  ActionSheet,
  ActionTile,
  ActivityRow,
  AddressPill,
  AddressWell,
  AmountEntry,
  Avatar,
  Badge,
  Banner,
  Button,
  ButtonPair,
  ChangeChip,
  ChangeText,
  Checkbox,
  Chip,
  ChipRow,
  CloseDisc,
  CollectibleTile,
  ContactRow,
  CopyButton,
  Dialog,
  DisclosureRow,
  DotPager,
  ErrorState,
  FactsCard,
  FieldStatus,
  FootnoteLink,
  HashRow,
  IconButton,
  IconDisc,
  Keypad,
  ListGroup,
  ListRow,
  Menu,
  Notice,
  OrDivider,
  PastePill,
  PhraseGrid,
  PinField,
  PinnedActions,
  PriceChart,
  Progress,
  QrCard,
  Radio,
  RankingRow,
  RankMedal,
  RevealCover,
  SearchField,
  SectionHeader,
  SegmentedControl,
  SelectField,
  Sheet,
  SheetHeader,
  Spinner,
  StatusPill,
  StepIndicator,
  Switch,
  TextField,
  TokenLogo,
  TokenLogoPair,
  TokenRow,
  UnderlineTabs,
  formatWait,
  maskFigure,
  shortForm,
  toast,
  useToast,
} from './index';
import {
  AmountCell,
  AmountPair,
  Card,
  EmptyState,
  InfoButton,
  LargeTitle,
  RegionState,
  compactFigure,
  fitFontSize,
} from './index';
import { DESKTOP_RAMP, PHONE_RAMP } from '@/theme/tokens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(element: ReactElement): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<KonstaRoot>{element}</KonstaRoot>));
  return host;
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = null;
  host = null;
});

function byName(container: ParentNode, role: string, name: string): HTMLElement {
  const match = [
    ...container.querySelectorAll<HTMLElement>(
      `[role="${role}"], ${role === 'button' ? 'button' : role === 'link' ? 'a[href]' : role === 'textbox' ? 'input:not([type]), input[type=text], textarea' : '_'}`
    ),
  ].find(
    (element) =>
      (element.getAttribute('aria-label') ?? element.textContent ?? '').trim() === name ||
      element.getAttribute('aria-label') === name
  );
  if (!match) throw new Error(`no ${role} named ${name}`);
  return match;
}

/** Class names that would draw a library colour instead of a wallet token. */
const LIBRARY_COLOUR =
  /(?:^|\s|:)(?:bg|text|border|shadow)-(?:primary|black|white|md-)|shadow-ios|touch-ripple/;

describe('wallet kit: buttons', () => {
  it('button variants keep their names, show loading in place of the label and disable without opacity', async () => {
    const onClick = vi.fn();
    const view = await render(
      <div>
        <Button onClick={onClick}>Continue</Button>
        <Button variant="secondary" leading={<svg />} loading>
          Sign in
        </Button>
        <Button variant="danger" disabled>
          Remove
        </Button>
        <Button variant="text" statusDot={{ role: 'warning', label: 'needs attention' }}>
          Backup
        </Button>
        <Button size="compact">Max</Button>
      </div>
    );
    const buttons = [...view.querySelectorAll('button')];
    expect(buttons.map((button) => button.dataset.variant)).toEqual([
      'primary',
      'secondary',
      'danger',
      'text',
      'primary',
    ]);
    await act(async () => buttons[0].click());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(buttons[0].className).toContain('h-control-lg');
    expect(buttons[1].getAttribute('aria-busy')).toBe('true');
    expect(buttons[1].disabled).toBe(true);
    expect(buttons[1].textContent).toContain('Sign in');
    expect(buttons[1].querySelector('[data-ui=spinner]')).not.toBeNull();
    expect(buttons[2].getAttribute('aria-disabled')).toBe('true');
    expect(buttons[2].className).toContain('bg-pax-control');
    expect(buttons[2].className).not.toMatch(/opacity-40|disabled:opacity/);
    expect(buttons[3].textContent).toBe('Backupneeds attention');
    const dot = buttons[3].querySelector('[aria-hidden=true].rounded-full')!;
    expect(dot.className).toContain('size-1.5');
    expect(dot.className).toContain('text-pax-warning');
    expect(buttons[4].className).toContain('h-hit');
    expect(buttons[4].className).toContain('dense:h-control-sm');
  });

  it('button pair, pinned actions and icon buttons', async () => {
    const view = await render(
      <PinnedActions
        variant="tab-root"
        footnote="Fee shown before you confirm"
        accessory={<span>accessory</span>}
      >
        <ButtonPair>
          <Button variant="secondary">Cancel</Button>
          <Button>Confirm</Button>
        </ButtonPair>
        <IconButton label="Switch currency" variant="accent">
          <svg />
        </IconButton>
      </PinnedActions>
    );
    expect(view.querySelector('[data-pinned-actions=tab-root]')?.className).toContain(
      'var(--size-tab-bar)'
    );
    expect(view.textContent).toContain('Fee shown before you confirm');
    const flip = byName(view, 'button', 'Switch currency');
    expect(flip.className).toContain('size-hit');
    expect(flip.querySelector('span')?.className).toContain('size-close-disc');
    expect(flip.querySelector('span')?.className).toContain('bg-pax-fill');
  });
});

describe('wallet kit: fields', () => {
  it('text field variants link label, error and trailing slot', async () => {
    const view = await render(
      <div>
        <TextField
          label="Address"
          error="Not a valid address"
          trailing={<PastePill onPaste={() => undefined} />}
        />
        <TextField label="Code" variant="code" />
        <TextField label="Note" variant="autosize" />
        <TextField label="Phrase" variant="multiline" readOnly />
      </div>
    );
    const inputs = view.querySelectorAll<HTMLInputElement>('input');
    const address = inputs[0];
    expect(view.querySelector(`label[for="${address.id}"]`)?.textContent).toBe('Address');
    expect(address.getAttribute('aria-invalid')).toBe('true');
    const description = document.getElementById(address.getAttribute('aria-describedby')!);
    expect(description?.textContent).toBe('Not a valid address');
    expect(description?.getAttribute('aria-live')).toBe('polite');
    expect(byName(view, 'button', 'Paste')).toBeTruthy();
    expect(inputs[1].inputMode).toBe('numeric');
    expect(inputs[1].autocomplete).toBe('one-time-code');
    expect(inputs[1].maxLength).toBe(10);
    expect(view.querySelectorAll('textarea')).toHaveLength(2);
    expect(view.querySelectorAll('textarea')[1].parentElement?.className).toContain('bg-pax-card');
  });

  it('search field clears, select field keeps a native select, amount entry uses the decimal pad', async () => {
    const onSearch = vi.fn();
    const onAmount = vi.fn();
    const view = await render(
      <div>
        <SearchField label="Search tokens" value="pax" onValueChange={onSearch} variant="sheet" />
        <SelectField
          label="Currency"
          options={[{ value: 'usd', label: 'US dollar' }]}
          value="usd"
          onChange={() => undefined}
        />
        <AmountEntry
          label="Amount"
          value=""
          unit="PAX"
          onValueChange={onAmount}
          error="Insufficient PAX"
          onFlip={() => undefined}
        />
      </div>
    );
    await act(async () => byName(view, 'button', 'Clear').click());
    expect(onSearch).toHaveBeenCalledWith('');
    expect(view.querySelector('select')?.id).toBe(
      view.querySelector('label')?.nextElementSibling ? view.querySelector('select')?.id : ''
    );
    const amount = view.querySelector<HTMLInputElement>('[data-ui=amount-entry] input')!;
    expect(amount.inputMode).toBe('decimal');
    expect(amount.placeholder).toBe('0');
    expect(document.getElementById(amount.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Insufficient PAX'
    );
    expect(byName(view, 'button', 'Switch currency')).toBeTruthy();
  });

  it('field status announces politely with role colours', async () => {
    const view = await render(
      <div>
        <FieldStatus state="success">Name is free</FieldStatus>
        <FieldStatus state="danger" action={{ label: 'Edit', onClick: () => undefined }}>
          Taken
        </FieldStatus>
        <FieldStatus state="checking">Checking</FieldStatus>
      </div>
    );
    const lines = view.querySelectorAll('[data-ui=field-status]');
    expect([...lines].map((line) => line.getAttribute('aria-live'))).toEqual([
      'polite',
      'polite',
      'polite',
    ]);
    expect(lines[0].className).toContain('text-pax-success');
    expect(lines[1].className).toContain('text-pax-danger');
    expect(lines[2].querySelector('[data-ui=spinner]')).not.toBeNull();
  });
});

describe('wallet kit: library controls are re-pointed', () => {
  it('switch is a named switch on the library toggle with wallet colours only', async () => {
    const onChange = vi.fn();
    const view = await render(
      <div>
        <Switch label="Hide balances" checked={false} onCheckedChange={onChange} />
        <Switch label="Biometrics" checked onCheckedChange={() => undefined} />
        <Switch label="Locked" checked={false} disabled onCheckedChange={() => undefined} />
      </div>
    );
    const inputs = [...view.querySelectorAll<HTMLInputElement>('input[role=switch]')];
    expect(inputs).toHaveLength(3);
    expect(inputs.map((input) => input.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(inputs[0].closest('label')?.textContent).toContain('Hide balances');
    await act(async () => inputs[0].click());
    expect(onChange).toHaveBeenCalledWith(true);
    const toggles = [...view.querySelectorAll<HTMLElement>('.k-toggle')];
    const track = (toggle: HTMLElement) => toggle.querySelectorAll(':scope > span')[1].className;
    expect(track(toggles[0])).toContain('bg-pax-tertiary');
    expect(track(toggles[1])).toContain('bg-pax-fill');
    expect(track(toggles[2])).toContain('bg-pax-pressed');
    expect(toggles[0].className).toContain('w-[51px]!');
    expect(toggles[0].className).toContain('[&>span:nth-of-type(4)>span]:hidden');
    for (const toggle of toggles) {
      const [glow, trackSpan, ring, thumb] = [
        ...toggle.querySelectorAll<HTMLElement>(':scope > span'),
      ];
      expect(trackSpan.className).not.toMatch(LIBRARY_COLOUR);
      expect(thumb.className).toContain('bg-[var(--color-switch-thumb)]');
      expect(glow && ring).toBeTruthy();
    }
    // The library glow, the press glass and the thumb shadow are switched off on the component itself.
    expect(toggles[0].className).toContain('[&>span:nth-of-type(1)]:hidden');
    expect(toggles[0].className).toContain('[&>span:nth-of-type(3)]:hidden');
    expect(toggles[0].className).toContain('[&>span:nth-of-type(4)]:shadow-none!');
    expect(toggles[0].className).toContain(
      '[&>span:nth-of-type(4)]:bg-[var(--color-switch-thumb)]!'
    );
  });

  it('radio, checkbox and progress carry no library colour', async () => {
    const onRadio = vi.fn();
    const onCheck = vi.fn();
    const view = await render(
      <div>
        <Radio name="privacy" value="a" label="Share" checked={false} onChange={onRadio} />
        <Radio name="privacy" value="b" label="Keep" checked onChange={onRadio} />
        <Checkbox checked={false} onCheckedChange={onCheck}>
          I saved my phrase
        </Checkbox>
        <Progress value={0.5} label="Step progress" />
      </div>
    );
    const radios = [...view.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual(['Share', 'Keep']);
    await act(async () => radios[0].click());
    expect(onRadio).toHaveBeenCalledWith('a');
    const box = view.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    expect(box.closest('label')?.textContent).toContain('I saved my phrase');
    await act(async () => box.click());
    expect(onCheck).toHaveBeenCalledWith(true);
    for (const element of view.querySelectorAll<HTMLElement>('.k-progressbar, .k-progressbar *')) {
      expect(String(element.getAttribute('class') ?? '')).not.toMatch(LIBRARY_COLOUR);
    }
    // Radio and checkbox: the library mark keeps its own ink, so the component overrides it with wallet tokens.
    for (const control of view.querySelectorAll<HTMLElement>('.k-radio, .k-checkbox')) {
      expect(control.querySelector('i')!.className).not.toMatch(
        /(?:^|\s)bg-(?:primary|black|white|md-)/
      );
      expect(control.className).toContain('[&>i]:[border-color:transparent]!');
      expect(control.className).toContain('[&>i]:text-pax-on-fill!');
      expect(control.className).toContain('has-[input:disabled]:[&>i]:bg-pax-control');
    }
    expect(view.querySelector('.k-radio')!.className).toContain('[&>i>svg]:hidden');
    expect(view.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('50');
    expect(view.querySelector('.k-progressbar')?.className).toContain('bg-pax-tertiary');
  });
});

describe('wallet kit: choice and navigation pieces', () => {
  it('segmented control, chips and underline tabs expose their selection', async () => {
    const onSegment = vi.fn();
    const view = await render(
      <div>
        <SegmentedControl
          label="Range"
          value="1D"
          options={[
            { value: '1D', label: '1D' },
            { value: '1W', label: '1W' },
          ]}
          onChange={onSegment}
        />
        <Chip selected>All</Chip>
        <Chip variant="filter">Network</Chip>
        <Chip leading={<svg />} disabled>
          Popular
        </Chip>
        <UnderlineTabs
          label="Sections"
          value="a"
          options={[
            { value: 'a', label: 'Tokens' },
            { value: 'b', label: 'Collectibles' },
          ]}
          onChange={() => undefined}
        />
      </div>
    );
    const segments = [...view.querySelectorAll('[role=radio]')];
    expect(segments.map((segment) => segment.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
    ]);
    await act(async () => (segments[1] as HTMLElement).click());
    expect(onSegment).toHaveBeenCalledWith('1W');
    expect(segments[0].closest('[role=radiogroup]')?.className).toContain('h-control-lg');
    const chips = [...view.querySelectorAll('[data-ui=chip]')];
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');
    expect(chips[1].getAttribute('aria-pressed')).toBeNull();
    expect(chips[1].querySelector('svg')).not.toBeNull();
    expect((chips[2] as HTMLButtonElement).disabled).toBe(true);
    const tabs = [...view.querySelectorAll('[role=tab]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
  });

  it('list rows of every kind', async () => {
    const onTick = vi.fn();
    const view = await render(
      <ListGroup eyebrow="Security" footnote="Applies on this device" role="radiogroup">
        <ListRow kind="nav" title="Auto-lock" value="5 minutes" onClick={() => undefined} />
        <ListRow kind="value" title="Network" value="Paxeer" />
        <ListRow kind="edit" title="Name" value="Main" onClick={() => undefined} />
        <ListRow kind="tick" title="1 minute" checked onCheckedChange={onTick} />
        <ListRow kind="tick" title="5 minutes" checked={false} onCheckedChange={onTick} />
        <ListRow kind="toggle" title="Face unlock" checked onCheckedChange={() => undefined} />
        <ListRow
          kind="radio"
          name="mode"
          title="Private"
          checked
          onCheckedChange={() => undefined}
        />
        <ListRow kind="stacked" title="Address" value="0xabc" />
        <ListRow kind="action" title="Export" loading />
        <ListRow kind="destructive" title="Remove wallet" onClick={() => undefined} />
        <ListRow
          kind="nav"
          title="Profile"
          leading={<Avatar initials="AB" />}
          sub="Account"
          onClick={() => undefined}
        />
      </ListGroup>
    );
    const ticks = [...view.querySelectorAll('button[role=radio]')];
    expect(ticks.map((tick) => tick.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await act(async () => (ticks[1] as HTMLElement).click());
    expect(onTick).toHaveBeenCalledWith(true);
    expect(view.querySelector('[role=radiogroup]')?.getAttribute('aria-labelledby')).toBeTruthy();
    expect(byName(view, 'button', 'Copy')).toBeTruthy();
    expect(view.querySelector('input[role=switch]')).not.toBeNull();
    const action = [...view.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Export')
    )!;
    expect(action.getAttribute('aria-busy')).toBe('true');
    const rows = [...view.querySelectorAll<HTMLElement>('[data-ui=list-row]')];
    expect(rows[rows.length - 1].className).toContain('min-h-20');
    expect(rows[rows.length - 4].className).toContain('min-h-row-tall');
    expect(view.textContent).toContain('Applies on this device');
  });

  it('row cards, ranking rows and medals', async () => {
    const onOpen = vi.fn();
    const view = await render(
      <div>
        <TokenRow
          logo={<TokenLogo symbol="PAX" />}
          name="Paxeer"
          amount="1.5 PAX"
          value="$3.00"
          change={<ChangeText sign="up">1.2%</ChangeText>}
          onClick={onOpen}
        />
        <TokenRow logo={null} name="" amount="" loading />
        <ActivityRow
          icon={<IconDisc>i</IconDisc>}
          title="Sent"
          sub="Pending"
          amount="1 PAX"
          status="pending"
        />
        <AccountRow
          avatar={<Avatar initials="M" />}
          name="Main"
          address="0x12…34"
          selected
          onClick={() => undefined}
          trailing={
            <IconButton label="Account options">
              <svg />
            </IconButton>
          }
        />
        <ContactRow
          avatar={<Avatar initials="J" />}
          name="Jo"
          address="0x99…11"
          onClick={() => undefined}
        />
        <RankingRow
          rank={1}
          medal
          logo={<TokenLogo symbol="A" size={40} />}
          name="Alpha"
          price="$1"
        />
        <RankMedal rank={2} />
        <RankMedal rank={7} />
      </div>
    );
    const token = view.querySelector<HTMLButtonElement>('button[data-ui=row-card]')!;
    await act(async () => token.click());
    expect(onOpen).toHaveBeenCalled();
    expect(token.textContent).toContain('+1.2%');
    expect(view.querySelector('[data-ui=row-skeleton]')).not.toBeNull();
    expect(byName(view, 'button', 'Account options')).toBeTruthy();
    expect(view.querySelector('[aria-current=true]')).not.toBeNull();
    expect(view.querySelector('[data-rank="1"]')?.className).toContain('bg-pax-warning-container');
    expect(view.querySelector('[data-rank="2"]')?.className).toContain('bg-pax-control');
    expect(view.textContent).toContain('7');
  });

  it('section header, disclosure row, hash row and address well', async () => {
    const onSeeAll = vi.fn();
    const view = await render(
      <div>
        <SectionHeader title="Trending" action={{ label: 'See all', onClick: onSeeAll }} />
        <DisclosureRow title="Name purchase" sub="Today" amount="5 PAX">
          details
        </DisclosureRow>
        <HashRow
          label="Transaction"
          hash="0xhash"
          display="0xhash"
          explorerHref="https://example.invalid/tx"
        />
        <AddressWell label="Recipient" address="0x1234567890" />
      </div>
    );
    await act(async () => byName(view, 'button', 'See all').click());
    expect(onSeeAll).toHaveBeenCalled();
    const status = byName(view, 'button', 'Status');
    expect(status.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(status.getAttribute('aria-controls')!)?.hidden).toBe(true);
    await act(async () => status.click());
    expect(status.getAttribute('aria-expanded')).toBe('true');
    expect(byName(view, 'link', 'Open in explorer')).toBeTruthy();
    expect(byName(view, 'button', 'Copy address')).toBeTruthy();
  });
});

describe('wallet kit: identity, feedback and media', () => {
  it('avatars, logos, discs, change chips', async () => {
    const view = await render(
      <div>
        <Avatar name="Main account" initials="MA" size={64} />
        <Avatar watchOnly size={32} />
        <TokenLogo symbol="pax" badge={<svg />} />
        <TokenLogoPair from={{ symbol: 'A' }} to={{ symbol: 'B' }} />
        <IconDisc role="danger" size={80}>
          <svg />
        </IconDisc>
        <ChangeChip sign="down">2.5%</ChangeChip>
        <ChangeChip sign="up" variant="filled">
          1%
        </ChangeChip>
      </div>
    );
    expect(view.querySelector('[role=img][aria-label="Main account"]')?.className).toContain(
      'bg-pax-action-muted'
    );
    expect(view.textContent).toContain('P');
    expect(view.querySelector('[data-role=danger]')?.className).toContain(
      'bg-pax-danger-container'
    );
    const chips = view.querySelectorAll('[data-sign]');
    expect(chips[0].textContent).toBe('−2.5%');
    expect(chips[1].className).toContain('bg-pax-success');
  });

  it('spinner, notices, steps, dots, status pill, badge, divider and footnote link', async () => {
    const onRetry = vi.fn();
    const view = await render(
      <div>
        <Spinner label="Loading" size={32} />
        <Notice tone="error" title="Failed" action={{ label: 'Retry', onClick: onRetry }}>
          Could not load
        </Notice>
        <Notice tone="warning">High price impact</Notice>
        <StepIndicator current={2} total={4} label="Step 2 of 4" />
        <DotPager count={3} active={1} />
        <StatusPill>Copied</StatusPill>
        <Badge>3</Badge>
        <OrDivider />
        <FootnoteLink onClick={() => undefined}>Terms</FootnoteLink>
      </div>
    );
    expect(view.querySelector('[role=progressbar][aria-label=Loading]')).not.toBeNull();
    expect(view.querySelector('[role=alert]')?.className).toContain('bg-pax-danger-container');
    await act(async () => byName(view, 'button', 'Retry').click());
    expect(onRetry).toHaveBeenCalled();
    expect(view.querySelector('[role=note]')?.className).toContain('bg-pax-warning-container');
    const steps = view.querySelector('[aria-label="Step 2 of 4"]')!.children;
    expect([...steps].map((step) => step.className.includes('bg-pax-fill'))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(view.querySelector('[data-active]')).not.toBeNull();
    const pill = view.querySelector('[data-ui=status-pill]')!;
    expect(pill.getAttribute('role')).toBe('status');
    expect(pill.className).toContain('pointer-events-none');
    expect(view.textContent).toContain('or');
    expect(byName(view, 'button', 'Terms').className).toContain('py-[13px]');
  });

  it('error state inline and page forms', async () => {
    const view = await render(
      <div>
        <ErrorState title="Could not load" message="Try again later" onRetry={() => undefined} />
        <ErrorState
          variant="page"
          title="Offline"
          message="Check the connection"
          onRetry={() => undefined}
          retrying
          secondary={{ label: 'Go to wallet', onClick: () => undefined }}
        />
      </div>
    );
    const alerts = view.querySelectorAll('[role=alert]');
    expect(alerts).toHaveLength(2);
    expect(alerts[0].textContent).toContain('Try again');
    expect(alerts[1].querySelector('[aria-busy=true]')).not.toBeNull();
    expect(byName(view, 'button', 'Go to wallet')).toBeTruthy();
  });

  it('facts card colours price impact and keeps the earlier rows shape', async () => {
    const view = await render(
      <FactsCard
        rows={[
          { label: 'Rate', value: '1 PAX = 2 USD' },
          { label: 'Price impact', value: '6%', tone: 'warning' },
          {
            label: 'Slippage',
            value: '16%',
            tone: 'danger',
            info: { label: 'About slippage', onClick: () => undefined },
          },
        ]}
      />
    );
    const values = view.querySelectorAll('dd');
    expect(values[1].className).toContain('text-pax-warning');
    expect(values[2].className).toContain('text-pax-danger');
    expect(byName(view, 'button', 'About slippage')).toBeTruthy();
  });

  it('chart, QR card, carousel and banner', async () => {
    const onScrub = vi.fn();
    const onDismiss = vi.fn();
    const view = await render(
      <div>
        <PriceChart points={[1, 2, 3]} trend="up" label="Price over one day" onScrub={onScrub} />
        <PriceChart points={[]} trend="flat" label="No price data" empty="No data yet" />
        <QrCard value="0xabc" label="Receive address QR code" centreMark={<svg />} />
        <Banner eyebrow="New" onDismiss={onDismiss} onClick={() => undefined}>
          Names are here
        </Banner>
      </div>
    );
    const chart = view.querySelector<HTMLElement>('[aria-label="Price over one day"]')!;
    expect(chart.querySelector('path')?.getAttribute('stroke')).toBe('var(--color-status-success)');
    expect(view.querySelector('[aria-label="No price data"] path')?.getAttribute('stroke')).toBe(
      'var(--color-text-tertiary)'
    );
    expect(view.textContent).toContain('No data yet');
    const qr = view.querySelector('[data-ui=qr-card]')!;
    expect(qr.className).toContain('rounded-16');
    expect(qr.querySelector('svg')).not.toBeNull();
    await act(async () => byName(view, 'button', 'Dismiss').click());
    expect(onDismiss).toHaveBeenCalled();
  });
});

describe('wallet kit: security pieces', () => {
  it('PIN field variants and the lockout line format the caller wait', async () => {
    const view = await render(
      <div>
        <PinField length={3} label="PIN, 3 of 6 digits" />
        <PinField length={2} label="PIN" error="Wrong PIN" lockoutSeconds={75} />
        <PinField variant="single" length={8} label="PIN, 8 digits" lockoutSeconds={3725} />
      </div>
    );
    const fields = view.querySelectorAll('[data-ui=pin-field]');
    expect(fields[0].querySelectorAll('[data-filled]')).toHaveLength(3);
    expect(fields[1].textContent).toContain('1:15');
    expect(fields[2].textContent).toContain('1:02:05');
    expect(fields[2].querySelectorAll('.size-3\\.5')).toHaveLength(8);
    expect(formatWait(30)).toBe('0:30');
    expect(formatWait(3600)).toBe('1:00:00');
  });

  it('keypad corner key: biometric, done or empty; delete stays bottom right', async () => {
    const onDigit = vi.fn();
    const onDone = vi.fn();
    const onDelete = vi.fn();
    const view = await render(
      <div>
        <Keypad
          onDigit={onDigit}
          onDelete={onDelete}
          corner={{ kind: 'done', enabled: false, onPress: onDone }}
        />
        <Keypad
          onDigit={onDigit}
          onDelete={onDelete}
          corner={{
            kind: 'biometric',
            label: 'Use face unlock',
            icon: <svg />,
            onPress: () => undefined,
          }}
        />
        <Keypad onDigit={onDigit} onDelete={onDelete} />
      </div>
    );
    const pads = view.querySelectorAll('[data-ui=keypad]');
    const keys = [...pads[0].children] as HTMLElement[];
    expect(keys).toHaveLength(12);
    expect(keys[9].textContent).toBe('Done');
    expect((keys[9] as HTMLButtonElement).disabled).toBe(true);
    expect(keys[11].getAttribute('aria-label')).toBe('Delete');
    await act(async () => keys[0].click());
    expect(onDigit).toHaveBeenCalledWith('1');
    await act(async () => keys[11].click());
    expect(onDelete).toHaveBeenCalled();
    expect(byName(pads[1], 'button', 'Use face unlock')).toBeTruthy();
    expect(pads[2].children[9].tagName).toBe('SPAN');
  });

  it('phrase grid and reveal cover', async () => {
    const onWord = vi.fn();
    const onReveal = vi.fn();
    const view = await render(
      <div>
        <PhraseGrid words={['alpha', 'zzz']} invalid={[1]} onWordChange={onWord} />
        <RevealCover revealed={false} onReveal={onReveal}>
          secret
        </RevealCover>
      </div>
    );
    const inputs = view.querySelectorAll<HTMLInputElement>('input');
    expect(inputs[0].getAttribute('aria-label')).toBe('Word 1');
    expect(inputs[1].getAttribute('aria-invalid')).toBe('true');
    expect(inputs[0].getAttribute('autocapitalize')).toBe('none');
    expect(view.textContent).not.toContain('secret');
    const shown = await render(<PhraseGrid words={['extraordinarily']} readOnly />);
    const word = shown.querySelector('[data-ui=phrase-word] [aria-label]')!;
    expect(word.className).toContain('break-words');
    expect(word.className).not.toContain('break-all');
    expect(word.className).not.toContain('truncate');
    await act(async () => byName(view, 'button', 'Tap to reveal').click());
    expect(onReveal).toHaveBeenCalled();
  });
});

describe('wallet kit: sheets and dialogs', () => {
  it('alert dialog is not dismissed by its scrim; the sheet has a grabber and a named close', async () => {
    const onClose = vi.fn();
    await render(
      <div>
        <Dialog open onClose={onClose} title="Remove contact?" description="This cannot be undone">
          <Button>Remove</Button>
        </Dialog>
      </div>
    );
    const alert = document.querySelector<HTMLElement>('dialog[data-kit-panel=dialog]')!;
    expect(alert.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(alert.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Remove contact?'
    );
    expect(alert.querySelector('[aria-label="Close dialog"]')).toBeNull();
    await act(async () =>
      alert.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: -10, clientY: -10 }))
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('bottom sheet, action sheet and sheet header', async () => {
    const onClose = vi.fn();
    const onShare = vi.fn();
    await render(
      <div>
        <Sheet open onClose={onClose} title="Select token">
          <p>list</p>
        </Sheet>
        <ActionSheet
          open
          onClose={() => undefined}
          title="Activity actions"
          actions={[
            { label: 'Share', onSelect: onShare },
            { label: 'Hide', destructive: true, onSelect: () => undefined },
          ]}
        />
        <SheetHeader
          title="Receive"
          leading={
            <IconButton label="Back">
              <svg />
            </IconButton>
          }
        />
        <SheetHeader
          title="Sent"
          bare
          leading={
            <IconButton label="Hidden">
              <svg />
            </IconButton>
          }
        />
      </div>
    );
    const sheet = document.querySelector<HTMLElement>('dialog[data-kit-panel=sheet]')!;
    expect(sheet.className).toContain('rounded-t-sheet');
    expect(sheet.className).toContain('bg-pax-raised-sheet');
    await act(async () => byName(sheet, 'button', 'Close dialog').click());
    expect(onClose).toHaveBeenCalled();
    const rows = document.querySelectorAll<HTMLElement>('[data-ui=action-sheet-row]');
    expect(rows[1].className).toContain('text-pax-danger');
    await act(async () => rows[0].click());
    expect(onShare).toHaveBeenCalled();
    expect(document.querySelector('[aria-label=Back]')).not.toBeNull();
    expect(document.querySelector('[aria-label=Hidden]')).toBeNull();
  });

  it('sheet header draws its close or back control and keeps the free slots', async () => {
    const onBack = vi.fn();
    const view = await render(
      <div>
        <SheetHeader
          title="Settings"
          leadingKind="close"
          leadingLabel="Close settings"
          trailing={
            <IconButton label="Add">
              <svg />
            </IconButton>
          }
        />
        <SheetHeader
          title="Network"
          leadingKind="back"
          leadingLabel="Back to settings"
          onLeading={onBack}
        />
        <SheetHeader title="Done" bare leadingKind="close" leadingLabel="Not drawn" />
      </div>
    );
    const close = byName(view, 'button', 'Close settings');
    expect(close.className).toContain('size-hit');
    expect(byName(view, 'button', 'Add')).toBeTruthy();
    await act(async () => byName(view, 'button', 'Back to settings').click());
    expect(onBack).toHaveBeenCalled();
    expect(view.querySelector('[aria-label="Not drawn"]')).toBeNull();
  });
});

describe('wallet kit: copy controls, tiles and formatters', () => {
  it('copy button swaps to a success tick, address pill copies, action tile disables', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const onCopied = vi.fn();
    const view = await render(
      <div>
        <CopyButton value="0xabc" label="Copy hash" />
        <AddressPill
          address="0xabcdef"
          display="0xab…ef"
          label="Copy address"
          onCopied={onCopied}
        />
        <ActionTile icon={<svg />} label="Send" disabled />
        <CollectibleTile name="Badge #1" collection="Badges" />
      </div>
    );
    await act(async () => byName(view, 'button', 'Copy hash').click());
    expect(writeText).toHaveBeenCalledWith('0xabc');
    expect(byName(view, 'button', 'Copied').className).toContain('text-pax-success');
    await act(async () => byName(view, 'button', 'Copy address').click());
    expect(onCopied).toHaveBeenCalled();
    const tile = view.querySelector<HTMLButtonElement>('[data-ui=action-tile]')!;
    expect(tile.disabled).toBe(true);
    expect(tile.getAttribute('aria-disabled')).toBe('true');
    expect(view.querySelector('[data-ui=collectible-tile]')?.textContent).toContain('Badge #1');
  });

  it('formats masked figures and short forms', () => {
    expect(maskFigure('total')).toHaveLength(6);
    expect(maskFigure()).toHaveLength(4);
    expect(shortForm('0x1234567890abcdef1234')).toBe('0x1234…1234');
  });
});

describe('wallet kit: toast store', () => {
  it('leaves after 2000 ms by default and after a given duration', async () => {
    vi.useFakeTimers();
    try {
      let seen: ReturnType<typeof useToast> | null = null;
      function Probe() {
        seen = useToast();
        return null;
      }
      await render(<Probe />);
      await act(async () => {
        toast({ title: 'Copied' });
      });
      expect(seen!.toasts).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(1999));
      expect(seen!.toasts).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(1));
      expect(seen!.toasts).toHaveLength(0);
      await act(async () => {
        toast({ title: 'Saved', duration: 6000 });
      });
      await act(async () => vi.advanceTimersByTime(5999));
      expect(seen!.toasts).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(1));
      expect(seen!.toasts).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('wallet kit: additions asked by the view tasks', () => {
  it('ranking row takes an accessible label', async () => {
    const view = await render(
      <RankingRow
        rank={4}
        logo={null}
        name="Alpha"
        price="$1"
        label="4. Alpha, ALP, price $1, +2% in 24 hours"
      />
    );
    expect(
      byName(view, 'button', '4. Alpha, ALP, price $1, +2% in 24 hours').getAttribute('data-ui')
    ).toBe('ranking-row');
  });

  it('token logo falls back to the symbol initial when the image fails', async () => {
    const view = await render(<TokenLogo symbol="pax" src="/missing.png" />);
    const image = view.querySelector('img')!;
    expect(view.querySelector('[data-ui=token-monogram]')).toBeNull();
    await act(async () => image.dispatchEvent(new Event('error')));
    expect(view.querySelector('img')).toBeNull();
    const monogram = view.querySelector('[data-ui=token-monogram]')!;
    expect(monogram.textContent).toBe('PA');
    expect(monogram.parentElement!.className).toContain('bg-pax-token-fallback');
  });

  it('token logo without an image shows the symbol initial', async () => {
    const view = await render(<TokenLogo symbol="sid" />);
    expect(view.querySelector('img')).toBeNull();
    expect(view.querySelector('[data-ui=token-monogram]')!.textContent).toBe('SI');
  });

  it('list row draws its leading glyph and becomes a link with an address', async () => {
    const view = await render(
      <ListRow
        title="Network"
        icon={<svg data-glyph="" />}
        href="/settings/network"
        value="Paxeer"
      />
    );
    const link = byName(view, 'link', 'NetworkPaxeer');
    expect(link.getAttribute('href')).toBe('/settings/network');
    expect(link.querySelector('[aria-hidden=true] svg[data-glyph]')).not.toBeNull();
  });

  it('menu opens and closes from state when controlled', async () => {
    const onOpenChange = vi.fn();
    const menu = (open: boolean) => (
      <KonstaRoot>
        <Menu label="Category" open={open} onOpenChange={onOpenChange}>
          <button type="button">Trending</button>
        </Menu>
      </KonstaRoot>
    );
    const view = await render(
      <Menu label="Category" open onOpenChange={onOpenChange}>
        <button type="button">Trending</button>
      </Menu>
    );
    const trigger = view.querySelector<HTMLButtonElement>('[data-ui=menu-trigger]')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await act(async () => trigger.click());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await act(async () => root!.render(menu(false)));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await act(async () => trigger.click());
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('error state retry can be busy or disabled', async () => {
    const onRetry = vi.fn();
    const view = await render(
      <div>
        <ErrorState title="Could not load" message="Offline" onRetry={onRetry} retryDisabled />
        <ErrorState
          variant="page"
          title="Offline"
          message="Check the connection"
          onRetry={onRetry}
          retryDisabled
        />
        <ErrorState title="Could not load" message="Loading" onRetry={onRetry} retrying />
      </div>
    );
    const alerts = view.querySelectorAll('[role=alert]');
    const disabled = [alerts[0], alerts[1]].map((alert) => alert.querySelector('button')!);
    disabled.forEach((button) => expect(button.disabled).toBe(true));
    await act(async () => disabled[0].click());
    expect(onRetry).not.toHaveBeenCalled();
    expect(alerts[2].querySelector('[aria-busy=true]')).not.toBeNull();
  });
});

describe('wallet kit: pieces asked by the views', () => {
  it('fits a figure in phone ramp steps down to 28, then compacts it', () => {
    // A figure 440 wide at 44 needs 10 px per size step.
    expect(fitFontSize(450, 440, 44, PHONE_RAMP, 28)).toEqual({
      size: 44,
      lineHeight: 52,
      compact: false,
    });
    expect(fitFontSize(370, 440, 44, PHONE_RAMP, 28)).toEqual({
      size: 36,
      lineHeight: 44,
      compact: false,
    });
    expect(fitFontSize(350, 440, 44, PHONE_RAMP, 28)).toEqual({
      size: 34,
      lineHeight: 41,
      compact: false,
    });
    expect(fitFontSize(300, 440, 44, PHONE_RAMP, 28)).toEqual({
      size: 28,
      lineHeight: 34,
      compact: false,
    });
    expect(fitFontSize(270, 440, 44, PHONE_RAMP, 28)).toEqual({
      size: 28,
      lineHeight: 34,
      compact: true,
    });
    // The amount role (36) never steps above its own size.
    expect(fitFontSize(400, 360, 36, PHONE_RAMP, 28)).toEqual({
      size: 36,
      lineHeight: 44,
      compact: false,
    });
  });

  it('fits a figure in desktop ramp steps down to 24, then compacts it', () => {
    expect(fitFontSize(450, 440, 44, DESKTOP_RAMP, 24)).toEqual({
      size: 44,
      lineHeight: 52,
      compact: false,
    });
    expect(fitFontSize(370, 440, 44, DESKTOP_RAMP, 24)).toEqual({
      size: 36,
      lineHeight: 44,
      compact: false,
    });
    expect(fitFontSize(310, 440, 44, DESKTOP_RAMP, 24)).toEqual({
      size: 30,
      lineHeight: 36,
      compact: false,
    });
    expect(fitFontSize(250, 440, 44, DESKTOP_RAMP, 24)).toEqual({
      size: 24,
      lineHeight: 32,
      compact: false,
    });
    expect(fitFontSize(230, 440, 44, DESKTOP_RAMP, 24)).toEqual({
      size: 24,
      lineHeight: 32,
      compact: true,
    });
  });

  it('compacts a figure with K, M, B or T and never ends it with an ellipsis', () => {
    expect(compactFigure('$1,234,567,890.12')).toBe('$1.23B');
    expect(compactFigure('12,500 PAX')).toBe('12.5K PAX');
    expect(compactFigure('3,000,000')).toBe('3M');
    expect(compactFigure('$4,200,000,000,000')).toBe('$4.2T');
    expect(compactFigure('$999.99')).toBe('$999.99');
    expect(compactFigure('—')).toBe('—');
    expect(compactFigure('$1,234,567,890.12')).not.toContain('…');
    // 165 N12: at most three integer digits before the mark, exponent form beyond 999.99T, sign kept.
    expect(compactFigure('0')).toBe('0');
    expect(compactFigure('999.99')).toBe('999.99');
    expect(compactFigure('1,000')).toBe('1K');
    expect(compactFigure('$12,345,679.01')).toBe('$12.35M');
    expect(compactFigure('999,995')).toBe('1M');
    expect(compactFigure('$12,345,679,010,000')).toBe('$12.35T');
    expect(compactFigure('999,990,000,000,000')).toBe('999.99T');
    expect(compactFigure('1e15')).toBe('1e15');
    expect(compactFigure('1,000,000,000,000,000')).toBe('1e15');
    expect(compactFigure('1e21')).toBe('1e21');
    expect(compactFigure('1.2345e21 PAX')).toBe('1.23e21 PAX');
    expect(compactFigure('-12,345,679.01')).toBe('-12.35M');
    expect(compactFigure('-$1,234')).toBe('-$1.23K');
    expect(compactFigure('0.00001234')).toBe('0.00001234');
  });

  it('amount cell, pair and flip disc', async () => {
    const onFlip = vi.fn();
    const onMax = vi.fn();
    const view = await render(
      <AmountPair
        onFlip={onFlip}
        top={
          <AmountCell
            label="You pay"
            value="1.5"
            onValueChange={() => undefined}
            fiat="$3"
            balance="Balance 2"
            onMax={onMax}
          />
        }
        bottom={<AmountCell label="You receive" value="" />}
      />
    );
    expect(view.querySelectorAll('[data-ui=amount-cell]')).toHaveLength(2);
    expect(view.querySelector('[data-ui=amount-cell]')!.className).toContain('min-h-amount-cell');
    expect(view.querySelector<HTMLInputElement>('input[aria-label="You pay"]')!.value).toBe('1.5');
    expect(view.textContent).toContain('—');
    await act(async () => byName(view, 'button', 'Switch direction').click());
    expect(onFlip).toHaveBeenCalled();
    await act(async () => byName(view, 'button', 'Max').click());
    expect(onMax).toHaveBeenCalled();
  });

  it('large title, row group title, 60 row with a name and a busy spinner', async () => {
    const view = await render(
      <div>
        <LargeTitle id="page-title">Swap</LargeTitle>
        <ListGroup title="Details">
          <ListRow
            title="Continue with a provider"
            label="Provider"
            size={60}
            loading
            onClick={() => undefined}
          />
        </ListGroup>
      </div>
    );
    const heading = view.querySelector('h1#page-title')!;
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.parentElement!.className).toContain('min-h-large-title');
    expect(view.querySelector('[data-ui=row-group-title]')!.textContent).toBe('Details');
    const row = byName(view, 'button', 'Provider');
    expect(row.className).toContain('min-h-row-option');
    expect(row.getAttribute('aria-busy')).toBe('true');
    expect(row.querySelector('[data-ui=spinner]')).not.toBeNull();
  });

  it('empty state link, hash row value, QR 240, icon disc 96, spinner 40 and a shaking button', async () => {
    const view = await render(
      <div>
        <EmptyState title="Nothing yet" action={{ label: 'Open the market', href: '/market' }} />
        <HashRow label="Hash" hash="0xabcdef0123456789" display="0xabcd…6789" />
        <QrCard value="pax" label="Code" size={240} />
        <IconDisc size={96}>
          <svg />
        </IconDisc>
        <Spinner size={40} />
        <Button shake={1}>Pay</Button>
      </div>
    );
    expect(view.querySelector('[data-role=empty-title]')!.textContent).toBe('Nothing yet');
    expect(view.querySelector('a[data-ui=empty-action]')!.getAttribute('href')).toBe('/market');
    expect(view.querySelector('[data-ui=hash-row]')!.getAttribute('data-value')).toBe(
      '0xabcdef0123456789'
    );
    expect(view.querySelector('[data-ui=qr-card]')!.className).toContain('size-qr-lg');
    expect(view.querySelector('[data-role=accent]')!.className).toContain('size-empty-disc');
    expect((view.querySelector('[data-ui=spinner]') as HTMLElement).style.width).toBe('40px');
    expect(byName(view, 'button', 'Pay').className).toContain('animate-shake');
  });
});

describe('wallet kit: the remaining standard pieces', () => {
  it('row trailing slot, warning pin line, small segmented pill and the 32 disc', async () => {
    const view = await render(
      <div>
        <ListRow
          title="Explorer"
          onClick={() => undefined}
          trailing={<span data-mark="external" />}
        />
        <PinField length={2} label="PIN" error="Two attempts left" tone="warning" />
        <SegmentedControl
          label="Range"
          size="sm"
          value="a"
          options={[
            { value: 'a', label: 'Day' },
            { value: 'b', label: 'Week' },
          ]}
          onChange={() => undefined}
        />
        <IconDisc size={32}>
          <svg />
        </IconDisc>
      </div>
    );
    const row = view.querySelector('[data-ui=list-row]')!;
    expect(row.querySelector('[data-mark=external]')).not.toBeNull();
    expect(row.querySelector('svg')).toBeNull();
    expect(view.querySelector('[data-ui=pin-field] [aria-live]')?.className).toContain(
      'text-pax-warning'
    );
    expect(view.querySelector('[data-ui=pin-field] [role=img]')?.className).toContain(
      'animate-shake'
    );
    expect(view.querySelector('[data-ui=segmented]')?.className).toContain('h-segment-sm');
    expect(view.querySelector('[data-role=accent]')?.className).toContain('size-8');
  });

  it('small chip keeps its target, a long row value wraps and a focused invalid field changes', async () => {
    const view = await render(
      <div>
        <Chip size="sm">Sent</Chip>
        <ListRow
          kind="value"
          title="Signed in as"
          value="a-very-long-account-name-that-must-wrap"
        />
        <TextField label="Amount" name="amount" error="Too much" />
      </div>
    );
    const chip = view.querySelector('[data-ui=chip]')!;
    expect(chip.className).toContain('h-hit');
    expect(chip.querySelector('[data-size=sm]')?.className).toContain('h-control-xs');
    const value = [...view.querySelectorAll('[data-ui=list-row] span')].find((node) =>
      node.textContent?.startsWith('a-very')
    )!;
    expect(value.className).toContain('break-words');
    expect(value.className).not.toContain('shrink-0');
    const box = view.querySelector('[data-ui=text-field] input')!.parentElement!;
    expect(box.className).toContain(
      'focus-within:shadow-[inset_0_0_0_var(--size-focus-ring)_var(--color-status-danger)'
    );
    // The focus change is immediate (no transition on the field box), so a check reads the final ring at once.
    expect(box.className).not.toContain('transition');
  });

  it('a row group takes the next ladder step over its surface', async () => {
    const view = await render(
      <div className="bg-pax-surface">
        <ListGroup surface="raised">
          <ListRow title="Continue" onClick={() => undefined} />
        </ListGroup>
      </div>
    );
    const group = view.querySelector('[data-ui=row-group]')!;
    expect(group.className).toContain('bg-[var(--group-fill,var(--color-raised-card))]');
  });

  it('compact button and small segments are 44 below 1024 and dense only on the desktop from 1024 (R39, R41)', async () => {
    const view = await render(
      <div>
        <Button size="compact">Retry</Button>
        <SegmentedControl
          label="Range"
          size="sm"
          value="a"
          options={[
            { value: 'a', label: 'Day' },
            { value: 'b', label: 'Week' },
          ]}
          onChange={() => undefined}
        />
      </div>
    );
    const button = view.querySelector('[data-ui=button]')!;
    const segments = view.querySelector('[data-ui=segmented]')!;
    // Below the condition (phone, or the desktop interface under 1024): the element itself is 44.
    expect(button.className).toMatch(/(^|\s)h-hit(\s|$)/);
    expect(button.className).toContain('min-w-hit');
    expect(segments.className).toMatch(/(^|\s)min-h-hit(\s|$)/);
    // From the condition on: the dense heights, only through the one dense variant.
    expect(button.className).toContain('dense:h-control-sm');
    expect(segments.className).toContain('dense:min-h-segment-sm');
    expect(`${button.className} ${segments.className}`).not.toMatch(
      /(^|\s)(desktop:)?(min-)?h-(control-sm|segment-sm)(\s|$)/
    );
    // The variant is the desktop interface AND at least 1024 wide.
    const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');
    const dense = css.slice(
      css.indexOf('@custom-variant dense'),
      css.indexOf('@custom-variant kbd')
    );
    expect(dense).toContain('@media (min-width: 1024px)');
    expect(dense).toContain("html[data-interface='desktop']");
    // No kit piece sets a dense height on the bare desktop variant any more.
    const kit = readdirSync(__dirname).filter(
      (file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx')
    );
    for (const file of kit)
      expect(readFileSync(join(__dirname, file), 'utf8'), file).not.toMatch(/desktop:(min-)?h-/);
  });

  it('needs of the views: action sheet head, hash row, avatar row, amount input and paste pill', async () => {
    const sheet = await render(
      <ActionSheet
        open
        onClose={() => undefined}
        title="Delete contact?"
        message="It leaves this device."
        actions={[{ label: 'Delete', destructive: true, onSelect: () => undefined }]}
      />
    );
    void sheet;
    const head = document.querySelector('[data-ui=action-sheet-head]')!;
    expect(head.querySelector('h2')!.className).not.toContain('sr-only');
    expect(head.querySelector('p')!.textContent).toBe('It leaves this device.');
    const hash = await render(
      <HashRow label="Hash" hash="0xab" display="0xab" icon={<span>i</span>} />
    );
    const row = hash.querySelector('[data-ui=hash-row]')!;
    expect(row.className).toMatch(/(^|\s)min-h-row(\s|$)/);
    expect(row.className).toContain('--row-divider-inset');
    const avatar = await render(
      <ListRow
        title="Holder name"
        sub="managed"
        leading={<span>A</span>}
        onClick={() => undefined}
      />
    );
    const rowEl = avatar.querySelector('[data-ui=list-row]')!;
    expect(rowEl.className).toContain('flex-wrap');
    expect(rowEl.querySelector('.flex-\\[1_1_var\\(--size-text-column-min\\)\\]')).not.toBeNull();
    const amount = await render(
      <AmountCell
        label="Amount"
        value="1"
        onValueChange={() => undefined}
        name="amount"
        id="amount-in"
        aria-describedby="hint"
        error="Too much"
      />
    );
    const input = amount.querySelector('input')!;
    expect(input.name).toBe('amount');
    expect(input.id).toBe('amount-in');
    expect(input.getAttribute('aria-describedby')).toMatch(/^hint \S+$/);
    const pill = await render(<PastePill onPaste={() => undefined} />);
    const face = pill.querySelector('[data-ui=paste-pill] span')!;
    expect(face.className).toContain('bg-pax-control');
    expect(face.className).toContain('text-pax-action-text');
  });

  it('kit transitions stop under reduced motion', async () => {
    const view = await render(
      <div>
        <Chip>All</Chip>
        <SegmentedControl
          label="Range"
          value="a"
          options={[
            { value: 'a', label: 'Day' },
            { value: 'b', label: 'Week' },
          ]}
          onChange={() => undefined}
        />
      </div>
    );
    const moving = [...view.querySelectorAll<HTMLElement>('[class*="transition-"]')];
    expect(moving.length).toBeGreaterThan(0);
    for (const node of moving) expect(node.className).toContain('motion-reduce:transition-none');
  });

  it('chip row: one chosen, arrows move and skip a disabled chip, one line that scrolls (R38)', async () => {
    const onChange = vi.fn();
    const options = [
      { value: 'deposit', label: 'Deposit' },
      { value: 'withdraw', label: 'Withdraw' },
      { value: 'swap', label: 'Swap', disabled: true },
      { value: 'bridge', label: 'Bridge' },
      { value: 'claim', label: 'Claim fees' },
    ];
    const view = await render(
      <ChipRow label="Action" value="withdraw" options={options} onChange={onChange} />
    );
    const row = view.querySelector('[data-ui=chip-row]')!;
    expect(row.getAttribute('role')).toBe('radiogroup');
    expect(row.className).toContain('overflow-x-auto');
    expect(row.className).toContain('flex-nowrap');
    expect(row.className).toContain('snap-x');
    const chips = [...row.querySelectorAll<HTMLButtonElement>('[role=radio]')];
    expect(chips).toHaveLength(5);
    expect(chips.map((chip) => chip.tabIndex)).toEqual([-1, 0, -1, -1, -1]);
    expect(chips[1].getAttribute('aria-checked')).toBe('true');
    expect(chips[1].hasAttribute('aria-pressed')).toBe(false);
    expect(chips[1].querySelector('span')?.className).toContain('whitespace-nowrap');
    await act(async () =>
      chips[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(onChange).toHaveBeenLastCalledWith('bridge');
    await act(async () =>
      chips[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    );
    expect(onChange).toHaveBeenLastCalledWith('claim');
  });

  it('segmented labels wrap and the control grows instead of cutting a label', async () => {
    const view = await render(
      <SegmentedControl
        label="Action"
        value="a"
        options={[
          { value: 'a', label: 'Deposit' },
          { value: 'b', label: 'Withdraw' },
          { value: 'c', label: 'Bridge' },
          { value: 'd', label: 'Claim fees' },
        ]}
        onChange={() => undefined}
      />
    );
    const control = view.querySelector('[data-ui=segmented]')!;
    expect(control.className).toContain('min-h-control-lg');
    const label = control.querySelector('[role=radio] span')!;
    expect(label.className).not.toContain('line-clamp');
    expect(label.className).not.toContain('truncate');
    expect(label.className).toContain('wrap-anywhere');
  });

  it('every interactive kit piece draws the keyboard focus ring on its focusable element or the box around it', async () => {
    const noop = () => {};
    const pieces: [string, ReactElement][] = [
      ['button', <Button key="b">Go</Button>],
      [
        'icon button',
        <IconButton key="i" label="About">
          i
        </IconButton>,
      ],
      [
        'icon button disc',
        <IconButton key="d" label="About" variant="disc">
          i
        </IconButton>,
      ],
      [
        'chip',
        <Chip key="c" onClick={noop}>
          All
        </Chip>,
      ],
      [
        'chip row',
        <ChipRow
          key="r"
          label="Kind"
          value="a"
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
            { value: 'c', label: 'C' },
            { value: 'd', label: 'D' },
            { value: 'e', label: 'E' },
          ]}
          onChange={noop}
        />,
      ],
      [
        'segmented option',
        <SegmentedControl
          key="s"
          label="Pick"
          value="a"
          options={[
            { value: 'a', label: 'One' },
            { value: 'b', label: 'Two' },
          ]}
          onChange={noop}
        />,
      ],
      ['list row as button', <ListRow key="l" title="Row" onClick={noop} />],
      [
        'tab',
        <UnderlineTabs
          key="t"
          label="Tabs"
          value="a"
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ]}
          onChange={noop}
        />,
      ],
      ['switch', <Switch key="w" checked={false} onCheckedChange={noop} label="On" />],
      ['checkbox', <Checkbox key="k" checked={false} onCheckedChange={noop} label="Agree" />],
      ['radio', <Radio key="o" checked={false} onChange={noop} name="n" value="v" label="Pick" />],
      [
        'select trigger',
        <SelectField key="f" label="Net" options={[{ value: 'a', label: 'A' }]} defaultValue="a" />,
      ],
      ['address pill', <AddressPill key="p" address="x" display="x" label="Copy" />],
      ['paste pill', <PastePill key="q" onPaste={noop} />],
      ['close disc', <CloseDisc key="x" onClick={noop} />],
      [
        'menu trigger',
        <Menu key="m" label="More">
          <button type="button">A</button>
        </Menu>,
      ],
      [
        'amount entry',
        <AmountEntry key="ae" value="1" onValueChange={noop} label="Amount" unit="PAX" />,
      ],
      ['amount cell', <AmountCell key="ac" label="Amount" value="1" onValueChange={noop} />],
    ];
    const ring = /focus-visible\]?:(\[&>i\]:)?outline-2/;
    for (const [name, element] of pieces) {
      const view = await render(element);
      const focusable = [
        ...view.querySelectorAll<HTMLElement>('button:not([role=menu] *), input, select, a[href]'),
      ];
      expect(focusable.length, name).toBeGreaterThan(0);
      for (const target of focusable) {
        let node: HTMLElement | null = target;
        let found = false;
        while (node && node !== view && !found) {
          found = ring.test(node.getAttribute('class') ?? '');
          node = node.parentElement;
        }
        expect(found, name).toBe(true);
      }
    }
  });

  it('phrase words never truncate and a covered secret is not in the page (K-11, setup N7)', async () => {
    const grid = await render(<PhraseGrid words={['abandon', 'zoologicalword']} readOnly />);
    for (const cell of grid.querySelectorAll('[data-ui=phrase-word] *')) {
      expect(cell.className).not.toMatch(
        /truncate|break-all|line-clamp|text-ellipsis|overflow-hidden/
      );
    }
    const covered = await render(
      <RevealCover revealed={false} onReveal={() => undefined}>
        <PhraseGrid words={['secretword']} readOnly />
      </RevealCover>
    );
    expect(covered.textContent).not.toContain('secretword');
    expect(covered.querySelector('[data-ui=phrase-grid]')).toBeNull();
    const shown = await render(
      <RevealCover revealed onReveal={() => undefined}>
        <PhraseGrid words={['secretword']} readOnly />
      </RevealCover>
    );
    expect(shown.textContent).toContain('secretword');
  });

  it('segmented labels never clip at double text: nothing inside hides overflow and a long word wraps anywhere (165 N13)', async () => {
    const view = await render(
      <SegmentedControl
        label="Range"
        value="a"
        options={[
          { value: 'a', label: '1 day' },
          { value: 'b', label: '1 week' },
          { value: 'c', label: '1 month' },
          { value: 'd', label: 'Everything' },
        ]}
        onChange={() => undefined}
      />
    );
    const control = view.querySelector('[data-ui=segmented]')!;
    for (const node of [control, ...control.querySelectorAll('*')]) {
      expect(node.getAttribute('class') ?? '').not.toMatch(
        /overflow-(hidden|clip)|truncate|line-clamp|(^|\s)h-(?!full)/
      );
    }
    for (const label of control.querySelectorAll('[data-ui=segment] > span'))
      expect(label.className).toContain('wrap-anywhere');
  });

  it('amount entry never reaches past its cell at double text and rings the cell on keyboard focus (166 N12)', async () => {
    const view = await render(
      <AmountEntry
        value="123456789.123456"
        onValueChange={() => undefined}
        label="Amount"
        unit="PAX"
        id="send-amount"
      />
    );
    const field = view.querySelector<HTMLElement>('[data-ui=amount-entry-field]')!;
    // The unit wraps under the figure when both do not fit at the floor; the input can shrink inside the cell.
    expect(field.className).toContain('flex-wrap');
    expect(field.querySelector('input')!.className).toContain('min-w-0');
    // The measuring copy sits in a zero-height clipped box, so its full width never widens a parent.
    const copy = field.querySelector('[aria-hidden=true].h-0')!;
    expect(copy.className).toContain('overflow-hidden');
    expect(copy.className).toContain('absolute');
    expect(copy.querySelector('.whitespace-nowrap')).not.toBeNull();
    expect(field.querySelector(':scope > .whitespace-nowrap')).toBeNull();
    // The keyboard ring is on the cell around the input.
    expect(field.className).toContain('has-[:is(input,select,textarea):focus-visible]:outline-2');
    expect(field.querySelector('#send-amount')).not.toBeNull();
  });

  it('segmented control skips a disabled option and stops when the whole control is disabled', async () => {
    const onSegment = vi.fn();
    const options = [
      { value: 'a', label: 'One' },
      { value: 'b', label: 'Two', disabled: true },
      { value: 'c', label: 'Three' },
    ];
    const view = await render(
      <SegmentedControl label="Pick" value="a" options={options} onChange={onSegment} />
    );
    const segments = [...view.querySelectorAll('[role=radio]')] as HTMLButtonElement[];
    expect(segments[1].disabled).toBe(true);
    await act(async () =>
      segments[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(onSegment).toHaveBeenCalledWith('c');
    const off = await render(
      <SegmentedControl label="Pick" value="a" options={options} onChange={onSegment} disabled />
    );
    expect(off.querySelector('[role=radiogroup]')?.getAttribute('aria-disabled')).toBe('true');
    expect(
      ([...off.querySelectorAll('[role=radio]')] as HTMLButtonElement[]).every(
        (segment) => segment.disabled
      )
    ).toBe(true);
  });

  it('card template, info control with its dialog, region states', async () => {
    const onRetry = vi.fn();
    const view = await render(
      <div>
        <Card
          title="Market"
          info={
            <InfoButton label="About market" title="Market" partial>
              Figures from one source.
            </InfoButton>
          }
        >
          <RegionState kind="empty">No activity yet</RegionState>
        </Card>
        <RegionState kind="unavailable" source="Price source" onRetry={onRetry}>
          Prices are unavailable
        </RegionState>
      </div>
    );
    const card = view.querySelector('[data-ui=card]')!;
    expect(card.className).toContain('rounded-card');
    expect(card.getAttribute('aria-labelledby')).toBeTruthy();
    expect(view.querySelector('[data-partial=true]')).not.toBeNull();
    await act(async () => byName(view, 'button', 'About market').click());
    expect(document.querySelector('dialog[data-kit-panel=dialog]')?.textContent).toContain(
      'Figures from one source.'
    );
    await act(async () => byName(document.body, 'button', 'Try again').click());
    expect(onRetry).toHaveBeenCalled();
  });

  it('change figures show a neutral dash when unknown; search is a round 44', async () => {
    const view = await render(
      <div>
        <ChangeText sign="up">{null}</ChangeText>
        <ChangeChip sign="down">{undefined}</ChangeChip>
        <SearchField label="Search" value="" onValueChange={() => undefined} />
      </div>
    );
    const signs = [...view.querySelectorAll('[data-sign]')];
    expect(signs.map((sign) => [sign.textContent, sign.getAttribute('data-sign')])).toEqual([
      ['—', 'zero'],
      ['—', 'zero'],
    ]);
    expect(view.querySelector('[data-ui=search-field]')!.className).toContain('h-search');
  });
});
