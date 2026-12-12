const fs = require('node:fs')
const { setTimeout: sleep } = require('node:timers/promises')
const { ethers } = require('hardhat')
const out = process.env.LPW_OUT
const base = 'https://localhost:' + process.env.LPW_PORT
const record = (event) =>
  fs.appendFileSync(
    out + '/readings.ndjson',
    JSON.stringify({ ms: Date.now(), ...event }) + '\n',
  )

async function wallet(context, signer, router, quote, market) {
  const allowed = new Map([
    [router.target, router],
    [quote.target, quote],
    [market.token, quote],
  ])
  await context.exposeBinding(
    'localRequest',
    async ({ frame }, { method, params = [] }) => {
      if (new URL(frame.url()).origin !== base) throw Error('Untrusted origin')
      if (['eth_requestAccounts', 'eth_accounts'].includes(method))
        return [signer.address]
      if (method === 'eth_chainId') return '0x7d'
      if (method === 'net_version') return '125'
      if (/sign|send/i.test(method)) {
        const tx = params[0]
        const target = tx?.to && ethers.getAddress(tx.to)
        const contract = allowed.get(target)
        const name = contract?.interface.parseTransaction({
          data: tx.data,
        })?.name
        record({ source: 'page', method, target, name })
        if (
          method !== 'eth_sendTransaction' ||
          !name ||
          ethers.getAddress(tx.from) !== signer.address ||
          BigInt(tx.value || 0) !== 0n
        )
          throw Error('Unsupported request')
        const sent = await signer.sendTransaction({ to: target, data: tx.data })
        sent.wait().then((receipt) =>
          record({
            source: 'page',
            hash: receipt.hash,
            block: receipt.blockNumber,
          }),
        )
        return sent.hash
      }
      if (
        /^eth_(get|blockNumber|call|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)/.test(
          method,
        )
      )
        return ethers.provider.send(method, params)
      throw Error('Unsupported method')
    },
  )
  await context.addInitScript(() => {
    const events = new EventTarget()
    window.ethereum = {
      isMetaMask: true,
      request: window.localRequest,
      on: (...args) => events.addEventListener(...args),
      removeListener: (...args) => events.removeEventListener(...args),
    }
  })
}

