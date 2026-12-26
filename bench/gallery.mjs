// Build a local comparison page from the actual device screenshots.
import { chromium } from './.browser/node_modules/playwright-core/index.mjs';
import { join, resolve, relative, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFile, mkdir } from 'node:fs/promises';
const [before,after,out]=process.argv.slice(2).map(s=>resolve(s));
const entries=[['portrait','开球与计分牌'],['menu','对局菜单'],['match','玩法和对手'],['room','联机房间'],['replay','单杆回放'],['view-320','小屏控制'],['view-844','手机横屏'],['view-768','平板'],['view-1366','桌面']];
await mkdir(out,{recursive:true});
const pagePath = join(out,'index.html');
const render = (name,title)=>'<section id="'+name+'"><h2>'+title+'</h2><div>'+[before,after].map((dir,i)=>{
  const url=relative(dirname(pagePath),join(dir,name+'.png')).split('/').map(encodeURIComponent).join('/');
  return '<figure><figcaption>'+(i?'实验版':'基线 · ba300d3')+'</figcaption><a href="'+url+'"><img alt="'+title+'" src="'+url+'"></a></figure>';
}).join('')+'</div></section>';
await writeFile(pagePath,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>落袋 · 界面对照</title>
<style>
body{margin:0 auto;max-width:1500px;color:#f4efdf;background:#081513;font:16px system-ui}
h1,h2{text-align:center;font-family:"Songti SC",serif;color:#ecc17c}
h1{margin:46px 0}h2{margin:0;padding:20px 0 0;font-size:24px}
section{background:#112321;padding:0 16px 20px;margin:0 auto 32px;width:fit-content;max-width:100%;box-sizing:border-box}
div{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0;min-width:0}figcaption{padding:10px;text-align:center}
figure+figure figcaption{color:#89e3cb}img{display:block;max-width:100%;margin:auto}a{color:inherit}
</style><h1>落袋 · 界面对照</h1>`+entries.map(e=>render(...e)).join('')+'</html>');
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage({viewport:{width:1500,height:1050}});
  await page.goto(pathToFileURL(pagePath).href);
  if(!await page.evaluate(()=>[...document.images].every(im=>im.naturalWidth)))throw Error('Incomplete screenshot set');
  for(const name of ['portrait','menu','match','room','replay','view-844'])
    await page.locator('#'+name).screenshot({path:join(out,name+'.jpg'),type:'jpeg',quality:82});
}finally{await browser.close();}
