import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
// Existing synthetic harness assumes every optional lookup is in the static template.
// B creates this opener dynamically; do not alter the production code or original fixture.
registerHooks({load(url,context,nextLoad){const result=nextLoad(url,context);if(url!==new URL('./ui-fixture.mjs',import.meta.url).href)return result;let source=typeof result.source==='string'?result.source:Buffer.from(result.source).toString('utf8');const before='assert(els[m[1]],`missing id ${m[1]}`)';assert(source.includes(before));return {...result,source:source.replace(before,'assert(els[m[1]] || m[1] === "b-open-export",`missing id ${m[1]}`)')};}});
const {createHarness}=await import('./ui-fixture.mjs');
const rows=[
 {id:'cancelEmail',email:'cancel@example.test',status:'cancelled',error_code:'email_otp_required',has_mail_code:false},
 {id:'pendingEmail',email:'pending-mail@example.test',status:'pending',error_code:'email_otp_required',has_mail_code:false},
 {id:'manualEmail',email:'manual@example.test',status:'needs_manual',error_code:'email_otp_required',has_mail_code:false},
 {id:'hasMail',email:'linked@example.test',status:'needs_manual',error_code:'email_otp_required',has_mail_code:true},
 {id:'fresh',email:'fresh@example.test',status:'pending',has_mail_code:false},
 {id:'timeout',email:'timeout@example.test',status:'failed',error_code:'timeout',has_mail_code:false},
 {id:'closed',email:'closed@example.test',status:'failed',error_code:'browser_closed',has_mail_code:false},
 {id:'plus',email:'plus@example.test',status:'success',plan_type:'plus',is_plus:true,error_code:'email_otp_required',has_mail_code:false},
 {id:'dead',email:'dead@example.test',status:'failed',error_code:'account_deactivated'},
];
const h=createHarness(rows);await h.flush();const M=h.context.window.WorkspaceModel;
for(const id of ['cancelEmail','pendingEmail','manualEmail']){
 const a=rows.find(a=>a.id===id);assert(M.blockedEmail(a));assert(!M.backgroundEligible(a));assert(!M.recoverable(a));assert(M.needsVerification(a));assert.equal(M.label(a),'需要邮箱验证码');assert.equal(M.remedy(a).kind,'verify');assert.match(M.remedy(a).text,/未配置收码/);assert(!M.matches(a,'recoverable'));
 const node=h.rowNode(id);assert.equal(node.attributes['data-blocked-email'],'true');assert.equal(node.attributes['data-has-mail-code'],'false');assert.match(node.children[4].attributes['data-reason-title'],/未配置收码/);
}
assert(M.backgroundEligible(rows[3]));assert(M.recoverable(rows[3]));assert.equal(M.remedy(rows[3]).kind,'run');
for(const id of ['fresh','timeout','closed'])assert(M.backgroundEligible(rows.find(a=>a.id===id)),'missing mailbox alone is not a challenge');
assert(!M.blockedEmail(rows[7]));assert(!M.needsVerification(rows[7]));assert.equal(M.label(rows[7]),'可导出');assert.equal(M.remedy(rows[7]).kind,'export');
assert.equal(M.challengeCode({status:'failed',error_code:'timeout',last_challenge_code:'email_otp_required'}),'','do not invent unsupported history metadata');
assert.match(h.els['run-btn'].textContent,/4 个 .*全池/);assert.match(h.els['run-scope'].textContent,/不随列表筛选变化/);assert.match(h.els['run-scope'].textContent,/3 个缺邮箱收码/);
h.change('filter','recoverable');h.els['run-btn'].click();await h.flush();let run=h.calls.filter(c=>c.path==='/api/run').at(-1);assert.deepEqual(JSON.parse(run.options.body).ids,['hasMail','fresh','timeout','closed'],'global action remains independent of filtering');
h.change('filter','all');h.select('cancelEmail');h.select('plus');assert(h.els['run-btn'].disabled);assert.match(h.els['run-scope'].textContent,/所选 2 个.*可处理 0 个.*1 个缺邮箱收码/);const count=h.calls.filter(c=>c.path==='/api/run').length;h.els['run-btn'].click();await h.flush();assert.equal(h.calls.filter(c=>c.path==='/api/run').length,count);
h.els['clear-selection'].click();h.select('cancelEmail');h.select('fresh');assert.match(h.els['run-btn'].textContent,/1 个 .*所选/);h.els['run-btn'].click();await h.flush();assert.deepEqual(JSON.parse(h.calls.filter(c=>c.path==='/api/run').at(-1).options.body).ids,['fresh']);
h.els['clear-selection'].click();const action=h.rowNode('cancelEmail').children[5].children[0].children[0];action.click();await h.flush();assert(h.els['verify-dialog'].open);assert.match(h.els['verify-instructions'].textContent,/未配置收码/);assert.equal(h.calls.filter(c=>c.path==='/api/run').length,count+1,'row opens guide, never blindly requeues');
h.els['close-verify'].click();h.select('cancelEmail');assert(!h.els['web-check-btn'].disabled,'first independent web check remains available');h.els['web-check-btn'].click();await h.flush();assert.deepEqual(JSON.parse(h.calls.filter(c=>c.path==='/api/web/run').at(-1).options.body).ids,['cancelEmail']);
h.state.web_checks.cancelEmail={status:'email_otp_required'};h.els['refresh-btn'].click();await h.flush();assert(h.els['web-check-btn'].disabled,'confirmed web mailbox block is not auto retried');assert.match(h.els['web-check-scope'].textContent,/网页已确认需邮箱且未配置收码/);assert(!h.rowNode('cancelEmail').children[5].children[0].children[1].disabled,'manual website continuation remains available');
const historical={status:'cancelled',error_code:'',has_mail_code:false,verification_history:{source:'previous_attempt',code:'email_otp_required',observed_at:'2026-12-23T10:00:00'}};
assert(M.backgroundEligible(historical),'history-only metadata is advisory, not a current block');assert(!M.blockedEmail(historical));assert.equal(M.remedy(historical).kind,'verify');assert.match(M.remedy(historical).text,/不代表本轮/);assert.match(M.label(historical),/上次需邮箱/);
assert.equal(M.verificationHistory({...historical,status:'failed',error_code:'invalid_password'}),null,'new concrete failure must not be obscured by advisory history');assert.equal(M.verificationHistory({...historical,status:'success'}),null);assert.equal(M.verificationHistory({...historical,status:'running'}),null);
assert.equal(rows[7].status,'success');assert.match(h.els['download-btn'].textContent,/1 个/);assert(!h.els['copy-btn'].disabled);
console.log('PASS: 12 state/UX scenarios: challenge precedence, no-link skip, fresh unknown eligible, success preserved, global/selected scope, manual guide, independent first web check, blocked repeat web, export controls. Synthetic only.');