async function run() {
  const { traders, router, quote, result } = await require('./deploy.cjs')()
  const { chromium } = require(process.env.WEB + '/node_modules/playwright')
  const browser = await chromium.launch({
    args: [
      '--host-resolver-rules=MAP rig.test 127.0.0.2, MAP * ~NOTFOUND, EXCLUDE localhost',
      '--no-proxy-server',
    ],
  })
  try {
    for (let i = 0; i < 240 && !fs.existsSync(out + '/ready'); i++)
      await sleep(500)
    if (!fs.existsSync(out + '/ready'))
      throw Error('No service readiness report')
    for (const [size, width, height] of [
      ['desktop', 1440, 900],
      ['phone', 390, 844],
      ['budget', 1440, 900],
    ]) {
      if (process.env.PHONE_ONLY === '1' && size === 'desktop') continue
      const context = await browser.newContext({
        viewport: { width, height },
        serviceWorkers: 'block',
        ignoreHTTPSErrors: true,
      })
      await wallet(context, traders[0], router, quote, result)
      const labels = new Map()
      await context.route('**/*', async (route) => {
        const u = new URL(route.request().url())
        if (
          !['localhost', 'rig.test'].includes(u.hostname) ||
          ![
            process.env.LPW_PORT,
            '18401',
            '18403',
            '18404',
            '18407',
            '18408',
          ].includes(u.port)
        )
          return route.abort()
        u.protocol = 'http:'
        u.hostname = '127.0.0.1'
        const start = Date.now()
        const response = await route
          .fetch({ url: u.href, maxRedirects: 0, timeout: 45000 })
          .catch(() => null)
        if (!response) return route.abort()
        if (u.pathname.startsWith('/v2/') || response.status() === 429) {
          const screen = labels.get(route.request().frame().page())
          const platform = u.pathname === '/v2/platform/metrics' && response.ok()
            ? (await response.json()).data : undefined
          const api = u.port === '18401' || (u.port === process.env.LPW_PORT &&
            (u.pathname.startsWith('/v2/pools/') || u.pathname === '/v2/network/authority' || u.pathname === '/v2/snapshots'))
          record({ size, screen, start, api, port: u.port, path: u.pathname, status: response.status(), platform })
        }
        await route.fulfill({
          response,
          headers: {
            ...response.headers(),
            'access-control-allow-origin': base,
          },
        })
      })

      context.on('page', (p) =>
        p.on('websocket', (ws) => {
          const path = new URL(ws.url()).pathname
          record({ size, ws: path, action: 'open' })
          ws.on('close', () => record({ size, ws: path, action: 'close' }))
          ws.on('framereceived', ({ payload }) => {
            let frame
            try {
              frame = JSON.parse(String(payload))
            } catch {
              return
            }
            record({
              size, screen: labels.get(p), ws: path, action: 'received',
              topic: frame.topic, sequence: frame.sequence,
              height: frame.watermark?.height,
            })
          })
        }),
      )
      const page = await context.newPage()
      async function visit(target, label, path) {
        labels.set(target, label)
        await target.goto(base + path, {
          waitUntil: 'domcontentloaded',
          timeout: 60000,
        })
        if (label === 'coin') {
          await target
            .getByRole('button', { name: /I understand and agree/i })
            .click({ timeout: 20000 })
          await target
            .getByRole('button', { name: 'Decline', exact: true })
            .first()
            .click({ timeout: 3500 })
            .catch(() => {})
          await target
            .getByText('1m', { exact: true })
            .first()
            .click({ timeout: 4000 })
            .catch(() => {})
          await target
            .getByRole('tab', { name: /^Trades/ })
            .first()
            .click({ timeout: 4000 })
            .catch(() => {})
        }
        await target.exposeFunction('sample', (data) =>
          record({ size, label, ...data }),
        )
        await target.evaluate((pool) => {
          let prev = ''
          setInterval(() => {
            const text = document.body.innerText
            const list = document.querySelector(`[data-pool="${pool}"], tr:has([data-coin-name])`)
            const cap = list?.querySelector('[data-numeric].font-bold, [data-numeric].font-semibold')?.innerText.match(/\$[0-9.,]+[KM]?/)?.[0]
            const footer = document.querySelector('[aria-label="Platform activity"]')?.innerText
            const holders = document.querySelector('[data-figure="holders"] dd')?.innerText
            const tab = document.getElementById('coin-tabs-tab-holders')?.innerText
            const fills = document.querySelector('[data-market-history-size]')?.getAttribute('data-market-history-size')
            // The bonding curve has no profile link, but is a balance row.
            const balances = document.querySelector('.coin-holders-table')?.querySelectorAll('[data-holder-rank]').length
            const listText = list?.innerText
            const fingerprint = [text, listText, cap, footer, holders, tab, fills, balances].join('|')
            if (fingerprint !== prev) {
              prev = fingerprint
              const candles = Array.from(
                document.querySelectorAll(
                  '#canonical-chart-table [aria-label="Prices and volume"] table tbody tr',
                ),
              ).map((row) => ({
                minute: row.querySelector('time')?.dateTime,
                open: row.cells[1]?.innerText,
                close: row.cells[4]?.innerText,
              }))
              window.sample({ ms: Date.now(), text, candles, listText, cap, footer, holders, tab, fills, balances })
            }
          }, 50)
        }, result.pool.toLowerCase())
      }
      await visit(page, 'coin', '/coin/' + result.pool.toLowerCase())
      if (size === 'budget') {
        // A separate active minute with exactly three tabs, after the timed orders.
        await visit(await context.newPage(), 'home', '/')
        await visit(await context.newPage(), 'explore', '/explore')
        await page.bringToFront()
        await sleep(15000)
        await require('./diagnostic.cjs')(
          { traders, router, quote, result }, 12,
          async (ms, block, swap) => record({ size, ms, block, swap }),
        )
        await context.close()
        continue
      }
      const terminal = await context.newPage()
      await visit(terminal, 'terminal', '/terminal')
      const home = await context.newPage()
      await visit(home, 'home', '/')
      const explore = await context.newPage()
      await visit(explore, 'explore', '/explore')
      await page.bringToFront()
      await sleep(2500)
      async function shot(target, label, phase) {
        const name = [size, label, phase].join('-')
        record({ name, text: await target.locator('body').innerText() })
        await target.screenshot({
          path: out + '/shots/' + name + '.png',
          timeout: 10000,
        })
      }
      await shot(page, 'coin', 'before')
      await page
        .getByText('Show price list', { exact: true })
        .first()
        .click({ timeout: 2500 })
        .catch(() => {})
      async function pairView() {
        const pair = await context.newPage()
        try {
          await visit(pair, 'pair', '/terminal/' + result.pool.toLowerCase())
        } catch (error) {
          record({ size, pairError: error.message.split('\n')[0] })
          return null
        }
        if (size === 'phone') {
          await pair
            .locator('button[aria-controls="mobile-trade-drawer"]')
            .filter({ hasText: 'Buy' })
            .click({ timeout: 8000 })
            .catch(() => {})
        }
        await sleep(1500)
        await shot(pair, 'pair', 'trade')
        return pair
      }
      if (size === 'desktop') {
        record({ size, window: 'idle' })
        await sleep(60000)
        record({ size, window: 'idle-end' })
      }
      let n = 0
      await require('./diagnostic.cjs')(
        { traders, router, quote, result },
        size === 'desktop' ? 20 : 5,
        async (ms, block, name) => {
          record({ size, ms, block, order: name, n: ++n })
          if (n === 1) {
            await shot(page, 'coin', 'receipt')
            await sleep(4500)
            await shot(page, 'coin', 'later')
          }
        },
      )
      await shot(terminal, 'terminal', 'end')
      await shot(home, 'home', 'end')
      await shot(explore, 'explore', 'end')
      await page.getByText('Hide price list', { exact: true }).first().click({ timeout: 1500 }).catch(() => {})
      await page.locator('[data-coin-header]').first().evaluate(el => el.scrollIntoView({ block: 'start' }), undefined, { timeout: 1500 }).catch(() => {})
      await shot(page, 'coin', 'end')
      await page.getByRole('tab', { name: /^Holders/ }).first().click({ timeout: 3000 }).catch(() => {})
      await sleep(1500)
      await page.getByRole('tab', { name: /^Holders/ }).first().evaluate(el => el.scrollIntoView({ block: 'center' }), undefined, { timeout: 1500 }).catch(() => {})
      await shot(page, 'coin', 'holders')
      await pairView()
      if (size === 'desktop') {
        await page
          .getByText('Connect wallet to trade', { exact: true })
          .first()
          .click({ timeout: 3000 })
          .catch(() => {})
        await sleep(500)
        record({ connect: await page.locator('body').innerText() })
        await page
          .getByText(/MetaMask|Injected/i)
          .first()
          .click({ timeout: 2500 })
          .catch(() => {})
        await sleep(1500)
        record({ connected: await page.locator('body').innerText() })
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e.shortMessage || e.message.split('\n')[0])
  process.exitCode = 1
})
