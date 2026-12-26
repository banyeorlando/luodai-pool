// Exercise the shipped UI in a fresh Chrome profile. No game internals imported.
import assert from 'node:assert/strict';
import { chromium } from './.browser/node_modules/playwright-core/index.mjs';
const port = Number(process.argv[2] ?? 45181);
const origin = 'http://127.0.0.1:' + port + '/';
const browser = await chromium.launch({
  headless: true, channel: 'chrome', args: ['--disable-background-networking','--mute-audio','--enable-gpu'],
});
const report = { chrome: browser.version(), origin, results: [] };
try {
  for (const mode of process.argv.includes('--eight') ? ['eight'] : ['nine', 'eight']) {
    const errors = [], workers = [];
    const page = await browser.newPage({ viewport: {width: 1280, height: 800}, deviceScaleFactor: 1 });
    page.setDefaultTimeout(90_000);
    page.on('console', m => {
      if (m.type() === 'error' || m.type() === 'warning') console.error(m.type(),m.text().slice(0,200));
    });
    page.on('pageerror', err => errors.push(err.message));
    page.on('worker', worker => workers.push(new URL(worker.url()).pathname));
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    await page.addInitScript(() => {
      window.tasks = [];
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) window.tasks.push(Math.round(e.duration));
      }).observe({ type:'longtask', buffered:true });
      let n = 2601226;
      window.resetRackSeed = () => { n = 2601226; };
      Math.random = () => ((n = (Math.imul(n,1664525)+1013904223)>>>0) / 2**32);
    });
    const trace = process.argv.includes('--trace') ? await page.context().newCDPSession(page) : null;
    if (trace) {
      await trace.send('Profiler.enable');
      await trace.send('Profiler.setSamplingInterval', { interval: 2000 });
      await trace.send('Profiler.start');
    }
    const start = performance.now();
    const response = await page.goto(origin, { waitUntil:'domcontentloaded',timeout:90000 });
    assert.equal(response.status(), 200);
    console.error('DOM ready', mode, Math.round(performance.now()-start), errors);
    await page.locator('#scene canvas').waitFor();
    const readyMs = Math.round(performance.now() - start);
    console.error(mode, 'canvas ready', readyMs);
    if (trace) {
      const { profile } = await trace.send('Profiler.stop');
      const top = profile.nodes.sort((a,b) => b.hitCount - a.hitCount).slice(0,10);
      console.error(top.map(n=>[n.callFrame.functionName,n.callFrame.url.split('/').pop(),n.hitCount]));
    }
    const gl = await page.locator('#scene canvas').evaluate(el => {
      const gl = el.getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return gl && [gl.getParameter(gl.VERSION), ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'masked'];
    });
    console.error('renderer', gl);
    assert(gl && gl[0].includes('WebGL 2'));
    assert.equal(await page.locator('#scene-error').isVisible(), false);
    await page.locator('#sound-toggle').click();
    if (mode === 'eight') {
      await page.locator('#match-trigger').click();
      await page.locator('[data-mode="eight"]').click();
      await page.locator('[data-matchup="local"]').click();
      await page.locator('#match-apply').click();
    } else {
      // Make a reproducible short break so the opponent must place and shoot.
      await page.locator('#power').press('Home');
      assert.equal(await page.locator('#power').inputValue(), '5');
    }
    const match = await page.locator('#current-match').innerText();
    assert.match(match, mode === 'nine' ? /九球.*人机/ : /八球.*本地/);
    await page.evaluate(() => {
      const label = document.querySelector('#stage-caption');
      window.stages = [label.textContent];
      window.intervals = [];
      new MutationObserver(() => {
        if (label.textContent !== window.stages.at(-1)) window.stages.push(label.textContent);
      }).observe(label, { childList:true, characterData:true, subtree:true });
      let last = null;
      function sample(t) {
        if (label.textContent.includes('击球中')) {
          if (last != null) window.intervals.push(t - last);
          last = t;
        } else last = null;
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    console.error(match, 'ready');
    await page.locator('#shoot').click();
    await page.waitForFunction(() => window.stages.some(v => v.includes('击球中')));
    if (mode === 'nine') {
      await page.waitForFunction(() => window.stages.includes('电脑击球中'));
      assert(workers.some(url => url.includes('computer-worker')));
      await page.waitForFunction(() => !document.querySelector('#stage-caption').textContent.includes('击球中'));
    } else {
      await page.waitForFunction(() => !document.querySelector('#replay-open').disabled);
      await page.locator('#replay-open').click();
      await page.locator('#replay-controls').waitFor();
      await page.waitForFunction(() => Number(document.querySelector('#replay-time').value) > 0);
      await page.locator('#replay-close').click();
      await page.locator('#replay-controls').waitFor({ state: 'hidden' });
    }
    const { stages, intervals } = await page.evaluate(() => ({ stages, intervals }));
    intervals.sort((a,b) => a-b);
    const at = p => +(intervals[Math.ceil(p*intervals.length)-1] ?? 0).toFixed(3);
    const rafMs = { n: intervals.length, p50:at(.5), p95:at(.95), p99:at(.99), above25ms: intervals.filter(x=>x>25).length };
    assert(intervals.length > 0);
    assert.deepEqual(errors, []);
    report.results.push({ match, gl, readyMs, workers, stages, rafMs, errors });
    const tasks = await page.evaluate(() => window.tasks);
    report.results.at(-1).longestTasks = tasks.sort((a,b)=>b-a).slice(0,5);
    if (mode === 'eight' && process.argv.includes('--warm')) {
      const warmed = [], rounds = [];
      for (let k=0; k<3; k++) {
        await page.locator('#menu-trigger').click();
        await page.locator('#restart').click();
        await page.locator('#table-confirm').waitFor();
        await page.evaluate(() => window.resetRackSeed());
        await page.locator('#table-confirm button[value="confirm"]').click();
        await page.locator('#table-confirm').waitFor({ state:'hidden' });
        await page.waitForFunction(() => document.querySelector('#stage-caption').textContent.includes('开球'));
        await page.evaluate(() => { window.stages = []; window.intervals = []; window.tasks = []; });
        await page.locator('#shoot').click();
        await page.waitForFunction(() => window.stages.includes('击球中'));
        await page.waitForFunction(() => !document.querySelector('#replay-open').disabled);
        const snapshot = await page.evaluate(() => ({ intervals, stages, tasks }));
        warmed.push(...snapshot.intervals);
        rounds.push({ n:snapshot.intervals.length, stages:snapshot.stages, longTasks:snapshot.tasks });
        console.error('warm round',k,rounds.at(-1));
      }
      warmed.sort((a,b) => a-b);
      const q = p => +warmed[Math.ceil(p*warmed.length)-1].toFixed(3);
      report.results.at(-1).warm = { rounds, rafMs:{ n:warmed.length,p50:q(.5),p95:q(.95),p99:q(.99),
        max:q(1),above25ms:warmed.filter(x=>x>25).length } };
    }
    assert.deepEqual(errors, []);
    console.error(match, JSON.stringify(report.results.at(-1)));
    await page.close();
  }
} catch (error) {
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify(report,null,2));
  await browser.close();
}
