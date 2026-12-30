import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { build } from 'vite';

let script: string;
let css: string;
let browser: Browser;
let page: Page;
const errors: string[] = [];

// Use the real component, hooks, history decoder and socket. Only the browser
// boundaries and unrelated framework imports are synthetic.
beforeAll(async () => {
  const modules: Record<string, string> = {
    wagmi: `
      import { accountSession } from '@/widgets/profile/account-transport';
      export const useAccount = () => ({ address: accountSession()?.session.wallet ?? "self", isConnected: true });
    `,
    'next/link': "export default 'a'",
    'next/image': 'export const getImageProps = props => ({ props })',
    '@/core/market/unsupported': 'export const toUnsupported = () => null',
    '@/core/sdk-config': 'export const gatewayUrl = p => new URL(p, location.origin).href, socialWriteUrl = gatewayUrl, socialWsUrl = () => location.href',
    '@/widgets/profile/account-transport': `
      const listeners = new Set();
      const invalidators = new Map();
      let epoch = 1;
      let controller = new AbortController();
      const makeSession = wallet => ({ session: { wallet, accessExpiresAt: new Date(Date.now()+60000).toISOString() },
        signal: controller.signal, accessToken: 'fixture' });
      let identity = makeSession('self');
      window.addEventListener('fixture-unsigned', () => { identity = null; });
      export const accountSession = () => identity, requireAccount = accountSession, accountEpoch = () => epoch,
        assertAccount = scope => { if (scope !== identity) throw new Error('Wallet changed'); },
        subscribeAccount = fn => { listeners.add(fn); return () => listeners.delete(fn); },
        registerAccountInvalidator = (key, fn) => invalidators.set(key, fn);
      window.addEventListener('fixture-switch', () => {
        controller.abort();
        for (const invalidate of invalidators.values()) invalidate();
        controller = new AbortController();
        identity = makeSession('second');
        epoch++;
        for (const notify of listeners) notify();
      });
    `,
    '@/ui/primitives': `
      export { Button } from '@/ui/primitives/button';
      export { Avatar } from '@/ui/primitives/avatar';
      export { EmptyState, Skeleton } from '@/ui/primitives/states';
    `,
  };
  const result = await build({
    configFile: false, publicDir: false, logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: { alias: [
      ...Object.keys(modules).map(key => ({ find: new RegExp('^' + key + '$'), replacement: '\0fixture:' + key })),
      { find: '@', replacement: resolve('src') },
    ] },
    plugins: [{
      name: 'coin-fixtures',
      resolveId(id) { if (id.startsWith('\0fixture:')) return id; },
      load(id) { if (id.startsWith('\0fixture:')) return modules[id.slice(9)]; },
    }],
    build: {
      write: false, minify: false,
      lib: { entry: resolve('src/widgets/trading/pool-report.fixture.tsx'), name: 'Coin', formats: ['iife'] },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected in-memory browser bundle');
  const entry = output.output.find(item => item.type === 'chunk' && item.isEntry);
  const styles = output.output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
  if (entry?.type !== 'chunk' || styles?.type !== 'asset') throw new Error('Missing component or stylesheet');
  script = entry.code;
  css = typeof styles.source === 'string' ? styles.source : new TextDecoder().decode(styles.source);
  browser = await chromium.launch();
}, 60000);
afterEach(async () => {
  if (page && !page.isClosed()) {
    try {
      expect(await page.evaluate(() => window.reportFixture?.snapshot().unexpected)).toEqual([]);
    } finally {
      await page.close();
    }
  }
  expect(errors.splice(0)).toEqual([]);
});
afterAll(async () => { await browser?.close(); });

const reasons = [
  ['Scam or phishing link', 'scam_or_phishing'],
  ['Abuse or threats', 'abuse_or_threats'],
  ['Sexual content or a child in danger', 'sexual_or_child_danger'],
  ['Something else', 'other'],
] as const;
const success = 'Reported. Thank you.';
const failure = 'Your report was not sent, try again';
type Mode = Parameters<Window['reportFixture']['start']>[0];
const snapshot = () => page.evaluate(() => window.reportFixture.snapshot());
const row = (id: string) => page.locator('[data-message-id="' + id + '"]');
const button = (name: string) => page.getByRole('button', { name, exact: true });
const report = (id = 'original') => row(id).getByRole('button', { name: /^Report\b/ });
const status = (line: string) => page.getByRole('status').filter({ hasText: line });
const field = () => page.getByRole('textbox', { name: 'Message', exact: true });
const settle = () => page.evaluate(() => new Promise<void>(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function render(mode: Mode) {
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  await page.evaluate(value => window.reportFixture.start(value), mode);
  if (mode === 'unsigned') {
    await page.getByText('No messages yet', { exact: true }).waitFor();
  } else {
    await page.waitForFunction(() => window.reportFixture.snapshot().reads >= 2);
    await page.getByText(mode === 'dm' ? 'Direct text' : 'Public reply', { exact: true }).waitFor();
    await page.waitForFunction(() => !!document.querySelector('input:enabled'));
  }
  await settle();
}

async function mount(mode: Mode = 'pool', width = 390) {
  page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390, serviceWorkers: 'block' });
  page.setDefaultTimeout(3500);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await render(mode);
}

async function choose(label: string) {
  expect(await report().count()).toBe(1);
  await report().click();
  await button(label).click();
}

async function checkHidden() {
  await settle();
  expect(await row('original').count()).toBe(0);
  expect(await row('answer').innerText()).toContain('Public reply');
  expect(await page.locator('#root').textContent()).not.toMatch(/Original text|Updated text|Replayed text/);
  expect(await page.getByRole('log').getByRole('article').count()).toBeGreaterThanOrEqual(3);
}

for (const width of [390, 1440]) {
  it('shows Report without hover only on stored messages from others at ' + width, async () => {
    await mount('pool', width);
    expect(await row('mine').getByRole('button', { name: 'Remove message' }).count()).toBe(1);
    expect(await row('removed').innerText()).toContain('Message removed');
    expect(await report('mine').count()).toBe(0);
    expect(await report('removed').count()).toBe(0);
    for (const id of ['original', 'answer']) {
      const control = report(id);
      expect(await control.count()).toBe(1);
      expect(await control.innerText()).toBe('Report');
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(24);
      expect(await control.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.left >= 0 && rect.right <= innerWidth && el.contains(hit) &&
          el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !el.matches(':hover');
      })).toBe(true);
    }
    await field().fill('Pending message');
    await field().press('Enter');
    const pending = page.getByRole('article').filter({ hasText: 'Pending message' });
    await pending.getByText('Sending...', { exact: true }).waitFor();
    expect(await pending.getByRole('button', { name: /Report/ }).count()).toBe(0);
    expect((await snapshot()).sends).toMatchObject([{ type: 'pool_message', content: 'Pending message' }]);
  });
}

it.each([390, 1440])('uses keyboard focus, accessible names, Escape and Cancel at %i', async width => {
  await mount('pool', width);
  expect(await report().count()).toBe(1);
  await page.getByRole('log').focus();
  for (let i = 0; i < 8 && !(await report().evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  expect(await report().evaluate(el => el === document.activeElement)).toBe(true);
  for (const cancel of ['Escape', 'Cancel']) {
    await page.keyboard.press('Enter');
    const group = page.getByRole('group', { name: /report/i });
    await group.waitFor();
    expect(await report().getAttribute('aria-expanded')).toBe('true');
    expect(await group.getByRole('button').allTextContents()).toEqual([...reasons.map(([label]) => label), 'Cancel']);
    expect(await button(reasons[0][0]).evaluate(el => el === document.activeElement)).toBe(true);
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else await button('Cancel').click();
    await group.waitFor({ state: 'detached' });
    expect(await report().getAttribute('aria-expanded')).toBe('false');
    expect(await report().evaluate(el => el === document.activeElement)).toBe(true);
  }
  expect((await snapshot()).reports).toEqual([]);
});

for (const [label, category] of reasons) {
  it('reports ' + category + ' with the exact JSON and hides the row and both quotes', async () => {
    await mount();
    await row('answer').getByText(/Replying to .+: Original text/).waitFor();
    await row('original').getByRole('button', { name: 'Reply', exact: true }).click();
    await page.locator('[role="log"] ~ div').getByText(/Replying to .+: Original text/).waitFor();
    await choose(label);
    await status(success).waitFor();
    expect(await status(success).innerText()).toBe(success + ' ' + label);
    expect((await snapshot()).reports).toEqual([{
      method: 'POST', path: '/v2/safety/reports', json: true, signedIn: true, credentials: 'omit',
      body: { targetType: 'message', targetId: 'original', category, description: '' },
    }]);
    await checkHidden();
    expect(await page.getByRole('log').evaluate(el => el === document.activeElement)).toBe(true);
    expect((await snapshot()).sends).toEqual([]);
    if (category === 'other') await status(success).waitFor({ state: 'hidden', timeout: 8000 });
  }, 15000);
}

it('sends only one report on a double tap and waits for acceptance before hiding', async () => {
  await mount();
  await page.evaluate(() => window.reportFixture.hold());
  expect(await report().count()).toBe(1);
  await report().tap();
  const reason = button('Abuse or threats');
  await reason.tap();
  await page.waitForFunction(() => window.reportFixture.snapshot().reports.length > 0);
  // A second physical tap still lands on aria-disabled controls.
  const box = await reason.boundingBox();
  if (!box) throw new Error('Missing reason while the report is pending');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await settle();
  expect(await row('original').innerText()).toContain('Original text');
  expect(await status(success).count()).toBe(0);
  await page.evaluate(() => window.reportFixture.finish());
  await status(success).waitFor();
  await checkHidden();
  expect((await snapshot()).reports).toHaveLength(1);
}, 12000);

for (const error of ['offline', 'refused', 'limited', 'server', 'empty', 'wrong-target', 'accepted'] as const) {
  it('keeps the message and shows the right notice when ' + error, async () => {
    await mount();
    await page.evaluate(value => window.reportFixture.respond(value), error);
    await choose('Something else');
    const line = error === 'limited' ? failure + ' later' : error === 'refused' ? failure : 'Report not confirmed. Try again.';
    await status(line).waitFor();
    expect(await status(line).innerText()).toBe(line);
    expect(await row('original').innerText()).toContain('Original text');
    expect(await row('answer').innerText()).toContain('Original text');
    expect(await page.evaluate(() => localStorage.getItem('incipio:reported-messages:self'))).toBeNull();
    expect((await snapshot()).reports).toHaveLength(1);
    await page.evaluate(() => window.reportFixture.respond('ok'));
    await button('Something else').click();
    await status(success).waitFor();
    await checkHidden();
    expect((await snapshot()).reports).toHaveLength(2);
  }, 12000);
}

it.each(['pool', 'refuse-storage'] as const)('hides through live edit, replay and snapshot reset in %s', async mode => {
  await mount(mode);
  await choose('Something else');
  await status(success).waitFor();
  await checkHidden();
  await page.evaluate(() => window.reportFixture.live());
  await page.getByText('Live marker').waitFor();
  await checkHidden();
  await page.evaluate(() => window.reportFixture.replay(false));
  await page.getByText('Replay marker').waitFor();
  await checkHidden();
  expect(await page.getByText('Live marker').count()).toBe(0);
  expect((await snapshot()).reports).toHaveLength(1);
}, 12000);

it('keeps no report record on the device and uses viewer history after a reload', async () => {
  await mount();
  await choose('Abuse or threats');
  await status(success).waitFor();
  await checkHidden();
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  await page.reload();
  await render('reported');
  await checkHidden();
  expect((await snapshot()).reports).toEqual([]);
  await page.evaluate(() => window.reportFixture.switchAccount());
  await page.getByText('Second account history').waitFor();
  expect(await row('original').innerText()).toContain('Original text');
  expect(await row('answer').innerText()).toContain('Original text');
  expect(await report().count()).toBe(1);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
}, 15000);

it('honors a viewer mark from another device even before a local report', async () => {
  await mount('reported');
  await checkHidden();
  await page.evaluate(() => window.reportFixture.live());
  await page.getByText('Live marker').waitFor();
  await checkHidden();
  expect((await snapshot()).reports).toEqual([]);
});

for (const event of ['same revision replay', 'live removal']) {
  it('drops an open reply and its outgoing reference on ' + event, async () => {
    await mount();
    await row('original').getByRole('button', { name: 'Reply', exact: true }).click();
    const preview = page.locator('[role="log"] ~ div').getByText(/Replying to .+: Original text/);
    await preview.waitFor();
    await field().fill('Keep my draft');
    if (event === 'live removal') {
      await page.evaluate(() => window.reportFixture.remove());
      await row('original').getByText('Message removed').waitFor();
      expect(await report().count()).toBe(0);
    } else {
      await page.evaluate(() => window.reportFixture.replay(true));
      await page.getByText('Replay marker').waitFor();
      await checkHidden();
    }
    expect(await preview.count()).toBe(0);
    expect(await page.locator('#root').textContent()).not.toContain('Original text');
    await field().press('Enter');
    await page.waitForFunction(() => window.reportFixture.snapshot().sends.length === 1);
    expect((await snapshot()).sends[0]).toMatchObject({ type: 'pool_message', content: 'Keep my draft', reply_to_id: null });
  }, 10000);
}

for (const outcome of ['ok', 'refused'] as const) {
  it('ignores a late ' + outcome + ' reply after switching accounts', async () => {
    await mount();
    await page.evaluate(value => {
      window.reportFixture.hold();
      window.reportFixture.respond(value);
    }, outcome);
    await choose('Scam or phishing link');
    await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 1);
    await page.evaluate(() => window.reportFixture.switchAccount());
    await page.getByText('Second account history').waitFor();
    await page.evaluate(() => window.reportFixture.finish());
    await settle();
    expect(await row('original').innerText()).toContain('Original text');
    expect(await report().getAttribute('aria-expanded')).toBe('false');
    expect(await button('Cancel').count()).toBe(0);
    expect(await page.locator('#root').textContent()).not.toMatch(/Reported\.|Your report|Report not confirmed/);
    expect((await snapshot()).reports).toHaveLength(1);
  }, 10000);
}

it('shows the original after switching wallets immediately after a successful report', async () => {
  await mount();
  await choose('Something else');
  await status(success).waitFor();
  await checkHidden();
  await page.evaluate(() => window.reportFixture.switchAccount());
  await page.getByText('Second account history').waitFor();
  expect(await row('original').innerText()).toContain('Original text');
  expect(await status(success).count()).toBe(0);
  expect(await report().count()).toBe(1);
});

it('does not let a connected but unsigned wallet report', async () => {
  await mount('unsigned');
  expect(await button('Report').count()).toBe(0);
  expect(await field().isDisabled()).toBe(true);
  expect(await snapshot()).toEqual({ reads: 0, sends: [], reports: [], unexpected: [] });
});

it('renders a real direct thread without Report and sends only a direct message', async () => {
  await mount('dm');
  expect(await row('original').innerText()).toContain('Direct text');
  expect(await page.getByRole('button', { name: /report/i }).count()).toBe(0);
  await field().fill('Direct response');
  await button('Send').click();
  await page.waitForFunction(() => window.reportFixture.snapshot().sends.length === 1);
  expect((await snapshot()).sends).toMatchObject([{ type: 'dm', to: 'peer', content: 'Direct response' }]);
  expect((await snapshot()).reports).toEqual([]);
});

const unclear = 'Report not confirmed. Try again.';
const [scam, threat, child, other] = reasons;
async function checkRetry() {
  await status(unclear).waitFor();
  expect(await status(unclear).innerText()).toBe(unclear);
  expect(await status(success).count()).toBe(0);
  expect(await row('original').innerText()).toContain('Original text');
  for (const [label] of reasons) expect(await button(label).isEnabled()).toBe(true);
}

for (const [sent, returned] of [
  [child, null], [child, threat[1]], [threat, other[1]], [other, null], [scam, 'unknown'],
] as const) {
  it('keeps all choices for ' + sent[1] + ' answered with ' + returned, async () => {
    await mount();
    await page.evaluate(value => window.reportFixture.respond('ok', value), returned);
    await choose(sent[0]);
    await checkRetry();
    await page.evaluate(() => window.reportFixture.respond('ok'));
    await button(sent[0]).click();
    await status(success).waitFor();
    expect(await status(success).innerText()).toBe(success + ' ' + sent[0]);
    await checkHidden();
    expect((await snapshot()).reports).toHaveLength(2);
  }, 12000);
}

for (const [first, retry, kept] of [
  [scam, child, child], [child, other, child], [scam, other, scam], [threat, scam, threat],
] as const) {
  it('shows the standing reason after lost ' + first[1] + ' and retry with ' + retry[1], async () => {
    await mount();
    await page.evaluate(() => window.reportFixture.respond('offline'));
    await choose(first[0]);
    await checkRetry();
    await page.evaluate(value => window.reportFixture.respond('ok', value), kept[1]);
    await button(retry[0]).click();
    await status(success).waitFor();
    expect(await status(success).innerText()).toBe(success + ' ' + kept[0]);
    expect((await snapshot()).reports).toMatchObject([
      { body: { targetId: 'original', category: first[1] } },
      { body: { targetId: 'original', category: retry[1] } },
    ]);
    await checkHidden();
  }, 12000);
}

it('ignores a late ordinary answer after a child report on the same remounted row', async () => {
  await mount();
  await page.evaluate(() => window.reportFixture.hold());
  await choose(scam[0]);
  await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 1);
  await page.evaluate(() => window.reportFixture.omitOriginal());
  await row('original').waitFor({ state: 'detached' });
  await page.evaluate(() => window.reportFixture.replay(false));
  await report().waitFor();
  await choose(child[0]);
  await status(success).waitFor();
  expect(await status(success).innerText()).toBe(success + ' ' + child[0]);
  await page.evaluate(() => window.reportFixture.finish());
  await settle();
  expect(await status(success).innerText()).toBe(success + ' ' + child[0]);
  expect((await snapshot()).reports).toHaveLength(2);
  await checkHidden();
}, 15000);

for (const action of ['retry', 'cancel', 'switch'] as const) {
  it('keeps a manual choice after lost reply and viewer replay until ' + action, async () => {
    await mount();
    await page.evaluate(() => window.reportFixture.respond('offline'));
    await choose(scam[0]);
    await checkRetry();
    await page.evaluate(() => window.reportFixture.replay(true));
    await page.getByText('Replay marker').waitFor();
    await checkHidden();
    for (const [label] of reasons) expect(await button(label).count()).toBe(1);
    expect((await snapshot()).reports).toHaveLength(1);
    if (action === 'retry') {
      await page.evaluate(() => window.reportFixture.respond('ok'));
      await button(child[0]).click();
      await status(success).waitFor();
      expect(await status(success).innerText()).toBe(success + ' ' + child[0]);
      expect((await snapshot()).reports).toMatchObject([
        { body: { targetId: 'original', category: scam[1] } },
        { body: { targetId: 'original', category: child[1] } },
      ]);
      await checkHidden();
    } else {
      if (action === 'switch') {
        await page.evaluate(() => window.reportFixture.switchAccount());
        await page.getByText('Second account history').waitFor();
      } else await button('Cancel').click();
      expect((await snapshot()).reports).toHaveLength(1);
    }
    expect(await button(child[0]).count()).toBe(0);
    expect(await status(unclear).count()).toBe(0);
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  }, 12000);
}

const feedback = (sequence: number) => page.getByRole('region', { name: 'Report for message ' + sequence, exact: true });
async function reportAnswer() {
  await report('answer').click();
  await row('answer').getByRole('button', { name: other[0], exact: true }).click();
}
async function checkChoices(sequence: number) {
  const section = feedback(sequence);
  expect(await section.getByRole('status').innerText()).toBe(unclear);
  expect(await section.getByRole('button').allTextContents()).toEqual([...reasons.map(([label]) => label), 'Cancel']);
}

for (const late of [false, true]) {
  it('keeps A retry and B confirmation across replay when A answers ' + (late ? 'last' : 'first'), async () => {
    await mount();
    await page.evaluate(hold => {
      window.reportFixture.respond('offline');
      if (hold) window.reportFixture.hold();
    }, late);
    await choose(scam[0]);
    await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 1);
    if (!late) {
      await checkRetry();
      await page.evaluate(() => window.reportFixture.replay(true));
      await page.getByText('Replay marker').waitFor();
    }
    await page.evaluate(() => window.reportFixture.respond('ok'));
    await reportAnswer();
    await status(success).waitFor();
    if (late) {
      await page.evaluate(() => window.reportFixture.finish());
      await status(unclear).waitFor();
      await page.evaluate(() => window.reportFixture.replay(true));
      await page.getByText('Replay marker').waitFor();
    }
    expect(await status(unclear).count()).toBe(1);
    expect(await status(success).count()).toBe(1);
    await checkChoices(1);
    expect(await feedback(2).getByRole('status').innerText()).toBe(success + ' ' + other[0]);
    expect((await snapshot()).reports).toHaveLength(2);
  }, 15000);
}

