import assert from 'node:assert/strict';
import {createHarness} from './ui-fixture.mjs';
const h=createHarness([
 {id:'pending',email:'<img src=x onerror=alert(1)>@example.test',status:'pending'},
 {id:'plus',email:'plus@example.test',status:'success',plan_type:'plus',is_plus:true,exportable:true},
 {id:'team',email:'team@example.test',status:'success',plan_type:'team',is_team:true,exportable:true},
 {id:'free',email:'free@example.test',status:'success',plan_type:'free',exportable:false},
 {id:'deactivated',email:'gone@example.test',status:'failed',error_code:'account_deactivated'},
 {id:'totp',email:'totp@example.test',status:'failed',error_code:'totp_rejected'},
 {id:'manual',email:'manual@example.test',status:'needs_manual',error_code:'email_otp_required'},
 {id:'network',email:'network@example.test',status:'failed',error_code:'navigation_failed'},
]);
const {els,calls,flush,change,select,rowNode}=h;
await flush();assert(calls.every(c=>!c.options.method),'startup is read-only');assert(!calls.some(c=>c.path.startsWith('/api/logs')),'logs lazy-loaded');
assert.equal(els['count-ready'].textContent,'2');assert.equal(els['count-verify'].textContent,'1');assert.equal(els['runnable-count'].textContent,'4 个');assert.equal(els['task-progress'].hidden,true,'no lifetime 100%');
assert.equal(rowNode('pending').children[1].children[0].textContent,'<img src=x onerror=alert(1)>@example.test','email rendered literally');
els['run-btn'].click();await flush();let runs=calls.filter(c=>c.path==='/api/run');let body=JSON.parse(runs.at(-1).options.body);assert.deepEqual(body.ids,['pending','totp','manual','network']);assert.equal(body.mode,'background');assert.equal(body.workers,'auto');
change('worker-mode','manual');change('workers','20');els['run-btn'].click();await flush();assert.equal(els['confirm-dialog'].open,true,'high concurrency gets explicit confirmation');els['confirm-accept'].click();await flush();assert.equal(JSON.parse(calls.filter(c=>c.path==='/api/run').at(-1).options.body).workers,20);
const priorRuns=calls.filter(c=>c.path==='/api/run').length;rowNode('manual').children[5].children[0].children[0].click();await flush();assert(els['verify-dialog'].open);assert.equal(calls.filter(c=>c.path==='/api/run').length,priorRuns,'guide does not start login');assert.match(els['verify-instructions'].textContent,/验证器动态码不能代替/);
els['verify-open'].click();await flush();body=JSON.parse(calls.filter(c=>c.path==='/api/run').at(-1).options.body);assert.deepEqual(body.ids,['manual']);assert.equal(body.mode,'visible');assert.equal(body.workers,1);assert.equal(calls.filter(c=>c.path==='/api/run').at(-1).options.headers['X-CSRF-Token'],'SYNTHETIC_CSRF');els['close-verify'].click();
rowNode('totp').children[5].children[0].children[0].click();await flush();assert(els['edit-dialog'].open);assert.equal(els['edit-password'].value,'');assert.equal(els['edit-totp'].value,'');change('edit-password','SYNTHETIC_REPLACEMENT','input');assert.equal(els['save-edit'].disabled,false);els['save-edit'].click();await flush();assert.equal(h.state.accounts.find(a=>a.id==='totp').status,'pending');assert.equal(els['edit-password'].value,'');assert.equal(els['edit-totp'].value,'');assert(!els['edit-dialog'].open);
change('filter','plan_free');assert.equal(els['export-count'].textContent,'2','export scope default is explicit all, not a hidden filter');change('export-scope-select','filtered');assert.equal(els['export-count'].textContent,'0');assert(els['download-btn'].disabled&&els['copy-btn'].disabled);const before=calls.filter(c=>c.path.startsWith('/api/export')).length;els['copy-btn'].click();await flush();assert.equal(calls.filter(c=>c.path.startsWith('/api/export')).length,before);
change('export-scope-select','all');change('export-format','cpa_zip');assert(els['copy-btn'].disabled);change('export-format','cockpit');assert.equal(h.clipboard.length,0);els['copy-btn'].click();await flush();assert.equal(h.clipboard.length,1);const exported=new URL(calls.filter(c=>c.path.startsWith('/api/export')).at(-1).path,'http://localhost').searchParams.get('ids');assert.equal(exported,'plus,team');
change('filter','all');select('deactivated');els['failure-export-btn'].click();await flush();const report=JSON.parse(await h.blobs.at(-1).text());assert.equal(report.length,1);assert('next_step'in report[0]);assert(!('password'in report[0]));assert(!('totp_secret'in report[0]));
els['delete-btn'].click();await flush();assert.equal(els['confirm-dialog'].open,true);assert.match(els['confirm-description'].textContent,/永久删除/);els['confirm-cancel'].click();await flush();assert(!calls.some(c=>c.path==='/api/delete'));
console.log('PASS: explicit scopes; no auto-login/copy; only recoverable jobs; direct verification with one account; correction without old secrets; high-concurrency confirmation; Plus/Team-only export; FREE blocked; safe problem report; cancellable deletion; CSRF; no fake lifetime progress');
