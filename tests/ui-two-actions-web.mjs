import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHarness} from './ui-fixture.mjs';
const html=fs.readFileSync(new URL('../templates/index.html',import.meta.url),'utf8');
const actions=html.match(/<div id="main-processing-actions"[\s\S]*?<\/div>/)?.[0]||'';
assert.equal((actions.match(/<button\b/g)||[]).length,2,'only two main processing actions');
assert.match(actions,/id="run-btn"/);assert.match(actions,/id="web-check-btn"/);
for(const id of ['run-all-btn','retry-all-btn','verify-auto-btn','verify-email-btn','verify-email-background-btn','open-chatgpt-many','open-chatgpt-web'])assert(!html.includes(`id="${id}"`),`retired duplicate ${id}`);
assert(!html.includes('再填写已有的验证器长期密钥'),'never tell users to submit long-term 2FA seed to website');
const h=createHarness([
{id:'email',email:'email@example.test',status:'needs_manual',error_code:'email_otp_required'},
{id:'cancelled',email:'cancelled@example.test',status:'cancelled',error_code:'cancelled'},
{id:'failed',email:'failed@example.test',status:'failed',error_code:'invalid_password'},
{id:'dead',email:'dead@example.test',status:'failed',error_code:'account_deactivated'},
{id:'plus',email:'plus@example.test',status:'success',plan_type:'plus',is_plus:true,exportable:true},
{id:'active',email:'active@example.test',status:'running'},
]);
const {els,state,calls,flush,select,rowNode,change,config}=h;
await flush();assert.equal(els['stop-btn'].hidden,true);
assert.match(els['run-btn'].textContent,/一键处理账号 · 2 个/);
assert.match(els['web-check-btn'].textContent,/邮箱账号登录网页版检查 · 3 个/);
assert.match(rowNode('cancelled').children[2].children[0].textContent,/待继续（上次已中断）/);
assert.match(rowNode('dead').children[2].children[0].textContent,/Codex 提示停用/);
const oauthBefore=JSON.stringify(state.accounts);
els['web-check-btn'].click();await flush();
let run=calls.filter(c=>c.path==='/api/web/run').at(-1);
assert.deepEqual(JSON.parse(run.options.body),{ids:['email','cancelled','failed'],workers:'auto'});
assert(!calls.some(c=>c.path==='/api/run'),'website button never silently reruns Codex OAuth');
assert.equal(JSON.stringify(state.accounts),oauthBefore,'website check does not rewrite OAuth status/plan');
select('email');els['web-check-btn'].click();await flush();run=calls.filter(c=>c.path==='/api/web/run').at(-1);assert.deepEqual(JSON.parse(run.options.body).ids,['email'],'explicit selection wins');
els['clear-selection'].click();select('plus');assert(!els['web-check-btn'].disabled,'explicit website checks can recheck OAuth-success accounts');els['web-check-btn'].click();await flush();assert.deepEqual(JSON.parse(calls.filter(c=>c.path==='/api/web/run').at(-1).options.body).ids,['plus']);els['clear-selection'].click();select('dead');els['web-check-btn'].click();await flush();assert.deepEqual(JSON.parse(calls.filter(c=>c.path==='/api/web/run').at(-1).options.body).ids,['dead'],'explicit selected OAuth deactivation can be checked independently');els['clear-selection'].click();select('active');assert(els['web-check-btn'].disabled);assert.match(els['web-check-btn'].textContent,/0 个/,'zero eligible selected must not silently check all');
els['clear-selection'].click();select('email');const beforeBlocked=calls.filter(c=>c.path==='/api/run').length;assert(els['run-btn'].disabled,'known email challenge without mailbox is not auto retried');els['run-btn'].click();await flush();assert.equal(calls.filter(c=>c.path==='/api/run').length,beforeBlocked);assert.match(els['run-scope'].textContent,/缺邮箱收码/);
// A configured link preserves the original permitted background path; manual official verification remains a separate action.
state.accounts.find(a=>a.id==='email').has_mail_code=true;els['refresh-btn'].click();await flush();assert(!els['run-btn'].disabled);els['run-btn'].click();await flush();assert.deepEqual(JSON.parse(calls.filter(c=>c.path==='/api/run').at(-1).options.body).ids,['email'],'email challenge with mailbox remains eligible');state.accounts.find(a=>a.id==='email').has_mail_code=false;els['refresh-btn'].click();await flush();
els['clear-selection'].click();
state.web_checks={
 email:{status:'login_success',identity_verified:true,checked_email:'email@example.test',plan_type:'plus',message:'verified'},
 cancelled:{status:'timeout',identity_verified:false,plan_type:'unknown'},
 failed:{status:'login_success',identity_verified:false,checked_email:'failed@example.test',plan_type:'plus'},
 dead:{status:'account_deactivated',identity_verified:false},
};
els['refresh-btn'].click();await flush();
assert.match(rowNode('email').children[2].children[1].textContent,/网页版：可登录 · Plus/);
assert.equal(rowNode('email').children[2].children[0].textContent,'需要邮箱验证码','OAuth and website result are independent');
assert.match(rowNode('cancelled').children[2].children[1].textContent,/超时，尚未确认/);
assert.match(rowNode('failed').children[2].children[1].textContent,/尚未确认/,'unverified success cannot appear green');
assert.match(rowNode('dead').children[2].children[1].textContent,/官网明确停用/);
assert.equal(els['export-count'].textContent,'1','website-only Plus never becomes OAuth-export eligible');
state.web_queue={running:true,workers:20,active_count:20,waiting_count:3,task_total:23,task_finished:0,task_ids:['email'],active_ids:['email']};
els['refresh-btn'].click();await flush();
assert.equal(els['workers-active'].textContent,'20');assert.equal(els['workers-waiting'].textContent,'3');assert.equal(els['stop-btn'].hidden,false);assert.equal(els['queue-state'].textContent,'网页检查中');
config.onWebStop=()=>{state.web_queue.stopping=true;};els['stop-btn'].click();await flush();assert(calls.some(c=>c.path==='/api/web/stop'));assert(els['stop-btn'].disabled);
console.log('PASS: exactly two main operations, selected/default unresolved scopes, real web endpoint, separate identity-verified website results, interrupted-not-dead semantics, web concurrency/stop, no fake export or popup tabs');
