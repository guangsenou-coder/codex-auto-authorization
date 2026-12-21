import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHarness} from './ui-fixture.mjs';

const html=fs.readFileSync(new URL('../templates/index.html',import.meta.url),'utf8');
assert.match(html,/<div class="concurrency-control"[\s\S]*?<input id="workers" type="number" min="1" max="20" step="1" value="0"/);
assert(!/<details class="advanced">[\s\S]*?id="workers"/.test(html),'workers must not be hidden in advanced settings');
const h=createHarness([
  {id:'pending',email:'pending@example.test',status:'pending'},
  {id:'active',email:'active@example.test',status:'running'},
  {id:'business',email:'business@example.test',status:'success',plan_type:'self_serve_business_prolite',plan_label:'Business ProLite',plan_group:'Business',is_free:false,exportable:false},
  {id:'plus',email:'plus@example.test',status:'success',plan_type:'plus',plan_label:'Plus',is_plus:true,exportable:true},
]);
const {els,state,calls,config,flush}=h;
await flush();
assert.equal(els['worker-mode'].value,'auto','automatic is the default, not stale workers3');
assert.equal(els.workers.value,'1');assert(els.workers.disabled);
h.change('worker-mode','manual');
els['workers-5'].click();
assert.equal(els.workers.value,'5');
assert.equal(els['workers-configured'].textContent,'1','live summary previews effective count rather than pretending5eligible accounts');
assert.equal(els['workers-5'].attributes['aria-pressed'],'true');
assert(!calls.some(c=>c.path==='/api/run'),'setting concurrency must not start a real job');
assert.equal(els['export-count'].textContent,'1','Business ProLite excluded but its visible row and label retained');
assert.match(els['plus-count'].textContent,/Business ProLite.*不导出/);
assert(els['accounts-body'].children.some(row=>row.children[1].children[0].textContent==='business@example.test'));

Object.assign(state,{running:true,workers:8,mode:'background',task_total:85,task_finished:7,active_count:3,waiting_count:75,active_ids:['active'],task_ids:['active','pending']});
els['refresh-btn'].click();await flush();
assert.equal(els.workers.value,'8','running capacity from live server, not old user input');
assert(els.workers.disabled&&els['workers-3'].disabled,'cannot pretend to change an active generation');
assert.equal(els['workers-active'].textContent,'3');assert.equal(els['workers-waiting'].textContent,'75');
assert.match(els['workers-hint'].textContent,/本轮按 8 路/);assert.match(els['run-scope'].textContent,/本轮队列/);
assert.equal(els['stop-btn'].disabled,false);
Object.assign(state,{stopping:true,task_finished:84,active_count:1,waiting_count:0});
els['refresh-btn'].click();await flush();
assert.equal(els['queue-state'].textContent,'停止中');assert.equal(els['progress-percent'].textContent,'等待退出');
assert.equal(els.progress.hidden,true,'do not sell cancelled queue as99% success');
assert.match(els['progress-label'].textContent,/1 个运行中/);assert.equal(els['stopping-note'].hidden,false);
assert(els['stop-btn'].disabled&&els['run-btn'].disabled,'stop remains a live generation until worker cleanup completes');

Object.assign(state,{stopping:false,running:true,task_finished:7,active_count:3,waiting_count:75});
els['refresh-btn'].click();await flush();
config.onStop=()=>{state.stopping=true;};
const before=calls.filter(c=>c.path==='/api/stop').length;
els['stop-btn'].click();
assert.equal(els['stop-btn'].disabled,true,'disable duplicate stop before response');
els['stop-btn'].click();await flush();
assert.equal(calls.filter(c=>c.path==='/api/stop').length,before+1);
assert.equal(els['queue-state'].textContent,'停止中');
Object.assign(state,{running:false,stopping:true,active_count:0,waiting_count:0,task_finished:85});
els['refresh-btn'].click();await flush();
assert.equal(els['queue-state'].textContent,'空闲');assert.equal(els['stopping-note'].hidden,true);
assert.equal(els.workers.disabled,false);assert.equal(els.workers.value,'5','manual choice survives running snapshot8');assert.equal(els['stop-btn'].hidden,true);
assert.equal(els['progress-percent'].textContent,'100%','only a fully exited generation may show completion');
assert.equal(calls.filter(c=>c.path==='/api/run').length,0,'recovering control never automatically restarts stopped accounts');
console.log('PASS: visibleauto/default20cap andmanual1–20; presets do not auto-run; live configured/active/queued counts; stable running capacity; explicit stop state; no99% cancellation; no duplicate stop; honest idle after cleanup; Business ProLite excluded while label/record retained');
