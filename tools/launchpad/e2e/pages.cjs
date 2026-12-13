const {chromium} = require(process.env.WEB + '/node_modules/playwright')
const inject = require(process.env.LPW_OUT + '/chain/pages-wallet.cjs')
const fs = require('node:fs')
const origin = 'https://localhost:' + process.env.LPW_PORT

async function main() {
  const browser = await chromium.launch({
    headless: !process.env.DISPLAY,
    args: ['--host-resolver-rules=MAP rig.test 127.0.0.2, MAP * ~NOTFOUND, EXCLUDE localhost','--no-proxy-server'],
  })
  try {
    const ctx = await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block',viewport:{width:1440,height:900}})
    const record = event => fs.appendFileSync(process.env.LPW_OUT+'/wallet.ndjson',JSON.stringify({ms:Date.now(),...event})+'\n')
    const {address,provider}=await inject(ctx,{grouped:process.env.GROUPED==='1',record,
      prompt:({page,purpose})=>page.evaluate(text=>confirm('Private Anvil 125: '+text),purpose)})
    const market = require(process.env.LPW_OUT + '/chain/market.json')
    const balance = await provider.call({to:market.quote,data:'0x70a08231'+address.slice(2).padStart(64,'0')})
    if(!BigInt(balance) || !await provider.getBalance(address))throw Error('Wallet not funded')
    console.log('Funded wallet',address,'USDL raw',BigInt(balance).toString())
    await ctx.route(origin+'/**',async route=>{
      const url = new URL(route.request().url())
      url.hostname='127.0.0.1'
      url.protocol='http:'
      if (url.pathname.startsWith("/v2/preflight/")) url.port = "18401"
      const response = await route.fetch({url:url.href,headers:{...route.request().headers(),host:new URL(origin).host},maxRedirects:0,timeout:900000})
      await route.fulfill({response})
    })
    const page = await ctx.newPage()
    if (!process.env.DISPLAY) page.on('dialog', d=>d.dismiss())
    await page.goto(origin+'/create',{timeout:900000,waitUntil:'domcontentloaded'})
    if(process.env.DISPLAY) await page.waitForEvent('close',{timeout:0})
    else {
      await page.getByRole('button',{name:/I understand and agree/i}).click({timeout:60000})
      await page.locator('#create-name').waitFor()
      console.log('Create loaded on '+origin,Date.now())
      const check = async name => {
        const states = {}
        for(const port of [18401,18402,18403,18404,18408,18409,18410]){
          const response = await fetch('http://127.0.0.1:'+port+'/health/ready',{redirect:'error',signal:AbortSignal.timeout(5000)})
          states[port] = response.status
          await response.body.cancel()
        }
        const authority = await fetch('http://127.0.0.1:18401/v2/network/authority',{redirect:'error',signal:AbortSignal.timeout(5000)})
        const profile = JSON.parse(fs.readFileSync('profile.json'))
        const serial = (await authority.json()).serialExport
        states.authority = authority.status
        console.log(name,Date.now(),states)
        if(Object.values(states).some(status=>status!==200) || serial.networkSha256!==profile.networkSha256 ||
           !require('node:util').isDeepStrictEqual(serial.revision,profile.revision))throw Error('Unhealthy rig')
      }
      await check('ready')
      fs.writeFileSync('pages-ready',String(Date.now()))
      await new Promise(resolve=>setTimeout(resolve,600000))
      if(fs.readFileSync('traded','utf8')!=='20')throw Error('Missing trades')
      await check('after 20 trades and ten minutes')
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
