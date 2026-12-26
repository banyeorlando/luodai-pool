// Diagnostic only: WebGL wrappers and V8 sampling distort timing.
import { chromium } from './.browser/node_modules/playwright-core/index.mjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.argv[2] || '.');
const {createRoomServer} = await import(pathToFileURL(resolve(root,'server/http.mjs')));
const server = createRoomServer({assets:resolve(root,'dist')});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser = await chromium.launch({channel:'chrome',args:['--enable-gpu','--mute-audio']});
try {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:3});
  page.on('pageerror',e=>console.error(e.message));
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,120))});
  await page.addInitScript(()=>{
    const info=window.costs={};
    window.slow=[];
    const wrap=(proto,method)=>{
      const original=proto[method];
      if(!original)return;
      proto[method]=function(...args) {
        const a=performance.now();
        const out=original.apply(this,args);
        const b=performance.now(),ms=b-a;
        const cost=info[method]??={calls:0,ms:0};
        cost.calls++;cost.ms+=ms;
        if(ms>20) slow.push([method,Math.round(a),Math.round(ms)]);
        return out;
      };
    };
    for(const method of ['getContext','toDataURL'])wrap(HTMLCanvasElement.prototype,method);
    for(const method of ['getImageData','putImageData','fillText','drawImage'])wrap(CanvasRenderingContext2D.prototype,method);
    for(const method of ['compileShader','getShaderInfoLog','getProgramInfoLog','getProgramParameter','getShaderParameter','getActiveUniform','getUniformLocation','linkProgram','checkFramebufferStatus','getExtension','getParameter','getError','drawElements','drawArrays','texImage2D','texSubImage2D','texStorage2D','bufferData','getProgramParameter','useProgram','getAttribLocation','uniformMatrix4fv','generateMipmap','getActiveAttrib'].filter((v,i,a)=>a.indexOf(v)===i))wrap(WebGL2RenderingContext.prototype,method);
    window.marks=[];
    new PerformanceObserver(o=>{for(const e of o.getEntries())marks.push([e.entryType,e.name.slice(-30),Math.round(e.startTime),Math.round(e.duration)])}).observe({entryTypes:['longtask','resource','paint']});
  });
  const client=await page.context().newCDPSession(page);
  await client.send('Profiler.enable');
  await client.send('Profiler.setSamplingInterval',{interval:2000});
  await client.send('Profiler.start');
  await page.goto('http://127.0.0.1:'+server.address().port+'/',{timeout:120000});
  await page.waitForFunction(()=>document.querySelector('#scene canvas')?.width>300);
  const r=await page.evaluate(async()=>{
    for(let i=0;i<6;i++)await new Promise(requestAnimationFrame);
    return {at:performance.now(),dom:performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd,slow,costs,marks};
  });
  const {profile}=await client.send('Profiler.stop');
  r.v8=profile.nodes.sort((a,b)=>b.hitCount-a.hitCount).slice(0,18).map(n=>[n.callFrame.functionName,n.callFrame.url.split('/').at(-1),n.hitCount]);
  console.log(JSON.stringify(r));
} finally { await browser.close();server.closeAllConnections();server.close(); }
