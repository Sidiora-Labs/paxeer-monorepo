// Run from web with node test/trade-latency.mjs. No chain, credentials or external traffic.
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite'))('esbuild');
const wire = require('../src/core/test-fixtures/market-production/core-api-wire.json');
const bundle = await build({
  stdin: { contents: readFileSync(new URL('./trade-latency-browser.jsx.txt',import.meta.url),'utf8'), resolveDir:process.cwd(),loader:'jsx' },
  write:false, bundle:true, outfile:'local.js', jsx:'automatic', loader:{'.css':'empty','.svg':'empty'},
  define:{ 'process.env.NODE_ENV':'"production"', 'process.env':'{}' },
});
const browser=await chromium.launch();
try {
  for (const source of ['stream','receipt']) {
    const page=await browser.newPage();
    page.on('pageerror',e=>console.error(e));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/v2/snapshots')return route.fulfill({json:wire.snapshot.body,headers:wire.snapshot.headers});
      if(url.pathname.startsWith('/coin/'))return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
      return route.abort();
    });
    await page.routeWebSocket('**/v2/stream*',ws=>{
      ws.onMessage(raw=>{
        const frame=JSON.parse(raw);
        if(frame.op==='subscribe'){
          for(const entry of wire.replayFrames)ws.send(JSON.stringify({...entry,subscriptionId:frame.subscriptionId}));
        }
      });
    });
    await page.goto('http://127.0.0.1:3050/coin/'+wire.provenance.pool);
    await page.evaluate(w=>{window.wire=w},wire);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForSelector('[data-status="live"] [data-market-trade-key]',{timeout:10000});
    const result=await page.evaluate(source=>window.measure(source),source);
    console.log(source,result);
    for(const name of ['price','row','candle','cap'])assert.ok(result[name]<250,name+' missed deadline');
    await page.close();
  }
} finally {await browser.close()}
