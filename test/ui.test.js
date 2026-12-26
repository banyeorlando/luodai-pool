import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');

test('menu can reach match selection and both player turns have a text cue',()=>{
  assert.match(html, /id="menu-match"[^>]*aria-controls="match-select"/);
  assert.equal(html.match(/class="turn-flag"/g)?.length,2);
  assert.match(html,/id="setup-rule"[^>]*aria-live="polite"/);
});
test('room errors are associated with the input and accessible without a tooltip',()=>{
  assert.match(html,/id="room-code"[^>]*aria-describedby="room-format room-lobby-status"/);
  assert.match(html,/id="room-format">[^<]*6/);
  assert.match(html,/id="room-join"[^>]*novalidate/);
});
test('motion can be disabled and the replay clock is silent during playback',()=>{
  const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');
  assert.match(css,/prefers-reduced-motion:\s*reduce/);
  assert.match(html,/id="replay-time-value"[^>]*aria-live="off"/);
});
test('the fallback planner stays out of the first page module graph',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.doesNotMatch(main,/^import .* from '.\/computer\.js';/m);
  assert.match(main,/import\('\.\/computer\.js'\)/);
});
test('first paint communicates loading and decorative preloads yield to the entry scripts',()=>{
  assert.match(html, /id="boot-status" role="status"/);
  assert.equal((html.match(/fetchpriority="low"/g)??[]).length,4);
});
test('only a finished guide changes a still frame, including a null result',async()=>{
  const guides=await import('../src/shot-guide.js');
  for(const result of [null, {hit:1}]){
    function* trace(){yield;yield;return result;}
    const preview={trace:trace(),prediction:null};
    const run=()=>guides.advanceGuide(preview,0);
    assert.equal(run(),false);
    assert.equal(run(),false);
    assert.equal(run(),true);
    assert.equal(preview.prediction,result);
    assert.equal(preview.trace,null);
    assert.equal(run(),false);
  }
});
