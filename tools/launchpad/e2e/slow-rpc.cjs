const {setTimeout: sleep} = require('node:timers/promises')

// Playwright route for the browser only. Keep the indexer and the
// independent receipt observer on their original Anvil transport.
module.exports = function slowRpc(route, origin, record) {
  if (typeof route === 'function')
    return request => serve(request, undefined, route, origin ?? 300)
  return serve(route, origin, record, 300)
}

async function serve(route, origin, record, delayMs) {
  const headers = origin && {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
  }
  if (origin && route.request().method() === 'OPTIONS')
    return route.fulfill({status: 204, headers})
  if (route.request().method() !== 'POST') return route.abort()
  const received = Date.now()
  const body = route.request().postDataJSON()
  const responses = []
  for (const item of Array.isArray(body) ? body : [body]) {
    if (!/^eth_(get\w+|chainId|blockNumber|call|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)$/.test(item.method))
      return route.abort()
    const start = Date.now()
    if (origin) record({source: 'rpc', start, method: item.method, batch: Array.isArray(body), id: item.id})
    await sleep(delayMs)
    const response = await fetch('http://127.0.0.1:18407', {
      method: 'POST', headers: {'content-type':'application/json'},
      body: JSON.stringify(item), redirect: 'error',
    })
    responses.push(await response.json())
    if (!origin) record({
      received, start, end: Date.now(), method: item.method, batch: Array.isArray(body),
      selector: item.method === 'eth_call' ? item.params[0].data?.slice(0, 10) : undefined,
      error: responses.at(-1).error?.code,
    })
    else record({source: 'rpc-end', method: item.method, elapsed: Date.now()-start, id: item.id})
  }
  return route.fulfill({headers, json: Array.isArray(body) ? responses : responses[0]})
}
