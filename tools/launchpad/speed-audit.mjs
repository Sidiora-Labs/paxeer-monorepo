// node tools/launchpad/speed-audit.mjs stage|before|after 1440|390 home|explore|coin|terminal|swap|create|profile [address]
// One cold document per invocation. Home also measures in-app navigation.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const { chromium } = createRequire(new URL('../../apps/launchpad/web/package.json', import.meta.url))('playwright');
const [run, size, route, address] = process.argv.slice(2);
const paths = { home:'/', explore:'/explore', terminal:'/terminal', swap:'/swap', create:'/create',
  coin:'/coin/'+address, profile:'/profile/'+address };
if (!['stage','before','after'].includes(run) || !['1440','390'].includes(size) ||
    !Object.hasOwn(paths,route) || (['profile','coin'].includes(route) && !/^0x[0-9a-f]{40}$/i.test(address))) throw Error('Invalid audit arguments');
const mobile = size === '390';
const base = run === 'stage' ? 'https://launchpad.paxeer.app' : 'https://localhost:'+process.env.LPW_PORT;
const out = process.env.LPW_OUT;
if (!out) throw Error('Set LPW_OUT');
mkdirSync(out+'/shots',{recursive:true});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport:{width:+size,height:mobile?844:900}, isMobile:mobile, hasTouch:mobile });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  if (mobile) {
    await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:60,downloadThroughput:1250000,uploadThroughput:625000});
  }
  // Local-only Playwright proxy. Limit it to the public data services and their read batches.
  if(run !== 'stage'){
    await page.route(base+'/**', async route=>{
      const response=await route.fetch({url:route.request().url().replace('https:', 'http:'),maxRedirects:0}).catch(()=>null);
      if(!response) return route.abort();
      await route.fulfill({response});
    });
    await page.route(/^https:\/\/(?:api-next-a8479faa|gateway-next-3e4a8715|pnl-next|stats-next)\.up\.railway\.app\//, async route=>{
      const req=route.request();
      if(req.method() !== 'GET' && !/:(?:batch)$/.test(new URL(req.url()).pathname)) return route.continue();
      const response=await route.fetch({headers:{origin:'https://launchpad.paxeer.app'},maxRedirects:0}).catch(()=>null);
      if(!response) return route.abort();
      await route.fulfill({response,headers:{...response.headers(),'access-control-allow-origin':base}});
    });
    page.on('pageerror',e=>console.log(e.name,e.message.slice(0,100)));
  }
  const all = new Map();
  let zero;
  cdp.on('Network.requestWillBeSent',({requestId,request:r,type,timestamp,initiator})=>{
    zero ??= timestamp;
    const url = new URL(r.url);
    if (!/^https?:$/.test(url.protocol)) return;
    const key = createHash('sha256').update(r.method+r.url+(r.postData||'')).digest('hex').slice(0,12);
    let rpc;
    try {
      rpc = [JSON.parse(r.postData)].flat().filter(x=>x.jsonrpc).map(x=>[x.method,x.params?.[0]?.data?.slice(0,10)]);
    } catch {}
    all.set(requestId,{key,url:url.origin+url.pathname,query:[...url.searchParams.keys()],method:r.method,type,rpc,
      start:Math.round((timestamp-zero)*1000),source:initiator.stack?.callFrames[0]?.functionName});
  });
  cdp.on('Network.responseReceived',({requestId,response:r,type})=>{
    const row=all.get(requestId);
    if(row) Object.assign(row,{type,status:r.status,cache:r.headers['cache-control']??r.headers['Cache-Control']??'',disk:r.fromDiskCache});
  });
  for(const event of ['loadingFailed','loadingFinished']) cdp.on('Network.'+event,({requestId,timestamp,encodedDataLength,errorText})=>{
    const row=all.get(requestId);
    if(row) Object.assign(row,{ms:Math.round((timestamp-zero)*1000)-row.start,bytes:encodedDataLength,errorText});
  });
  await page.addInitScript(()=>{
    localStorage.setItem('sidiora_rules_agreed_v1','1');
    localStorage.setItem('sidiora_cookie_consent','declined');
    window.audit={tasks:[],shifts:[]};
    for(const type of ['largest-contentful-paint','longtask','layout-shift']){
      new PerformanceObserver(list=>{
        for(const e of list.getEntries()){
          if(type==='longtask') window.audit.tasks.push([e.startTime,e.duration]);
          else if(type==='layout-shift'){ if(!e.hadRecentInput) window.audit.shifts.push([e.startTime,e.value]); }
          else window.audit.lcp=e.startTime;
        }
      }).observe({type,buffered:true});
    }
  });
  const coin='a[href^="/coin/"]:visible';
  async function measure(name,action,selector){
    const prefix=run+'-'+size+'-'+name;
    const shot=phase=>page.screenshot({path:out+'/shots/'+prefix+'-'+phase+'.png',timeout:10000});
    const start=action?await page.evaluate(()=>performance.now()):0;
    const offset=all.size;
    if(action) await action();
    else await page.goto(base+paths[route],{waitUntil:'commit'});
    await page.waitForFunction(soft=>soft?location.pathname===soft:performance.getEntriesByName('first-contentful-paint').length,selector,{timeout:18000});
    const first=await page.evaluate(soft=>soft?performance.now():performance.getEntriesByName('first-contentful-paint')[0].startTime,selector);
    await shot('first');
    const ready=await page.waitForFunction(name=>{
      const main=document.querySelector('main')||document.body;
      const control=[...main.querySelectorAll('button,a,input')].find(el=>el.getClientRects().length && Object.keys(el).some(k=>k.startsWith('__reactProps')));
      if(!control) return false;
      if(name==="terminal" && !main.querySelector('a[href^="/terminal/0x"]')) return false;
      if(["home","back","explore"].includes(name) && !main.querySelector('a[href^="/coin/"]')) return false;
      if(['coin','open'].includes(name) && !document.querySelector('[data-market-snapshot=ready]')) return false;
      return performance.now();
    },name,{timeout:25000,polling:100}).then(h=>h.jsonValue(),()=>null);
    await shot('ready');
    await page.waitForTimeout(1200);
    const {tasks,lcp,shifts}=await page.evaluate(()=>window.audit);
    const requests=[...all.values()].slice(offset).map(r=>({...r,start:r.start-Math.round(start)}));
    const scripts=requests.filter(r=>r.type==='Script');
    const metrics={first:Math.round(first-start),lcp:action?null:lcp,ready:ready?Math.round(ready-start):null,
      tbt:ready?tasks.reduce((sum,[t,d])=>sum+Math.max(0,Math.min(t+d,ready)-Math.max(t,first)-50),0):null,
      cls:shifts.filter(([t])=>t>=start).reduce((s,[,v])=>s+v,0),scripts:scripts.length,bytes:scripts.reduce((s,r)=>s+(r.bytes||0),0)};
    console.log(prefix,metrics,await page.locator('body').innerText().then(t=>t.slice(0,220)));
    writeFileSync(out+'/'+prefix+'.json',JSON.stringify({metrics,requests,tasks,shifts},null,2));
  }
  await measure(route);
  if(route==='home' && await page.locator(coin).count()){
    const link=page.locator(coin).first();
    const path=await link.getAttribute('href');
    console.log(path);
    await measure('open',()=>link.click(),path.split('?')[0]);
    console.log(await page.locator('a[href^="/profile/"]').first().getAttribute('href',{timeout:500}).catch(()=>null));
    await measure('back',()=>page.goBack(),'/');
    // Measure the palette last so a search cannot warm navigation.
    const offset=all.size;
    const clock=()=>page.evaluate(()=>performance.now());
    const trigger=page.locator('button[aria-label^="Search coins"]:visible').first();
    if(await trigger.count()){
      const start=await clock();
      await trigger.click();
      const input=page.locator('[data-slot="search-palette"] input:visible').first();
      await input.waitFor({timeout:4000});
      const opened=await clock();
      await page.screenshot({path:out+'/shots/'+run+'-'+size+'-search-first.png'});
      const typed=await clock();
      await input.fill('Launch');
      await page.locator('[role="listbox"] [role="option"]:visible').first().waitFor({timeout:5000}).catch(()=>{});
      const result=await clock();
      await page.screenshot({path:out+'/shots/'+run+'-'+size+'-search-ready.png'});
      writeFileSync(out+'/'+run+'-'+size+'-search.json',JSON.stringify({
        open:opened-start,typing:result-typed,requests:[...all.values()].slice(offset).map(r=>({...r,start:r.start-Math.round(typed)}))
      },null,2));
    }
  }
} finally { await browser.close(); }
