import assert from 'node:assert/strict';
import {createHarness} from './ui-fixture.mjs';
const h=createHarness([{id:'manual',email:'manual@example.test',status:'needs_manual',error_code:'email_otp_required'},{id:'other',email:'other@example.test',status:'pending'}]);
const {els,state,calls,flush,rowNode}=h;
state.running=true; state.active_ids=['other']; state.task_total=1; state.task_finished=0;
h.config.onStop=async()=>{state.running=false;state.active_ids=[];state.task_finished=1;};
await flush();
const action=rowNode('manual').children[5].children[0].children[0]; assert.equal(action.disabled,false,'manual row stays actionable while background queue runs'); action.click(); await flush(); assert.equal(els['verify-dialog'].open,true); assert.equal(els['verify-open'].disabled,false,'manual dialog can take over the queue'); els['verify-open'].click(); await flush(); const paths=calls.map(c=>c.path); assert(paths.includes('/api/stop')); const run=calls.filter(c=>c.path==='/api/run').at(-1); assert.deepEqual(JSON.parse(run.options.body),{ids:['manual'],workers:1,mode:'visible'}); console.log('PASS: manual verification can stop the background queue and open one visible official window');
