// Same policy as the creation authority fixture. No session endpoints.
const http = require('node:http')
http.createServer(async (req, res) => {
  if (req.method !== 'GET' || req.url !== '/v2/control/caps/pool_creation')
    return res.writeHead(404).end()
  try {
    const response = await fetch('http://127.0.0.1:18401/v2/network/authority', {redirect:'error'})
    const {attestation:a} = await response.json()
    if (a.deploymentVersion !== 'private-fixture-creation125') throw Error()
    const stale = Date.now()-Date.parse(a.blockTime) > 60000
    const allowed = a.eligible && !stale
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'})
    res.end(JSON.stringify({data:{capability:'pool_creation',allowed,stale,
      reason:allowed?'available':'activation_ineligible',
      revision:String(a.blockNumber), observedAt:new Date(a.observedAt).toISOString()}}))
  } catch {
    res.writeHead(503).end()
  }
}).listen(18405,'127.0.0.1')
