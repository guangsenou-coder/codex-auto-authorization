import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// A small deterministic DOM for layout contracts only, never a user browser.
const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('templates/index.html', root), 'utf8');
const layout = fs.readFileSync(new URL('static/workbench-b.js', root), 'utf8');
const observers=[], callbacks=[], frames=[], io=[];
let passes=0, created=0;
function notify(target,type,name) {
  for(const observer of observers) for(const registration of observer.registrations) {
    const {node,options}=registration;
    let within=target===node;
    if(!within && options.subtree) for(let p=target.parentNode;p;p=p.parentNode) if(p===node){within=true;break;}
    if(within && options[type] && (type!=='attributes' || !options.attributeFilter || options.attributeFilter.includes(name))) {
      if(!observer.pending){observer.pending=true;callbacks.push(()=>{observer.pending=false;observer.callback([]);});}
    }
  }
}
function flush() {
  let turns=0;
  while(callbacks.length||frames.length){
    if(++turns>150)throw new Error('Observer/frame loop detected');
    while(callbacks.length)callbacks.shift()();
    if(frames.length)frames.shift()(16*turns);
  }
  return turns;
}
function decode(s){return s.replace(/&(?:amp|lt|gt|quot|#39|#10);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&#10;':'\n'})[x]);}
class Element {
 constructor(tag){this.tagName=tag.toUpperCase();this.childNodes=[];this.parentNode=null;this.attributes={};this.listeners={};this._text='';this.open=false;this.hidden=false;this.disabled=false;this.scrollLeft=0;this.scrollTop=0;this.uid=++created;this.style={setProperty:(n,v)=>{this.styles??={};this.styles[n]=v;notify(this,'attributes','style');}};this.classList={contains:n=>this.className.split(/\s+/).includes(n),add:(...names)=>{this.className=[...new Set([...this.className.split(/\s+/).filter(Boolean),...names])].join(' ')},remove:(...names)=>{this.className=this.className.split(/\s+/).filter(n=>!names.includes(n)).join(' ')},toggle:(n,on)=>{const add=on===undefined?!this.classList.contains(n):on;add?this.classList.add(n):this.classList.remove(n);return add;}};this.dataset=new Proxy({}, {get:(_,n)=>this.getAttribute('data-'+String(n).replace(/[A-Z]/g,c=>'-'+c.toLowerCase()))??undefined,set:(_,n,v)=>{this.setAttribute('data-'+String(n).replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),String(v));return true;}});}
 get children(){return this.childNodes;}
 get parentElement(){return this.parentNode;}get nextElementSibling(){const p=this.parentNode;return p?.children[p.children.indexOf(this)+1]||null;}
 get id(){return this.attributes.id||'';}set id(v){this.setAttribute('id',v);}
 get className(){return this.attributes.class||'';}set className(v){this.setAttribute('class',v);}
 get textContent(){return this._text+this.childNodes.map(n=>n.textContent).join('');}
 set textContent(v){for(const n of this.childNodes)n.parentNode=null;this.childNodes=[];this._text=String(v);notify(this,'childList');}
 setAttribute(n,v){this.attributes[n]=String(v);if(n==='hidden')this.hidden=true;if(n==='disabled')this.disabled=true;notify(this,'attributes',n);}
 getAttribute(n){return Object.hasOwn(this.attributes,n)?this.attributes[n]:null;}
 append(...nodes){for(const n of nodes){if(n.parentNode){const p=n.parentNode;p.childNodes.splice(p.childNodes.indexOf(n),1);notify(p,'childList');}n.parentNode=this;this.childNodes.push(n);}notify(this,'childList');}
 appendChild(n){this.append(n);return n;}
 prepend(...nodes){for(const n of nodes.reverse()){if(n.parentNode){const p=n.parentNode;p.childNodes.splice(p.childNodes.indexOf(n),1);notify(p,'childList');}n.parentNode=this;this.childNodes.unshift(n);}notify(this,'childList');}
 insertBefore(n,before){if(n===before)return n;if(n.parentNode){const p=n.parentNode;p.childNodes.splice(p.childNodes.indexOf(n),1);notify(p,'childList');}const at=this.childNodes.indexOf(before);assert(at>=0);n.parentNode=this;this.childNodes.splice(at,0,n);notify(this,'childList');return n;}
 before(...nodes){for(const n of nodes)this.parentNode.insertBefore(n,this);}
 after(...nodes){let previous=this;for(const n of nodes){const p=previous.parentNode;const next=p.childNodes[p.childNodes.indexOf(previous)+1];if(next)p.insertBefore(n,next);else p.append(n);previous=n;}}
 replaceWith(...nodes){this.before(...nodes);this.remove();}
 remove(){if(this.parentNode){const p=this.parentNode;p.childNodes.splice(p.childNodes.indexOf(this),1);this.parentNode=null;notify(p,'childList');}}
 replaceChildren(...nodes){for(const n of this.childNodes)n.parentNode=null;this.childNodes=[];this._text='';this.append(...nodes);}
 addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
 dispatch(type,extra={}){const event={target:this,clientX:50,clientY:50,defaultPrevented:false,preventDefault(){this.defaultPrevented=true},...extra};for(const fn of this.listeners[type]||[])fn(event);return event;}
 click(){if(!this.disabled)this.dispatch('click');}
 showModal(){this.open=true;this.modalCalls=(this.modalCalls||0)+1;this.setAttribute('open','');}
 close(){this.open=false;delete this.attributes.open;this.dispatch('close');}
 scrollIntoView(options){this.lastScroll=options;}
 getBoundingClientRect(){const i=this.parentNode?.children.indexOf(this)||0;return{left:i*90,top:5,right:i*90+80,bottom:45,width:80,height:40};}
 matches(selector){
  const not=selector.match(/:not\(([^)]+)\)/);if(not){selector=selector.replace(not[0],'');if(this.matches(not[1]))return false;}
  for(const [,name,value]of selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)){if(name==='open'?!this.open:this.getAttribute(name)===null)return false;if(value!==undefined&&this.getAttribute(name)!==value)return false;}
  selector=selector.replace(/\[[^\]]+\]/g,'');const tag=selector.match(/^[\w-]+/);if(tag&&this.tagName!==tag[0].toUpperCase())return false;
  const id=selector.match(/#([\w-]+)/);if(id&&this.id!==id[1])return false;
  return [...selector.matchAll(/\.([\w-]+)/g)].every(([,c])=>this.classList.contains(c));
 }
 querySelectorAll(selector){const parts=selector.trim().split(/\s+/),out=[];const walk=e=>{for(const n of e.children){if(n.matches(parts.at(-1))){let p=n.parentNode,index=parts.length-2;while(index>=0&&p){if(p.matches(parts[index]))index--;p=p.parentNode;}if(index<0)out.push(n);}walk(n);}};walk(this);return out;}
 querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
const tree=new Element('document'),stack=[tree],voidTags=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
for(const token of html.match(/<!--[^]*?-->|<(?:(?:"[^"]*"|'[^']*')|[^'">])*>|[^<]+/g)||[]){
 if(token.startsWith('<!--')||token.startsWith('<!'))continue;
 if(token.startsWith('</')){const name=token.match(/^<\/([\w-]+)/)?.[1]?.toUpperCase();while(stack.length>1){const n=stack.pop();if(n.tagName===name)break;}continue;}
 if(token.startsWith('<')){const match=token.match(/^<([\w-]+)/);if(!match)continue;const e=new Element(match[1]);const attr=token.slice(match[0].length,-1);for(const [,name,dq,sq,bare]of attr.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))e.setAttribute(name,decode(dq??sq??bare??''));stack.at(-1).append(e);if(!voidTags.has(match[1].toLowerCase()))stack.push(e);}
 else stack.at(-1)._text+=decode(token);
}
const document={body:tree.querySelector('body'),head:tree.querySelector('head'),createElement:tag=>new Element(tag),getElementById:id=>tree.querySelector('#'+id),querySelector:s=>tree.querySelector(s),fonts:{ready:{then(fn){frames.push(fn)}}}};
const originalIds=new Map(tree.querySelectorAll('[id]').map(n=>[n.id,n]));
const tbody=document.getElementById('accounts-body');let rowClicks=0;
function row(id){const tr=new Element('tr');tr.setAttribute('data-account-id',id);tr.setAttribute('data-updated-at','2026-12-23T09:00:00');tr.setAttribute('data-status','needs_manual');tr.setAttribute('data-blocked-email','true');const cells=Array.from({length:6},()=>new Element('td'));for(let i=0;i<6;i++)cells[i]._text='cell-'+i;const reasonText=new Element('div');reasonText.className='row-reason';reasonText.textContent='Synthetic original reason';cells[4].append(reasonText);cells[4].setAttribute('data-reason-title','需要邮箱验证码 · 未配置收码');const email=new Element('button');email.textContent='synthetic@example.test';cells[1].append(email);const button=new Element('button');button.addEventListener('click',()=>rowClicks++);cells[5].append(button);tr.append(...cells);tr.originalCells=cells;tr.action=button;return tr;}
const first=row('synthetic-a');tbody.append(first);
document.getElementById('queue-state').textContent='空闲';document.getElementById('count-total').textContent='1';
const context=vm.createContext({document,MutationObserver:class {constructor(callback){this.callback=callback;this.registrations=[];observers.push(this);}observe(node,options){assert(node);this.registrations.push({node,options});}},ResizeObserver:class {constructor(callback){this.callback=callback;}observe(node){assert(node);}},IntersectionObserver:class {constructor(callback){this.callback=callback;io.push(this);}observe(node){this.node=node;}},requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},matchMedia:()=>({matches:true}),Date,console,fetch(){throw new Error('Network forbidden');}});
function check(name,fn){fn();passes++;console.log('PASS '+name);}
vm.runInContext(layout,context,{timeout:1000});flush();
check('every original ID remains unique on the same original node',()=>{const ids=tree.querySelectorAll('[id]');assert.equal(new Set(ids.map(n=>n.id)).size,ids.length);for(const[id,n]of originalIds)assert.equal(document.getElementById(id),n,id);});
check('six original cells and original action listener preserved in seven-column order',()=>{assert.equal(first.children.length,7);const c=first.originalCells;assert.deepEqual(first.children.filter(n=>n!==first.children[4]),[c[0],c[1],c[3],c[2],c[5],c[4]]);first.action.click();assert.equal(rowClicks,1);assert(first.children[6].classList.contains('b-original-reason'));});
check('newly rendered rows are dressed exactly once with bounded observer work',()=>{const fresh=row('synthetic-b');tbody.replaceChildren(fresh);assert(flush()<10);assert.equal(fresh.children.length,7);const same=[...fresh.children];flush();assert.deepEqual(fresh.children,same);fresh.action.click();assert.equal(rowClicks,2);});
check('moved search/filter/sort and original sidebar survive with identity intact',()=>{assert.equal(document.getElementById('search'),originalIds.get('search'));assert.equal(document.getElementById('filter').parentNode.parentNode.id,'b-filters');assert.equal(document.getElementById('sort').parentNode.parentNode.id,'b-filters');assert.equal(tree.querySelector('.side-panel').parentNode.id,'b-panel');});
check('task drawer preserved while export navigation reveals the inline original section',()=>{
 const p=document.getElementById('b-panel'),card=document.getElementById('export-card');
 document.getElementById('b-open-task').click();assert(p.open);assert.equal(p.dataset.section,'task');
 document.getElementById('b-open-export').click();assert(!p.open);assert.equal(card.parentNode.tagName,'MAIN');
 assert(card.classList.contains('b-export-dock'));assert.equal(card.lastScroll.block,'center');
 document.getElementById('b-open-task').click();assert(p.open);
 document.getElementById('b-panel-export').click();assert(!p.open);
 document.getElementById('b-open-task').click();document.getElementById('b-close-panel').click();assert(!p.open);
});
check('filter disclosure retains authoritative hidden and aria-expanded',()=>{const f=document.getElementById('b-filters'),t=document.getElementById('b-filter-toggle');assert(f.hidden);t.click();assert(!f.hidden);assert.equal(t.getAttribute('aria-expanded'),'true');t.click();assert(f.hidden);assert.equal(t.getAttribute('aria-expanded'),'false');});
check('tab attribute changes settle without marker observer cycles',()=>{const tab=document.getElementById('tab-exportable');tab.setAttribute('data-count','7');tab.classList.add('active');assert(flush()<10);assert.equal(tab.querySelector('.b-tab-count').textContent,'7');const tabs=tree.querySelector('#filter-tabs');assert(tabs.styles['--b-marker-w']);assert(tabs.classList.contains('b-has-marker'));const css=fs.readFileSync(new URL('static/workbench-b.css',root),'utf8');for(const suffix of ['x','y','w','h'])assert(css.includes('var(--b-marker-'+suffix+','));assert(css.includes('.filter-tabs.b-has-marker'));});
check('second layout invocation adds no duplicate layout nodes',()=>{const count=tree.querySelectorAll('[id]').length;vm.runInContext(layout,context,{timeout:1000});flush();assert.equal(tree.querySelectorAll('[id]').length,count);});
check('actual export-navigation helper reveals original inline export before scrolling',()=>{
 const app=fs.readFileSync(new URL('static/app.js',root),'utf8');
 const helper=app.match(/  function revealExportPanel\(\) \{[^\n]+/)[0];
 context.$=id=>document.getElementById(id);
 const panel=document.getElementById('b-panel');panel.close();
 vm.runInContext(helper+'\nrevealExportPanel();',context,{timeout:1000});
 assert(!panel.open);assert.equal(document.getElementById('export-card').parentNode.tagName,'MAIN');
 assert.equal(document.getElementById('export-card').lastScroll.block,'nearest');
});
check('offline/reconnected status follows existing connection text and class',()=>{
 const connection=document.getElementById('connection'),live=document.getElementById('b-live-status');
 connection.className='connection connected';connection.textContent='本机已连接';assert(flush()<10);
 assert.match(live.textContent,/已连接/);assert(!live.classList.contains('is-offline'));
 connection.className='connection disconnected';connection.textContent='连接中断，自动重连中';assert(flush()<10);
 assert.equal(live.textContent,connection.textContent);assert(live.classList.contains('is-offline'));assert(!live.classList.contains('is-running'));
 connection.textContent='正在连接…';assert(flush()<10);assert.equal(live.textContent,'正在连接…');
 connection.className='connection connected';connection.textContent='本机已连接';document.getElementById('queue-state').textContent='运行中';document.getElementById('workers-active').textContent='1';document.getElementById('workers-waiting').textContent='2';assert(flush()<10);
 assert.equal(live.textContent,'运行中 · 1 个运行中 · 2 个排队');assert(live.classList.contains('is-running'));assert(!live.classList.contains('is-offline'));
});
check('visible blocker is linked to original email button for accessibility',()=>{
 for(const row of tbody.children){const email=row.originalCells[1].querySelector('button'),reason=row.querySelector('.b-row-explanation');assert.equal(email.getAttribute('aria-describedby'),reason.id);assert.equal(document.getElementById(reason.id),reason);assert(reason.textContent.includes('未配置邮箱收码'));assert(row.originalCells[2].querySelector('.b-row-explanation')===reason);}
});
check('original heading remains present but screen-reader-only',()=>{
 const heading=originalIds.get('accounts-title').parentNode.parentNode;assert(heading.classList.contains('sr-only'));assert.equal(document.getElementById('accounts-title'),originalIds.get('accounts-title'));
});

check('original export listeners and enabled/disabled state survive movement',()=>{
 for(const id of ['download-btn','copy-btn']){
  const n=originalIds.get(id);assert.equal(document.getElementById(id),n);assert.equal(n.disabled,true);
  assert.equal(n.parentNode.className,'b-export-actions');
  let calls=0;n.addEventListener('click',()=>calls++);n.click();assert.equal(calls,0);
  n.disabled=false;n.click();assert.equal(calls,1);n.disabled=true;
 }
 for(const id of ['export-scope-select','export-format']){
  const n=originalIds.get(id);assert.equal(document.getElementById(id),n);assert.equal(n.parentNode.className,'b-export-field');
 }
 assert.equal(document.getElementById('auto-export-round'),originalIds.get('auto-export-round'));
});
check('fusion decorative script has no business/network/clipboard operations',()=>{
 const color=fs.readFileSync(new URL('static/workbench-color.js',root),'utf8');
 assert(!/fetch\(|XMLHttpRequest|localStorage|clipboard|\/api\//.test(color));
 assert(color.includes('createSilkGPU'));assert(color.includes('wakeField'));assert(color.includes('prefers-reduced-motion'));
 assert(!color.includes('placeMarker'));assert(!color.includes('filter-tabs'));
});
check('one-click is the original live control in the toolbar, not a proxy or clone',()=>{
 const n=originalIds.get('run-btn');
 assert.equal(document.getElementById('run-btn'),n);
 assert.equal(n.parentNode.id,'b-run-slot');
 assert.equal(n.parentNode.parentNode.id,'b-commandbar');
 let calls=0;n.addEventListener('click',()=>calls++);
 n.disabled=true;n.click();assert.equal(calls,0);
 n.disabled=false;n.click();assert.equal(calls,1);n.disabled=true;
 assert.equal(document.getElementById('b-open-task').textContent,'处理设置');
});
check('progress, queue counts and original stop control remain in main task strip',()=>{for(const id of ['stop-btn','task-progress','live-concurrency','run-scope','stopping-note'])assert(document.getElementById('b-task-strip').querySelector('#'+id)===originalIds.get(id));});
check('inline processing settings opens same original task drawer',()=>{document.getElementById('b-inline-settings').click();assert(document.getElementById('b-panel').open);document.getElementById('b-close-panel').click();});
console.log(`RESULT State UX DOM ${passes}/17 passed; synthetic in-memory only`);
