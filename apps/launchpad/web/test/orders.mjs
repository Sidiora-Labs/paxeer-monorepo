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
const {output}=await build({configFile:false,logLevel:'error',resolve:{alias:{'@':resolve('src')}},plugins:[{name:'fixtures',enforce:'pre',transform:wizardStep,resolveId(id){if(mocks.test(id))return resolve('test/order-wallet.jsx')}}],esbuild:{jsx:'automatic'},build:{write:false,minify:false,target:'esnext',rollupOptions:{shimMissingExports:true,input:resolve('test/order-app.jsx'),output:{inlineDynamicImports:true}}}})
const server=createServer((req,res)=>{
 if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(output.find(o=>o.type==='chunk').code)}
 res.end('<!doctype html><meta charset=utf-8><style>'+output.find(o=>o.fileName.endsWith('.css')).source+'</style><main style="max-width:410px;margin:16px auto"></main><script type=module src=/app.js></script>')
})
server.listen(+process.env.LPW_PORT||0,'127.0.0.1')
const browser=await chromium.launch()
const page=await browser.newPage()
page.setDefaultTimeout(3500)
page.setDefaultNavigationTimeout(20000)
page.on('pageerror',e=>console.log(e.stack?.slice(0,450)))
page.on('dialog',async d=>{await d.dismiss();throw Error('unexpected dialog')})
const base='http://127.0.0.1:'+server.address().port
await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort())
try{
for(const tab of process.env.TAB?[process.env.TAB]:['coin','terminal','swap','create']){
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
}catch(e){console.log(await page.locator('body').innerText());throw e}finally{await browser.close();server.close()}
