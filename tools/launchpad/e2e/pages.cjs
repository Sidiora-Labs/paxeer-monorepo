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
    await inject(ctx,{grouped:process.env.GROUPED==='1',record,
      prompt:({page,purpose})=>page.evaluate(text=>confirm('Private Anvil 125: '+text),purpose)})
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
      console.log('Create loaded on '+origin)
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
