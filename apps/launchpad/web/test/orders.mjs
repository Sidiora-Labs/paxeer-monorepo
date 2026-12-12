import {build} from 'vite'
import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {createServer} from 'node:http'
import assert from 'node:assert/strict'
const mocks=/^(wagmi|@kindle\/sdk)$|\/(use-account-session|use-token-metadata|use-pool-snapshot|wallet-sdk\/runtime|auth-modal-store|use-card-minter|share-pnl-modal|home-chain|core\/(analytics|rpc|sdk-config|network\/contracts|market\/(operations|pool-resolver))|use-optimistic-receipt|swap-token-source)$/
import fs from "node:fs"
// Mount the wizard step with a resolved launch and in-memory storage.
function wizardStep(code,id){
 if(!id.endsWith('order-create.jsx'))return
 const src=fs.readFileSync('src/widgets/create/create-wizard.tsx','utf8')
 const body=src.slice(src.indexOf('const quote = state.quote;'),src.indexOf('return steps;',src.indexOf('steps[4] =')))
 assert.ok(body.includes('controller!.buy('))
 return code.replace('// WIZARD_FIRST_BUY',body.replaceAll('controller!', 'controller'))
}
const {output}=await build({configFile:false,logLevel:'error',resolve:{alias:{'@':resolve('src')}},plugins:[{name:'fixtures',enforce:'pre',transform:wizardStep,resolveId(id){if(id==='next/navigation'||id.endsWith('/core/runtime-authority'))return resolve('test/order-create.jsx')
 if(id==='next/link')return 'fakeLink'
 if(mocks.test(id))return resolve('test/order-wallet.jsx')},load(id){if(id==='fakeLink')return "export { Link as default } from './test/order-create.jsx'"}}],esbuild:{jsx:'automatic'},build:{write:false,minify:false,target:'esnext',rollupOptions:{shimMissingExports:true,input:resolve('test/order-app.jsx'),output:{inlineDynamicImports:true}}}})
