import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

export class Element {
  constructor(tag='div') { this.tag=tag;this._value='';this.files=[];this.children=[];this.listeners={};this.attributes={};this.classes=new Set();this.disabled=false;this.hidden=false;this.textContent='';this.classList={toggle:(name,on)=>on===false?this.classes.delete(name):this.classes.add(name)}; }
  get value(){return this._value;}set value(v){this._value=v;if(this.tag==='input'&&v==='')this.files=[];}
  get textContent(){return this._textContent||'';}set textContent(value){this._textContent=String(value);}
  get lastElementChild(){return this.children.at(-1);}get firstElementChild(){return this.children[0];}
  append(...nodes){for(const n of nodes){if(n.tag==='fragment')this.append(...n.children);else{this.children.push(n);n.parent=this;}}}
  prepend(...nodes){for(const n of nodes.reverse()){n.parent=this;this.children.unshift(n);}}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);if(this.tag==='select'&&!nodes.some(n=>n.value===this.value))this.value=nodes[0]?.value||'';}
  addEventListener(event,fn){(this.listeners[event]??=[]).push(fn);}
  setAttribute(name,value){this.attributes[name]=value;}
  dispatch(event){for(const fn of this.listeners[event]||[])fn({target:this});}
  click(){if(!this.disabled)this.dispatch('click');}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
  showModal(){this.open=true;}close(){this.open=false;this.dispatch('close');}
  scrollIntoView(){}focus(){this.focused=true;}
}
export function createHarness(rows){
  const root=new URL('../',import.meta.url),html=fs.readFileSync(new URL('templates/index.html',root),'utf8');
  const els={};for(const m of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)){assert(!els[m[2]],`duplicate ${m[2]}`);els[m[2]]=new Element(m[1]);}
  Object.assign(els.filter,{value:'all'});els.sort.value='original';els.workers.value='0';els['worker-mode'].value='auto';els['page-size'].value='20';els['export-scope-select'].value='all';els['hide-import'].checked=true;
  const state={ok:true,accounts:rows,summary:{total:rows.length,plus_ready:rows.filter(a=>a.plan_type==='plus').length,team_ready:rows.filter(a=>a.plan_type==='team').length},web_checks:{},web_queue:{running:false,task_ids:[],active_ids:[],task_total:0,task_finished:0,active_count:0,waiting_count:0,workers:3,worker_mode:'manual',worker_limit:20},running:false,mode:'background',workers:3,worker_mode:'manual',worker_limit:20,csrf_token:'SYNTHETIC_CSRF',task_ids:[],active_ids:[],task_total:0,task_finished:0,formats:[{id:'cockpit',label:'Cockpit',can_copy:true},{id:'cpa_zip',label:'CPA ZIP',can_copy:false},{id:'sub2api',label:'sub2api',can_copy:true}]};
  const calls=[],timers=[],blobs=[],clipboard=[],sidePanel=new Element(),overview=new Element();
  const config={preview:{ok:true,detected:2,new_count:1,duplicates:1,errors:[],rows:[{email:'new@example.test',has_totp:false,duplicate:false},{email:'old@example.test',has_totp:true,duplicate:true}]},getLogs:{ok:true,events:[],last_id:0},throwState:false,onStop:null,onWebStop:null,importRows:null};
  const fetch=async(path,options={})=>{
    calls.push({path,options});if(config.throwState&&path==='/api/state')throw new TypeError('synthetic network failure');
    let data=state;
    if(path.startsWith('/api/logs'))data=config.getLogs;
    if(path==='/api/import-preview')data=config.preview;
    if(['/api/import','/api/import-file'].includes(path)){const imported=config.importRows||[{id:'new_import',email:'new@example.test',status:'pending',has_totp:false}];state.accounts.push(...imported);data={ok:true,imported:imported.length,skipped:config.preview.duplicates||0,errors:[],imported_ids:imported.map(a=>a.id)};}
    if(path==='/api/account/update'){const values=JSON.parse(options.body),row=state.accounts.find(r=>r.id===values.id);row.status='pending';row.error_code='';data={ok:true};}
    if(path==='/api/stop'&&config.onStop)await config.onStop();
    if(path==='/api/web/stop'&&config.onWebStop)await config.onWebStop();
    return {ok:true,status:200,headers:{get:(name)=>name==='Content-Type'?'application/json':null},json:async()=>data,text:async()=>JSON.stringify([{synthetic:true}]),blob:async()=>new Blob(['SYNTHETIC_ONLY'])};
  };
  const context={window:{},document:{getElementById:id=>els[id]||null,querySelector:selector=>selector==='.side-panel'?sidePanel:selector==='.overview'?overview:null,createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment'),body:new Element()},fetch,navigator:{clipboard:{writeText:async(text)=>clipboard.push(text)}},setTimeout:(f,ms)=>{const timer={f,ms};timers.push(timer);return timer;},clearTimeout(){},AbortController,FormData,URLSearchParams,URL:{createObjectURL:blob=>{blobs.push(blob);return'blob:synthetic';},revokeObjectURL(){}},Blob,Set,Map,Date,Error,TypeError,Object,Number,JSON,String,Promise};
  // The B-layout creates this optional export opener at runtime, not in index.html.
  // Verify its real creation site, then model that one dynamic button in the unit harness.
  const layout=fs.readFileSync(new URL('static/workbench-b.js',root),'utf8');
  assert(layout.includes("btn('b-open-export','导出',()=>openPanel('export'))"),'missing dynamic export opener creation');
  els['b-open-export']=new Element('button');
  vm.createContext(context);
  for(const file of ['static/workspace-model.js','static/app.js']){const js=fs.readFileSync(new URL(file,root),'utf8');assert(!js.includes('innerHTML')&&!js.includes('localStorage'),'do not cache credentials or inject HTML');for(const m of js.matchAll(/\$\("([^"\n]+)"\)/g))assert(els[m[1]],`missing id ${m[1]}`);vm.runInContext(js,context);}
  const flush=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
  const rowNode=(id)=>els['accounts-body'].children.find(r=>r.attributes['data-account-id']===id);
  const select=(id)=>{const check=rowNode(id).children[0].children[0];check.checked=!check.checked;check.dispatch('change');};
  const change=(id,value,event='change')=>{els[id].value=value;els[id].dispatch(event);};
  return {els,state,calls,timers,blobs,clipboard,config,context,flush,rowNode,select,change};
}
