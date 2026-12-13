// Playwright route for browser reads only. Neither SSR nor the indexer pays
// the simulated latency. Use the rig's Hardhat project for ethers.
const { setTimeout: sleep } = require('node:timers/promises')

function calls(tx, ethers) {
  const data = tx.data || tx.input || '0x'
  const outer = { contract: tx.to || 'creation', selector: data.slice(0, 10) }
  if (tx.to) return [outer]
  // Viem appends the ABI-encoded aggregate3 call to the deployless constructor.
  const offset = data.lastIndexOf('82ad56cb')
  if (offset < 0) return [outer]
  try {
    const [items] = ethers.AbiCoder.defaultAbiCoder().decode(
      ['tuple(address target,bool allowFailure,bytes callData)[]'],
      '0x' + data.slice(offset + 8),
    )
    return items.map(({ target, callData }) => ({
      contract: target,
      selector: callData.slice(0, 10),
    }))
  } catch {
    return [outer]
  }
}

function browserRpc({ ethers, page, origin, record, delay = 300 }) {
  return async (route) => {
    const request = route.request()
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST',
      'access-control-allow-headers': 'content-type',
    }
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers })
    const input = request.postDataJSON()
    const batch = Array.isArray(input)
    const results = []
    const received = Date.now()
    for (const item of batch ? input : [input]) {
      const { method, params } = item
      const start = Date.now()
      const reads = method === 'eth_call' ? calls(params[0], ethers) : []
      await sleep(delay)
      const result = /^eth_(call|get[A-Z]\w*|chainId|blockNumber|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)$/.test(method)
        ? await fetch('http://127.0.0.1:18407', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(item),
          }).then((response) => response.json())
        : { id: item.id, jsonrpc: '2.0', error: { code: -32601, message: 'Read only' } }
      record({ page, received, start, end: Date.now(), batch, method, reads,
        error: result.error?.code })
      results.push(result)
    }
    await route.fulfill({ headers, json: batch ? results : results[0] })
  }
}

module.exports = { browserRpc }