const server=createServer((req,res)=>{
 if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(output.find(o=>o.type==='chunk').code)}
 res.end('<!doctype html><meta charset=utf-8><meta name=viewport content=width=device-width,initial-scale=1><style>'+output.find(o=>o.fileName.endsWith('.css')).source+'</style><main style="max-width:410px;margin:16px auto"></main><script type=module src=/app.js></script>')
})
server.listen(+process.env.LPW_PORT||0,'127.0.0.1')
const browser=await chromium.launch()
const page=await browser.newPage()
page.setDefaultTimeout(process.env.TAB==='embedded'?15000:3500)
page.setDefaultNavigationTimeout(20000)
page.on('pageerror',e=>console.log(e.stack?.slice(0,450)))
page.on('dialog',async d=>{await d.dismiss();throw Error('unexpected dialog')})
const base='http://127.0.0.1:'+server.address().port
await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
async function embeddedOrders(){
 await page.addInitScript(()=>{
  window.dialogs=0
  window.start=performance.now()
  new MutationObserver(()=>{if(document.querySelector('dialog[open],[role=dialog],[role=alertdialog]'))window.dialogs++}).observe(document,{childList:true,subtree:true})
 })
 const shots=async state=>{
  if(process.env.NO_SHOTS||!process.env.LPW_OUT)return
  for(const [width,height] of [[1440,900],[390,844]]){
   await page.setViewportSize({width,height})
   if(state.startsWith('create'))await page.locator('#create-costs-title').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}))
   await page.screenshot({path:process.env.LPW_OUT+'/shots/'+[process.env.FRAMES||'after',state,width].join('-')+'.png',animations:'disabled'})
  }
 }
 for(const action of ['first','buy','sell','create-buy','create','retry','create-retry','reload','create-reload']){
  const create=action.startsWith('create')
  const first=action!=='buy'
  await page.goto(base+(create?'/create?launch':'/coin?trade')+'&embedded'+(first?'&first':'')+(action==='create-buy'?'&buy':'')+'&case='+action+(action.endsWith('reload')?'&reload':''))
  let button
  if(create){
   await page.locator('#create-name').fill('Sun')
   await page.locator('#create-symbol').fill('SUN')
   if(action==='create-buy')await page.locator('#create-first-buy').fill('10')
   await page.locator('input[type=file]').first().setInputFiles({name:'sun.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')})
   await page.getByText('Your USDL',{exact:true}).waitFor()
   button=page.locator('[data-create-action] button')
  }else{
   if(action==='sell')await page.getByText('Sell',{exact:true}).first().click()
   await page.locator('input[inputmode=decimal]').first().fill('10')
   button=page.getByRole('button',{name:/^(Place trade|Buy SUN|Sell SUN)$/}).last()
   await button.waitFor()
  }
  if(action==='first')await shots('ready')
  if(action==='create-buy')await shots('create-cost')
  await page.evaluate(()=>{
   document.addEventListener('click',()=>window.start=performance.now(),{once:true,capture:true})
  })
  await button.click()
  await page.waitForFunction(()=>window.orders?.length||window.sent)
  if(action==='first')await shots('pending')
  if(action==='create-buy')await shots('create-pending')
  const reload=action.endsWith('reload'), retry=action.endsWith('retry')
  if(reload){
   await page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.endsWith(':batch'))||document.body.innerText.includes('Check batch'))
   assert.deepEqual(await page.evaluate(()=>window.steps.map(s=>s.method)),['wallet_sendCalls'])
   assert.equal(await page.evaluate(()=>window.dialogs),0)
   await page.reload()
  }
  await page.evaluate(retry=>{window.denyAction=retry;window.confirmed=true},retry)
  if(retry){
   const error=page.getByText(/Spending is enabled, but the transaction failed/)
   await error.first().waitFor()
   assert.equal(await error.count(),1)
   await page.evaluate(()=>window.denyAction=false)
   await button.click()
  }
  if(create)await page.getByText('Continue without an image').waitFor({timeout:15000})
  else await page.waitForFunction(()=>document.body.innerText.toLowerCase().includes('confirmed') && window.sent?.data.slice(0,10)!=='0x095ea7b3',null,{timeout:12000})
  if(action==='first')await shots('settled')
  const trace=await page.evaluate(()=>({steps:window.steps,dialogs:window.dialogs,backend:window.orders??window.requests.filter(r=>r.method==='eth_sendTransaction'),ms:Math.round(performance.now()-window.start)}))
  console.log(action,JSON.stringify(trace))
  assert.equal(trace.dialogs,0)
  assert.equal(trace.backend.length,reload?1:first?2:1)
  assert.deepEqual(trace.steps.map(s=>s.method),reload?[]:retry?['wallet_sendCalls','eth_sendTransaction']:first?['wallet_sendCalls']:['eth_sendTransaction'])
 }
}
async function launches(){
  const capture=async state=>{
   if(process.env.NO_SHOTS||!process.env.LPW_OUT)return
   for(const [width,height] of [[1440,900],[390,844]]){
    await page.setViewportSize({width,height})
    await page.locator('#create-costs-title').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}))
    await page.screenshot({path:process.env.LPW_OUT+'/shots/after-'+state+'-'+width+'.png',animations:'disabled'})
   }
  }
 await page.goto(base+'/create?launch&legacy')
 await page.getByText('Your coin is live, but your first buy failed.',{exact:false}).first().waitFor()
 assert.ok((await page.getByRole('link',{name:'View coin'}).first().getAttribute('href')).includes('fa2b0306'))
 await capture('legacy')
 const cases=['plain','atomic','embedded'].flatMap(kind=>[true,false].flatMap(first=>[true,false].map(buy=>({kind,first,buy}))))
 cases.push({kind:'revert',first:false,buy:true},{kind:'reloadApproval',first:true,buy:true})
 for(const {kind,first,buy} of cases){
  const url=base+'/create?launch&'+kind+(first?'&first':'')+(buy?'&buy':'')
  await page.goto(url)
  const button=page.locator('[data-create-action] button')
  await page.locator('#create-name').fill('Sun')
  await page.locator('#create-symbol').fill('SUN')
  if(buy)await page.locator('#create-first-buy').fill('10')
  await page.locator('input[type=file]').first().setInputFiles({name:'sun.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')})
  await page.getByText('Your USDL',{exact:true}).waitFor()
  assert.equal((await page.locator('[data-create-action]').innerText()).includes('First time only'),first&&kind!=='atomic'&&kind!=='embedded')
  const focus=kind==='plain'&&buy
  if(focus||kind==='atomic'&&first&&buy)await capture(first?kind:'ready')
  if(focus&&!first){
   await page.evaluate(()=>window.rejectSend=true)
   await button.click()
   await page.getByText('You cancelled in your wallet',{exact:false}).first().waitFor()
   await capture('rejected')
   await page.evaluate(()=>window.rejectSend=false)
  }
  await page.evaluate(()=>document.addEventListener('click',()=>window.start=performance.now(),{capture:true,once:true}))
  await button.click()
  await page.waitForFunction(()=>window.orders.length)
  if(focus)await capture(first?'approving':'pending')
  if(kind==='revert'){
   await page.evaluate(()=>{window.reverted=true;window.confirmed=true})
   await page.getByRole('button',{name:'Creation failed'}).waitFor()
   assert.equal(await page.evaluate(()=>window.orders.length),1)
   await capture('reverted')
   continue
  }
  if(kind==='reloadApproval'){
   await page.getByText('View approval',{exact:false}).first().waitFor()
   await page.reload()
   await page.getByText('Approving USDL...', {exact:true}).waitFor()
   await page.evaluate(()=>window.confirmed=true)
   await page.getByText('Fee approved. Now create your coin',{exact:false}).first().waitFor()
   assert.equal(await page.evaluate(()=>window.orders.length),0)
   console.log('approval restored without resending')
   continue
  }
  const atomic=first&&kind==='atomic'
  const two=first&&!atomic

  let orders=await page.evaluate(()=>window.orders)
  if(kind==='atomic'&&buy){
   await page.waitForFunction(()=>window.statusChecked||window.receiptChecked)
   await page.reload()
   await page.getByText('Creating coin...', {exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>window.orders.length),0)
  }
  await page.evaluate(()=>window.confirmed=true)
  await page.getByText('Continue without an image').waitFor()
  if(kind!=='atomic'||!buy)orders=await page.evaluate(()=>window.orders)
  else assert.equal(await page.evaluate(()=>window.orders.length),0)
  const call=buy?'createMarket+buy':'createMarket'
  const expected=atomic?[[buy?'approve 11000000':'approve 1000000',call]]:two?[['approve max'],[call]]:[[call]]
  console.log('launch',kind,first?'empty':'approved',buy?'buy':'coin',orders.length,JSON.stringify(orders))
  assert.deepEqual(orders.map(o=>o.calls),expected)
  assert.deepEqual(orders.map(o=>o.method),expected.map(()=>atomic?'wallet_sendCalls':'eth_sendTransaction'))
  if(buy)await page.getByText('Coin created and first buy confirmed.',{exact:false}).first().waitFor()
  if(focus&&!first)await capture('confirmed')
 }
}

