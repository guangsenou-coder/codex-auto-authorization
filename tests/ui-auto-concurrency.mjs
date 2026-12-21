import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHarness} from './ui-fixture.mjs';

const rows=(n,prefix='pending')=>Array.from({length:n},(_,i)=>({id:`${prefix}${i}`,email:`${prefix}${i}@example.test`,status:'pending'}));
const body=(h,path)=>JSON.parse(h.calls.filter(c=>c.path===path).at(-1).options.body);
const refresh=async h=>{h.els['refresh-btn'].click();await h.flush();};
const html=fs.readFileSync(new URL('../templates/index.html',import.meta.url),'utf8');
assert.match(html,/<select id="worker-mode"[^>]*><option value="auto" selected>/);
assert.match(html,/id="workers" type="number" min="1" max="20"/);
assert(!html.includes('1–50')&&!html.includes('默认 3 路'));

// Account count determines both action-specific previews and the server-side auto request.
for(const count of [0,1,2,8,20,21,85]) {
  const h=createHarness(rows(count));await h.flush();
  const expected=Math.min(count,20), M=h.context.window.WorkspaceModel;
  assert.equal(M.effectiveWorkers(count),expected);
  assert.equal(h.els['worker-mode'].value,'auto');
  assert.equal(h.els.workers.value,String(expected),`auto preview${count}`);
  assert(h.els.workers.disabled&&h.els['worker-presets'].hidden);
  assert.equal(h.els['workers-configured'].textContent,String(expected));
  assert.match(h.els['run-btn'].textContent,new RegExp(`${count} 个 · 自动 ${expected} 路`));
  assert.match(h.els['web-check-btn'].textContent,new RegExp(`${count} 个 · 自动 ${expected} 路`));
  assert(!h.calls.some(c=>c.options.method),'startup and count selection must stay read-only');
  h.els['run-btn'].click();h.els['web-check-btn'].click();await h.flush();
  if(!count){assert(h.els['run-btn'].disabled&&h.els['web-check-btn'].disabled);assert(!h.calls.some(c=>c.options.method));continue;}
  assert.equal(body(h,'/api/run').workers,'auto');
  assert.equal(body(h,'/api/run').ids.length,count);
  assert.notEqual(h.els['confirm-dialog'].open,true,'auto cap20 never adds a manual confirmation');
  // The synthetic harness leaves queues idle; run the separate web action after busy clears.
  h.els['web-check-btn'].click();await h.flush();
  assert.equal(body(h,'/api/web/run').workers,'auto');assert.equal(body(h,'/api/web/run').ids.length,count);
}

// Selected website candidates may include success/deactivation; OAuth previews must not count them.
{
  const h=createHarness([...rows(2),{id:'plus',email:'plus@example.test',status:'success',plan_type:'plus',is_plus:true,exportable:true},{id:'dead',email:'dead@example.test',status:'failed',error_code:'account_deactivated'}]);await h.flush();
  h.select('plus');h.select('dead');
  assert.equal(h.els.workers.value,'0');assert(h.els['run-btn'].disabled);
  assert.match(h.els['web-check-btn'].textContent,/2 个 · 自动 2 路/);
  h.select('pending0');assert.equal(h.els.workers.value,'1');assert.match(h.els['web-check-btn'].textContent,/3 个 · 自动 3 路/);
  h.els['run-btn'].click();await h.flush();assert.deepEqual(body(h,'/api/run').ids,['pending0']);
  h.els['web-check-btn'].click();await h.flush();assert.deepEqual(body(h,'/api/web/run').ids,['pending0','plus','dead']);
  h.els['clear-selection'].click();assert.equal(h.els.workers.value,'2');
}

// Old queue capacities1/2/3 must never become next batch settings; live numbers remain truthful.
{
  const h=createHarness(rows(85));await h.flush();
  for(const oldWorkers of [1,2,3]) {
    Object.assign(h.state,{running:true,workers:oldWorkers,worker_mode:'manual',task_total:85,task_finished:0,active_count:oldWorkers,waiting_count:85-oldWorkers});await refresh(h);
    assert.equal(h.els.workers.value,String(oldWorkers));assert(h.els['worker-mode'].disabled);assert.equal(h.els['worker-mode'].value,'auto');
    assert.equal(h.els['workers-configured'].textContent,String(oldWorkers));assert.match(h.els['workers-hint'].textContent,new RegExp(`本轮按 ${oldWorkers} 路运行（手动）`));
    Object.assign(h.state,{running:false,active_count:0,waiting_count:0});await refresh(h);
    assert.equal(h.els.workers.value,'20');assert.equal(h.els['worker-mode'].value,'auto');assert(h.els.workers.disabled);
  }
  // Manual is an explicit opt-in and survives live effective-count changes.
  h.change('worker-mode','manual');assert(!h.els.workers.disabled&&!h.els['worker-presets'].hidden);
  h.els['workers-8'].click();assert.equal(h.els.workers.value,'8');assert.equal(h.els['worker-mode'].value,'manual');
  assert.equal(h.els['workers-8'].attributes['aria-pressed'],'true');
  h.els['run-btn'].click();await h.flush();assert.equal(body(h,'/api/run').workers,8);
  Object.assign(h.state,{running:true,workers:2,worker_mode:'manual',active_count:2,waiting_count:0,task_total:2});await refresh(h);
  assert.equal(h.els.workers.value,'2');Object.assign(h.state,{running:false,active_count:0});await refresh(h);assert.equal(h.els.workers.value,'8');
  for(const invalid of ['0','21','50','1.5','-1','','x']) {
    h.change('workers',invalid);const prior=h.calls.filter(c=>c.path==='/api/run').length;
    h.els['run-btn'].click();await h.flush();assert.equal(h.calls.filter(c=>c.path==='/api/run').length,prior,`reject manual${invalid}`);assert.match(h.els['notice-text'].textContent,/1–20/);
  }
  h.change('worker-mode','auto');assert.equal(h.els.workers.value,'20');h.els['run-btn'].click();await h.flush();assert.equal(body(h,'/api/run').workers,'auto');
  const reloaded=createHarness(rows(85));await reloaded.flush();assert.equal(reloaded.els['worker-mode'].value,'auto');assert.equal(reloaded.els.workers.value,'20');
}

