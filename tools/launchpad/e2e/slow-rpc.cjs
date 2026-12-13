const {setTimeout: sleep} = require('node:timers/promises')

// Playwright route for the browser only. Keep the indexer and the
// independent receipt observer on their original Anvil transport.
module.exports = async function slowRpc(route, origin, record) {
  const headers = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
  }
  if (route.request().method() === 'OPTIONS')
    return route.fulfill({status: 204, headers})
  const body = route.request().postDataJSON()
  const responses = []
  for (const item of Array.isArray(body) ? body : [body]) {
    if (!/^eth_(get\w+|chainId|blockNumber|call|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)$/.test(item.method))
      return route.abort()
    const start = Date.now()
    record({source: 'rpc', start, method: item.method, batch: Array.isArray(body), id: item.id})
    await sleep(300)
    const response = await fetch('http://127.0.0.1:18407', {
      method: 'POST', headers: {'content-type':'application/json'},
      body: JSON.stringify(item), redirect: 'error',
    })
    responses.push(await response.json())
    record({source: 'rpc-end', method: item.method, elapsed: Date.now()-start, id: item.id})
  }
  return route.fulfill({headers, json: Array.isArray(body) ? responses : responses[0]})
}
