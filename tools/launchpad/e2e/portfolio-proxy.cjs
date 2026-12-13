// Install after the rig's general Playwright route. Each GET keeps the mode
// in force when it arrived, even across a restart.
const { setTimeout: sleep } = require('node:timers/promises')

module.exports = async function portfolioProxy(context) {
  let mode = 'pass'
  const origin = 'https://localhost:' + process.env.LPW_PORT
  const cors = {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type',
  }
  await context.route('https://rig.test:18404/**', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors })
    if (request.method() !== 'GET') return route.abort()
    const current = mode
    if (current === 'hold') {
      await sleep(15800)
      return route.fulfill({ status: 502, headers: cors, body: 'Bad Gateway' })
    }
    const url = new URL(request.url())
    url.protocol = 'http:'
    url.hostname = '127.0.0.1'
    url.port = process.env.RIG_PORTFOLIO_PORT || '18404'
    const response = await route.fetch({ url: url.href, maxRedirects: 0 })
    if (typeof current === 'number') await sleep(current)
    await route.fulfill({ response, headers: { ...response.headers(), ...cors } })
  })
  return (next) => {
    if (next !== 'hold' && next !== 'pass' && !(Number.isFinite(next) && next >= 0))
      throw new Error('Expected hold, pass or delay in milliseconds')
    mode = next
  }
}
