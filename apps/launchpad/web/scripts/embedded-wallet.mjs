// Run against local next start with the fixture origins below and a dummy public key.
// Playwright supplies HTTPS locally so the production SIWE checks stay enabled.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage } from 'viem/siwe';
import { mkdir } from 'node:fs/promises';

const origin = 'https://launch.test';
const target = origin + '/watchlist?test=wallet';
const callback = origin + '/auth/callback';
const local = 'http://127.0.0.1:' + Number(process.env.LPW_PORT);
const before = process.argv.includes('--before');
const shots = process.env.LPW_OUT + '/shots';
await mkdir(shots, { recursive: true });
const browser = await chromium.launch();

async function walk(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block' });
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.addInitScript(values => Object.assign(window, values), Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('NEXT_PUBLIC_'))));
  await context.addInitScript(() => localStorage.setItem('sidiora_rules_agreed_v1', '1'));
  const page = await context.newPage();
  page.setDefaultTimeout(10000); page.setDefaultNavigationTimeout(60000);
  const signer = privateKeyToAccount(generatePrivateKey());
  const { address } = signer;
  const user = { id: crypto.randomUUID(), email: 'guest@example.test', aud: 'authenticated', app_metadata: {}, user_metadata: {} };
  const session = { user, access_token: crypto.randomUUID(), refresh_token: crypto.randomUUID(), token_type: 'bearer', expires_in: 3600 };
  const calls = [];
  let mode, challenge, sent, refreshed = 0;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await context.route('**/*', async route => {
    const req = route.request();
    const { origin: host, pathname: path, search, searchParams } = new URL(req.url());
    const json = (json, status = 200) => route.fulfill({ json, status, headers: { 'access-control-allow-origin': origin } });
    if (host === 'https://login.test') {
      if (path === '/auth/v1/otp') {
        assert.equal(searchParams.get('redirect_to'), callback);
        assert.equal(req.postDataJSON().email, user.email);
        if (mode === 'offline') return route.abort();
        return mode === 'mail' ? json({ message: 'fixture failure' }, 400) : json({});
      }
      if (path === '/auth/v1/user') { await wait(650); return json(user); }
      if (path === '/auth/v1/verify') {
        const body = req.postDataJSON();
        assert.equal(body.type, 'email');
        assert.equal(body.email, user.email);
        return body.token === '123456' ? json(session) : json({ message: 'fixture failure' }, 403);
      }
      if (path === '/auth/v1/token') {
        refreshed++;
        session.access_token = crypto.randomUUID();
        return json(session);
      }
      if (path === '/auth/v1/logout') return json({});
    }
    if (host === 'https://wallet.test') {
      calls.push(path);
      assert.equal(req.headers().authorization, 'Bearer ' + session.access_token);
      if (mode === 'denied') return json({}, 403);
      if (mode === 'pending') return json({}, 404);
      if (path === '/v1/wallet/me') return json({ wallet: { address, chain_id: 125 }, chain: { id: 125 } });
      if (path === '/v1/wallet/sign-message') {
        assert.equal(req.postDataJSON().message, challenge.message);
        return json({ address, signature: await signer.signMessage({ message: challenge.message }) });
      }
      if (path === '/v1/wallet/send') {
        sent = req.postDataJSON().tx;
        return json({ address, chain_id: 125, tx_hash: '0x' + 'a'.repeat(64) });
      }
    }
    if (host === 'https://rpc.test') {
      const rpc = ({ id, method }) => ({ id, jsonrpc: '2.0', result: ({
        eth_getCode: '0x', eth_chainId: '0x7d', eth_getTransactionCount: '0x7',
        eth_call: '0x' + (42n * 10n ** 6n).toString(16).padStart(64, '0'),
      })[method] ?? '0x1' });
      const body = req.postDataJSON();
      return json(Array.isArray(body) ? body.map(rpc) : rpc(body));
    }
    if (host !== origin) return route.abort();
    if (path === '/v2/auth/challenges') {
      const issuedAt = new Date(), expirationTime = new Date(+issuedAt + 120000);
      const domain = 'launch.test', nonce = 'a'.repeat(64);
      const message = createSiweMessage({ domain, address, chainId: 125, uri: origin, version: '1',
        statement: 'Sign in to incipio.', nonce, issuedAt, expirationTime });
      challenge = { message, domain, nonce, uri: origin, chainId: '125', wallet: address,
        challengeId: crypto.randomUUID(), purpose: 'login', issuedAt, expiresAt: expirationTime };
      return json({ data: { challenge } });
    }
    if (path === '/v2/auth/sessions') {
      assert.equal(req.postDataJSON().challengeId, challenge.challengeId);
      return json({ data: { accessToken: crypto.randomUUID(), session: {
        wallet: address, sessionId: crypto.randomUUID(), accessExpiresAt: new Date(Date.now() + 600000),
      } } });
    }
    if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
    if (path.startsWith('/v2/')) return json({}, 404);
    const response = await route.fetch({ headers: { ...req.headers(), origin: local, referer: local + '/' }, url: local + path + search, maxRetries: 2, maxRedirects: 0 });
    return route.fulfill({ response });
  });
  const button = name => page.getByRole('button', { name, exact: true }).first();
  const snap = async name => {
    await wait(280);
    await page.screenshot({ path: shots + '/' + (before ? 'before' : 'after') + '-' + width + '-' + name + '.png' });
    console.log(width, name);
  };
  const open = async () => {
    const response = await page.goto(target);
    const csp = response.headers()['content-security-policy'];
    for (const host of ['https://wallet.test', 'https://login.test']) assert(csp.includes(host));
    if (!before) assert(!csp.includes('wss://login.test'));
    await button('Sign in').click();
    await page.locator('input[type=email]').waitFor();
  };
  const avatar = page.locator('[data-account-avatar]:visible').first();
  const link = callback + '#' + new URLSearchParams({ ...session, user: '', type: 'magiclink' });
  try {
    await open();
    await snap('sheet');
    if (!before) assert.deepEqual(await page.locator('[aria-label="Social sign-in"] button').allTextContents(), ['Continue with Google', 'GitHub']);
    await page.locator('input[type=email]').fill(user.email);
    for (mode of ['mail', 'offline', 'sent']) {
      await button('Send sign-in link').click();
      await (mode === 'sent' ? page.getByText(/Check guest/).first() : page.locator('form [role=alert]')).waitFor();
      await snap(mode);
    }
    await page.goto(callback + '#error=access_denied&error_code=otp_expired&error_description=Link+expired');
    await page.getByText('Sign-in link did not work').waitFor();
    await snap('expired');
    for (mode of ['denied', 'pending', 'ok']) {
      if (mode === 'ok') {
        await page.evaluate(() => localStorage.clear());
        await open();
        await page.locator('input[type=email]').fill(user.email);
        await button('Send sign-in link').click();
        await page.getByText(/Check guest/).first().waitFor();
        assert.equal(await page.evaluate(() => sessionStorage.getItem('paxeer:return')), '/watchlist?test=wallet');
      }
      const start = Date.now();
      await page.goto(link.replace('#', '?' + mode + '#'));
      if (mode !== 'ok') {
        await page.getByText("Couldn't sign you in").waitFor();
        await snap(mode);
        continue;
      }
      await page.getByText('Finishing sign-in').waitFor();
      await snap('callback');
      if (before) {
        await button('Sign in with Paxeer Wallet').click();
        await button('Sign message').click();
      }
      await avatar.waitFor();
      console.log('callback to header ms', Date.now() - start, calls);
      if (!before) await page.waitForURL(target, {timeout: 8000});
      await page.locator('[data-balance-figure]').first().waitFor();
      await snap('header');
      await avatar.click();
      await page.getByText('Log out', { exact: true }).first().waitFor();
      await snap('menu');
    }
    await page.reload();
    if (before) { await button('Sign in').waitFor(); return; }
    await avatar.waitFor();
    await page.locator('[data-balance-figure]').first().waitFor();
    assert.match(await page.locator('[data-balance-figure]').first().innerText(), /42/);
    const count = calls.length;
    // Reach the mounted wagmi config without adding a debug API to production.
    const hash = await avatar.evaluate(async (node, from) => {
      let fiber = node[Object.keys(node).find(key => key.startsWith('__reactFiber'))];
      while (fiber && !fiber.memoizedProps?.value?.state?.connections) fiber = fiber.return;
      const state = fiber.memoizedProps.value.state;
      const { connector } = state.connections.get(state.current);
      const provider = await connector.getProvider();
      if (!provider.isPaxeerEmbedded) throw Error('wrong provider');
      return provider.request({ method: 'eth_sendTransaction', params: [{ from, to: from, data: '0x12345678', chainId: '0x7d' }] });
    }, address);
    assert.equal(hash, '0x' + 'a'.repeat(64));
    assert.equal(sent.chainId, 125);
    assert.equal(sent.nonce, 7);
    console.log('order', calls.slice(count));
    assert.equal(calls.slice(count).filter(path => path.endsWith('/send')).length, 1);
    await avatar.click();
    await page.getByText('Log out', { exact: true }).first().click();
    await button('Sign in').waitFor();
    await open();
    await page.locator('input[type=email]').fill(user.email);
    await button('Send sign-in link').click();
    const code = page.locator('input[autocomplete=one-time-code]');
    await code.fill('000000');
    await button('Verify code').click();
    await page.getByText(/code.*expired/i).first().waitFor();
    await snap('code');
    await code.fill('123456');
    const start = Date.now();
    await button('Verify code').click();
    await avatar.waitFor();
    console.log('code to header ms', Date.now() - start, 'refreshes', refreshed);
  } catch (error) {
    console.log(page.url().split("#")[0], (await page.locator('body').innerText()).slice(-700), calls);
    throw error;
  } finally { await context.unrouteAll({behavior: "ignoreErrors"}); await context.close(); }
}
try {
  await walk(1440, 900);
  await walk(390, 844);
} finally { await browser.close(); }
