// Playwright route for the private rig only. Leave service and observer RPCs
// untouched. Each HTTP request has its own queue, including single calls.
const { setTimeout: sleep } = require('node:timers/promises')

module.exports = function slowRpc(record, delayMs = 300) {
  return async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') return route.abort()
    const body = request.postDataJSON()
    const batch = Array.isArray(body)
    const replies = []
    const received = Date.now()
    for (const item of batch ? body : [body]) {
      if (!/^eth_(call|get\w+|chainId|blockNumber|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)$/.test(item.method))
        return route.abort()
      const start = Date.now()
      await sleep(delayMs)
      const response = await fetch('http://127.0.0.1:18407', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify(item),
      })
      const reply = await response.json()
      replies.push(reply)
      record({
        received, start, end: Date.now(), batch, method: item.method,
        selector: item.method === 'eth_call' ? item.params[0].data?.slice(0, 10) : undefined,
        error: reply.error?.code,
      })
    }
    await route.fulfill({ json: batch ? replies : replies[0] })
  }
}