try{
if(process.env.TAB==='embedded')await embeddedOrders()
else {
if(!process.env.TAB||process.env.TAB==='create'||process.env.TAB==='launch')await launches()
for(const tab of process.env.TAB==='launch'?[]:process.env.TAB?[process.env.TAB]:['coin','terminal','swap','create']){
 for(const mode of ['buy',...(tab==='create'?['insufficient']:['sell']),'first','risk','atomic']){
 await page.goto(base+'/'+tab+'?'+mode)
 const create=tab==='create'
 const swap=tab==='swap'
 if(swap){
 for(const i of [0,1]){
 await page.locator('[data-coin-chip]').nth(i).click()
 await page.locator('[data-coin-row]').filter({hasText:(mode==='sell')!==!!i?'Moon':'Sun'}).click()
 }
 }else if(mode==='sell')await page.getByText('Sell',{exact:true}).first().click()
 const input=page.locator('input[inputmode=decimal]').first()
 const shot=async state=>{
 if(!process.env.LPW_OUT || process.env.NO_SHOTS)return
 for(const [width,height] of [[1440,900],[390,844]]){
 await page.setViewportSize({width,height})
 await page.screenshot({path:process.env.LPW_OUT+'/shots/'+['after',tab,state,width].join('-')+'.png',animations:'disabled'})
 }
 }
 if(create && (mode==='insufficient')){await page.waitForTimeout(550);await shot(mode==='first'?'allowance':'insufficient');continue}
 if(!create && mode==='buy'){
 await input.fill('200')
 await page.getByText(/Not enough/).first().waitFor()
 await shot('insufficient')
 }
 if(!create)await input.fill('10')
 const button=create?page.getByRole('button',{name:'Buy',exact:true}):swap?page.locator('[data-swap-action]:enabled'):page.getByRole('button',{name:/^(Place trade|Approve \w+|Buy SUN|Sell SUN)$/}).last()
 await button.waitFor()
 await page.waitForTimeout(350)
 if(mode==='first'){await shot('allowance')}
 if(mode==='buy')await shot('ready')
 async function press(reject){
 await page.evaluate(reject=>{
 window.rejectSend=reject
 window.dialogs=0
 document.addEventListener('click',()=>{
 window.requests=[];window.start=performance.now()
 new MutationObserver(()=>{if(document.querySelector('dialog[open],[role=dialog],[role=alertdialog]'))window.dialogs++}).observe(document.body,{childList:true,subtree:true})
 },{once:true,capture:true})
 },reject)
 await button.click()
 await page.waitForTimeout(350)
 const {requests,dialogs}=await page.evaluate(()=>({requests:window.requests,dialogs:window.dialogs}))
 console.log(tab,mode,reject?'reject':'submit',JSON.stringify({requests,dialogs}))
 {
 assert.equal(dialogs,0)
 assert.deepEqual(requests.map(r=>r.method),mode==='atomic'?['wallet_sendCalls','wallet_getCallsStatus']:['eth_sendTransaction'])
 assert.ok(requests[0].ms<300)
 }
 }
 if(mode==='buy'){await press(true);await shot('rejected');if(create){await page.reload();await button.waitFor()}}
 await press(false)
 if(mode==='buy'||mode==='first'){
 if(mode==='buy')await shot('pending')
 await page.evaluate(()=>window.confirmed=true)
 await page.waitForTimeout(700)
 if(mode==='first'){
   await page.waitForFunction(()=>window.requests.filter(r=>r.method==='eth_sendTransaction').length===2)
   assert.deepEqual(await page.evaluate(()=>window.requests.map(r=>r.method)),['eth_sendTransaction','eth_sendTransaction'])
 }
 else await shot('confirmed')
 }
 }
}
}}catch(e){console.log(await page.locator('body').innerText());throw e}finally{await browser.close();server.close()}