it('keeps A confirmation when the reply for B arrives after the retry of A', async () => {
  await mount();
  await page.evaluate(() => window.reportFixture.respond('offline'));
  await choose(scam[0]);
  await checkRetry();
  await page.evaluate(() => window.reportFixture.replay(true));
  await page.getByText('Replay marker').waitFor();
  await page.evaluate(() => {
    window.reportFixture.respond('ok');
    window.reportFixture.hold();
  });
  await reportAnswer();
  await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 2);
  await page.getByRole('button', { name: child[0], exact: true, disabled: false }).click();
  await status(success).waitFor();
  await page.evaluate(() => window.reportFixture.finish());
  await settle();
  expect(await status(success).count()).toBe(2);
  expect(await feedback(1).getByRole('status').innerText()).toBe(success + ' ' + child[0]);
  expect(await feedback(2).getByRole('status').innerText()).toBe(success + ' ' + other[0]);
}, 15000);

for (const action of ['confirm', 'cancel', 'coin', 'wallet'] as const) {
  it('keeps two independent retries through reconnect then handles ' + action, async () => {
    await mount();
    await page.evaluate(() => window.reportFixture.respond('offline'));
    await choose(scam[0]);
    await checkRetry();
    await reportAnswer();
    await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 2);
    await settle();
    expect(await status(unclear).count()).toBe(2);
    await page.evaluate(() => window.reportFixture.replay(true, true));
    await page.getByText('Replay marker').waitFor();
    expect(await page.getByRole('log').textContent()).not.toMatch(/Original text|Public reply/);
    await checkChoices(1);
    await checkChoices(2);
    if (action === 'confirm' || action === 'cancel') {
      await page.evaluate(() => window.reportFixture.respond('ok'));
      await feedback(1).getByRole('button', { name: action === 'confirm' ? child[0] : 'Cancel' }).click();
      if (action === 'confirm') {
        await status(success).waitFor();
        expect((await snapshot()).reports[2]).toMatchObject({ body: { targetId: 'original', category: child[1] } });
      }
      expect(await feedback(1).getByRole('button').count()).toBe(0);
      await checkChoices(2);
    } else {
      if (action === 'coin') await page.evaluate(() => window.reportFixture.switchCoin());
      else await page.evaluate(() => window.reportFixture.switchAccount());
      await page.getByText(action === 'coin' ? 'Second coin history' : 'Second account history').waitFor();
      expect(await page.getByRole('region', { name: /Report for message/ }).count()).toBe(0);
      expect(await status(unclear).count()).toBe(0);
      expect(await button(child[0]).count()).toBe(0);
    }
    expect((await snapshot()).reports).toHaveLength(action === 'confirm' ? 3 : 2);
    expect(await field().isEnabled()).toBe(true);
  }, 15000);
}