// Import-and-start uses20fresh rows, not85existing rows; no manual confirmation, no unrelated retries.
{
  const h=createHarness(rows(85,'old'));await h.flush();
  h.config.preview={ok:true,detected:22,new_count:20,duplicates:2,errors:[],rows:rows(20,'fresh').map(a=>({...a,has_totp:true,has_mail_code:true,duplicate:false}))};
  h.config.importRows=rows(20,'fresh');
  h.els['open-import'].click();h.change('import-text','SYNTHETIC_ACCOUNTS_ONLY','input');h.els['preview-btn'].click();await h.flush();
  assert.match(h.els['import-start-btn'].textContent,/新增 20 个 · 自动 20 路/);
  assert.match(h.els['import-workers-hint'].textContent,/仅处理本次新增 20 个，自动 20 路/);
  h.els['import-start-btn'].click();await h.flush();
  assert.notEqual(h.els['confirm-dialog'].open,true);assert.deepEqual(body(h,'/api/run'),{ids:rows(20,'fresh').map(a=>a.id),workers:'auto',mode:'background'});
  assert.equal(h.state.accounts.length,105);assert(h.state.accounts.slice(0,85).every(a=>a.status==='pending'));
  // Preview uses new_count, never detected count, duplicates, or global account count.
  for(const count of [0,1,2,8,20,21,85]) {
    h.config.preview={ok:true,detected:count+85,new_count:count,duplicates:85,errors:[],rows:[]};
    h.els['open-import'].click();h.change('import-text',`SYNTHETIC_PREVIEW_${count}`,'input');h.els['preview-btn'].click();await h.flush();
    assert.equal(h.els['import-start-btn'].disabled,count===0);
    if(count)assert.match(h.els['import-start-btn'].textContent,new RegExp(`新增 ${count} 个 · 自动 ${Math.min(count,20)} 路`));
  }
}
// The optional manual branch is capped before every request, including import writes.
{
  const h=createHarness(rows(21));await h.flush();h.change('worker-mode','manual');h.els['workers-20'].click();
  assert.equal(h.els['worker-mode'].value,'manual');assert.equal(h.els.workers.value,'20');
  h.els['web-check-btn'].click();await h.flush();assert.equal(h.els['confirm-dialog'].open,true);
  h.els['confirm-accept'].click();await h.flush();assert.equal(body(h,'/api/web/run').workers,20);
  h.change('workers','50');const webBefore=h.calls.filter(c=>c.path==='/api/web/run').length;
  h.els['web-check-btn'].click();await h.flush();assert.equal(h.calls.filter(c=>c.path==='/api/web/run').length,webBefore);assert.match(h.els['notice-text'].textContent,/1–20/);
  h.els['open-import'].click();h.change('import-text','SYNTHETIC_MANUAL_IMPORT','input');h.els['preview-btn'].click();await h.flush();
  const importsBefore=h.calls.filter(c=>c.path==='/api/import').length;
  h.els['import-start-btn'].click();await h.flush();assert.equal(h.calls.filter(c=>c.path==='/api/import').length,importsBefore,'invalidmanual does not save import before reporting invalidworkers');
  h.change('workers','8');assert.match(h.els['import-start-btn'].textContent,/新增 1 个 · 手动 1 路/);
  h.els['import-start-btn'].click();await h.flush();assert.equal(body(h,'/api/run').workers,8);assert.deepEqual(body(h,'/api/run').ids,['new_import']);
}
console.log('PASS:auto boundaries0/1/2/8/20/21/85; auto payloads for main/web/import; explicit scoped counts; ignore stale1/2/3; actual live numbers; manual1–20 validation and preservation; reload defaultsauto; import20fresh vs85old; no startup or auto-confirm login side effects');
