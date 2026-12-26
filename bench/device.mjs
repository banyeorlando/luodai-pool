// Production HTTP server, isolated Chromium profile, simulated touch. No game internals.
import assert from 'node:assert/strict';
import { chromium } from './.browser/node_modules/playwright-core/index.mjs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.argv[2] || '.');
const folder = resolve(process.argv[3] || 'bench/results/device');
await mkdir(folder,{recursive:true});
const { createRoomServer } = await import(pathToFileURL(resolve(root,'server/http.mjs')));
const server = createRoomServer({assets:resolve(root,'dist')});
const transfers=[];
server.prependListener('request',(req,res)=>{
  const end=res.end;
  res.end=function(chunk,...rest) {
    if(!req.url.startsWith('/api/'))transfers.push([req.url.split('?')[0],chunk?.length||0]);
    return end.call(this,chunk,...rest);
  };
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url = 'http://127.0.0.1:'+server.address().port+'/';
const browser = await chromium.launch({channel:'chrome',args:['--enable-gpu','--mute-audio']});
const result={chrome:browser.version(),frames:[],tasks:[],shots:[],views:[]};
const errors=[];
const report = data => {
  const a=data.slice().sort((x,y)=>x-y);
  const q=p=>+(a[Math.ceil(p*a.length)-1]||0).toFixed(2);
  return {n:a.length,p50:q(.5),p95:q(.95),p99:q(.99),over25:a.filter(v=>v>25).length,over50:a.filter(v=>v>50).length,max:q(1)};
};
try {
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3});
  page.setDefaultTimeout(100000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400&&!r.url().includes('/api/'))errors.push(r.status()+' '+r.url())});
  await page.addInitScript(()=>{
    let n;
    window.seed=()=>{n=2601226};
    seed();
    document.addEventListener('click',e=>{
      if(e.target.closest('#match-apply,#table-confirm button[value="confirm"]'))seed();
    },true);
    Math.random=()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/2**32);
    window.metrics={long:[],frames:[]};
    new PerformanceObserver(rows=>{for(const r of rows.getEntries())metrics.long.push(Math.round(r.duration))}).observe({type:'longtask',buffered:true});
    addEventListener('DOMContentLoaded',()=>{
      const label=document.querySelector('#stage-caption');
      let prev;
      const measure=t=>{
        if(!metrics.first && document.querySelector('#scene canvas')?.width>300)metrics.first=performance.now();
        if(label.textContent.includes('击球中')){
          if(prev!=null)metrics.frames.push(t-prev);
          prev=t;
        }else prev=null;
        requestAnimationFrame(measure);
      };
      requestAnimationFrame(measure);
    });
  });
  const snap=async name=>{
    const dimensions=await page.evaluate(()=>{
      const box=document.querySelector('#scene').getBoundingClientRect();
      return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth,
        scene:[box.width,box.height],shootBottom:Math.ceil(document.querySelector('#shoot').getBoundingClientRect().bottom)};
    });
    result.views.push({name,...dimensions});
    await page.screenshot({path:folder+'/'+name+'.png',scale:'css',fullPage:true});
  };
  const tap=sel=>page.locator(sel).tap();
  const settle=()=>page.evaluate(async()=>{for(let i=0;i<5;i++)await new Promise(requestAnimationFrame)});
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>metrics.first && navigator.serviceWorker.controller);
  await settle();
  Object.assign(result,await page.evaluate(()=>{
    const gl=document.querySelector('#scene canvas').getContext('webgl2');
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    const nav=performance.getEntriesByType('navigation')[0];
    return {renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'masked',dom:Math.round(nav.domContentLoadedEventEnd),
      first:Math.round(metrics.first),interactive:Math.round(performance.now()),long:metrics.long.slice(),dpr:devicePixelRatio};
  }));
  result.initial=transfers.slice();
  result.bytes=result.initial.reduce((s,t)=>s+t[1],0);
  console.error('ready',result.first,result.interactive,result.bytes);
  assert.equal(await page.locator('#scene-error').isVisible(),false);
  if(!process.argv.includes('--quick')){
    await snap('portrait');
    await tap('#menu-trigger');await snap('menu');
    await tap('#room-open');await page.locator('#room-dialog').waitFor();await snap('room');
    await page.keyboard.press('Escape');
    if(await page.locator('#game-menu').isVisible())await page.keyboard.press('Escape');
  }
  await tap('#match-trigger');
  await page.locator('#match-select').waitFor();
  if(!process.argv.includes('--quick'))await snap('match');
  await tap('[data-mode="eight"]');await tap('[data-matchup="local"]');await tap('#match-apply');
  assert.match(await page.locator('#current-match').innerText(),/八球.*本地/);
  // Optional within-page control. Prime the same renderer and physics first,
  // then alternate audio in ABBA / BAAB order on identical preset breaks.
  const paired=process.argv.includes('--sound-pairs');
  const plan=paired?[1,1,1,1,1,0,0,1,0,1,1,0]:[1,1,1,1];
  if(paired) {
    assert.ok(process.argv.includes('--preset'));
    result.sound=[];
    await page.evaluate(()=>{
      window.audioTiming=[];
      for(const [proto,names] of [
        [BaseAudioContext.prototype,['createGain','createStereoPanner','createBufferSource','createBiquadFilter']],
        [AudioBufferSourceNode.prototype,['start']],
      ])for(const name of names){
        const original=proto[name];
        proto[name]=function(...args){
          const start=performance.now(), value=original.apply(this,args);
          window.audioTiming.push([name,performance.now()-start]);
          return value;
        };
      }
    });
  }
  for(let i=0;i<plan.length;i++){
    if(i){
      await tap('#menu-trigger');
      if(plan[i]!==plan[i-1])await tap('#sound');
      await tap('#restart');
      await page.locator('#table-confirm').waitFor();
      await tap('#table-confirm button[value="confirm"]');
      await page.waitForFunction(()=>document.querySelector('#stage-caption').textContent.includes('开球'));
    }
    await settle();
    await page.evaluate(()=>{metrics.frames=[];metrics.long=[];if(window.audioTiming)audioTiming.length=0});
    // Native keyboard activation skips the hold-to-charge clock. Keep the
    // touch path as a separate diagnostic when a busy tab delays pointerup.
    if(process.argv.includes('--preset'))await page.locator('#shoot').press('Enter');
    else await tap('#shoot');
    await page.waitForFunction(()=>metrics.frames.length>1);
    await page.waitForFunction(()=>!document.querySelector('#replay-open').disabled);
    const measured=await page.evaluate(()=>({frames:metrics.frames,long:metrics.long}));
    if(paired) {
      const enabled=await page.getAttribute('#sound','aria-pressed')==='true';
      const audio=await page.evaluate(()=>({
        sources:audioTiming.filter(([name])=>name==='start').length,
        cost:audioTiming.reduce((n,[,dt])=>n+dt,0),max:Math.max(0,...audioTiming.map(([,dt])=>dt)),
      }));
      assert.equal(+enabled,plan[i]);
      assert.equal(audio.sources>0,enabled);
      result.sound.push({enabled,...audio});
    }
    result.frames.push(measured.frames);
    result.tasks.push(measured.long);
    result.shots.push(await page.evaluate(()=>['stage-caption','target-balls','turn-detail'].map(id=>document.getElementById(id).textContent)));
    console.error('break',i,report(measured.frames));
  }
  if(process.argv.includes('--preset'))for(const shot of result.shots)assert.deepEqual(shot,result.shots[0]);
  result.cold=report(result.frames[0]);result.warm=report(result.frames.slice(1).flat());
  if(paired) {
    const summary=enabled=>report(result.frames.slice(4).filter((_,i)=>Boolean(plan[i+4])===enabled).flat());
    result.paired={on:summary(true),off:summary(false)};
    console.error('paired',result.paired);
  }
  await tap('#replay-open');await page.waitForFunction(()=>Number(document.querySelector('#replay-time').value)>0);
  if(!process.argv.includes('--quick')){
    await snap('replay');
    await tap('#replay-close');
    for(const [width,height] of [[844,390],[320,568],[768,1024],[1366,768]]){
      await page.setViewportSize({width,height});await settle();await snap('view-'+width);
    }
  }
  if(root===resolve('.'))assert.ok(result.views.every(v=>v.overflow===0));
  assert.deepEqual(errors,[]);
} finally {
  console.log(JSON.stringify({...result,errors}));
  await browser.close();server.closeAllConnections();server.close();
}