for (const event of ['viewer replay', 'late success'] as const) {
  for (const focus of ['composer', 'another report'] as const) {
    it('keeps focus on ' + focus + ' through ' + event, async () => {
      await mount();
      await page.evaluate(late => {
        if (late) window.reportFixture.hold();
        else window.reportFixture.respond('offline');
      }, event === 'late success');
      await choose(scam[0]);
      await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 1);
      if (event === 'viewer replay') await checkRetry();
      await field().fill('Keep typing');
      if (focus === 'another report') await report('answer').focus();
      const active = focus === 'composer' ? field() : report('answer');
      expect(await active.evaluate(el => el === document.activeElement)).toBe(true);
      if (event === 'viewer replay') {
        await page.evaluate(() => window.reportFixture.replay(true));
        await page.getByText('Replay marker').waitFor();
        await checkChoices(1);
      } else {
        await page.evaluate(() => window.reportFixture.finish());
        await status(success).waitFor();
      }
      await settle();
      expect(await field().inputValue()).toBe('Keep typing');
      expect(await active.evaluate(el => el === document.activeElement)).toBe(true);
      await page.keyboard.press('Enter');
      await settle();
      expect((await snapshot()).reports).toHaveLength(1);
      if (focus === 'composer') {
        expect((await snapshot()).sends).toMatchObject([{ type: 'pool_message', content: 'Keep typing' }]);
        expect(await field().evaluate(el => el === document.activeElement)).toBe(true);
      } else {
        const firstChoice = row('answer').getByRole('button', { name: scam[0] });
        expect(await firstChoice.evaluate(el => el === document.activeElement)).toBe(true);
        expect((await snapshot()).sends).toEqual([]);
      }
    }, 15000);
  }
}

