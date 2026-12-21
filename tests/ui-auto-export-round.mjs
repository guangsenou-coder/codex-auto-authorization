import assert from 'node:assert/strict';
import {createHarness} from './ui-fixture.mjs';
const h=createHarness([
{id:'paid',email:'paid@example.test',status:'pending'},
{id:'free',email:'free@example.test',status:'pending'},
{id:'manual',email:'manual@example.test',status:'pending'},
{id:'previous',email:'previous@example.test',status:'success',plan_type:'plus',is_plus:true,exportable:true},
]);
const {els,state,calls,flush,context}=h;
const original=context.fetch;
context.fetch=async(path,options={})=>{if(path==='/api/run'){const v=JSON.parse(options.body);state.running=true;state.task_ids=v.ids;state.task_total=v.ids.length;state.task_finished=0;}return original(path,options);};
await flush();els['auto-export-round'].checked=true;els['run-btn'].click();await flush();
assert.equal(state.running,true);assert.equal(calls.filter(c=>c.path.startsWith('/api/export')).length,0);
Object.assign(state.accounts[0],{status:'success',plan_type:'plus',is_plus:true,exportable:true});
Object.assign(state.accounts[1],{status:'success',plan_type:'free',exportable:false});
Object.assign(state.accounts[2],{status:'needs_manual',error_code:'email_otp_required'});
state.running=false;state.task_finished=3;els['refresh-btn'].click();await flush();
const exports=calls.filter(c=>c.path.startsWith('/api/export'));
assert.equal(exports.length,1,'one automatic export after completion');
const params=new URL(exports[0].path,'http://localhost').searchParams;
assert.equal(params.get('ids'),'paid','only this round paid success, not prior successes/free/manual');
assert.equal(params.get('format'),'cockpit');assert.equal(h.blobs.length,1);
els['refresh-btn'].click();await flush();assert.equal(calls.filter(c=>c.path.startsWith('/api/export')).length,1,'polls never duplicate downloads');
console.log('PASS:auto-download completed round only, excludes prior/free/manual, no download before success or duplicate polling');