for (const refusal of ['refused', 'limited'] as const) {
  it('keeps the first report uncertain when the retry is ' + refusal, async () => {
    await mount();
    await page.evaluate(() => window.reportFixture.respond('offline'));
    await choose(other[0]);
    await checkRetry();
    await page.evaluate(mode => window.reportFixture.respond(mode), refusal);
    await button(child[0]).click();
    await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 2);
    await settle();
    expect(await feedback(1).getByRole('status').innerText()).toBe(unclear);
    await page.evaluate(() => window.reportFixture.replay(true));
    await page.getByText('Replay marker').waitFor();
    await checkChoices(1);
  }, 12000);
}

it('identifies the same message before and after its choices move out of history', async () => {
  await mount();
  await report().click();
  expect(await row('original').getByText('Message #1', { exact: true }).count()).toBe(1);
  expect(await button(scam[0]).evaluate(el => el === document.activeElement)).toBe(true);
  await page.evaluate(() => window.reportFixture.respond('offline'));
  await button(scam[0]).click();
  await checkRetry();
  await page.evaluate(() => window.reportFixture.replay(true));
  await page.getByText('Replay marker').waitFor();
  expect(await feedback(1).getByText('Message #1', { exact: true }).count()).toBe(1);
  await checkChoices(1);
}, 12000);

it('keeps a refused change retryable when an earlier send is still pending on remount', async () => {
  await mount();
  await page.evaluate(() => window.reportFixture.hold());
  await choose(scam[0]);
  await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 1);
  await page.evaluate(() => window.reportFixture.omitOriginal());
  await row('original').waitFor({ state: 'detached' });
  await page.evaluate(() => window.reportFixture.replay(false));
  await report().waitFor();
  await page.evaluate(() => window.reportFixture.respond('refused'));
  await choose(child[0]);
  await page.waitForFunction(() => window.reportFixture.snapshot().reports.length === 2);
  await settle();
  expect(await feedback(1).getByRole('status').innerText()).toBe(unclear);
  await page.evaluate(() => window.reportFixture.finish());
  await settle();
  expect(await status(success).count()).toBe(0);
  await page.evaluate(() => window.reportFixture.replay(true));
  await row('original').waitFor({ state: 'detached' });
  await checkChoices(1);
  await page.evaluate(() => window.reportFixture.respond('ok'));
  await button(child[0]).click();
  await status(success).waitFor();
  expect(await status(success).innerText()).toBe(success + ' ' + child[0]);
  expect((await snapshot()).reports).toHaveLength(3);
}, 15000);
