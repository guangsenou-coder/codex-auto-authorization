/* B workbench: presentation and navigation only. No network requests or credential access. */
(() => {
 'use strict';
 if (document.body.classList.contains('b-workbench')) return;
 const $=id=>document.getElementById(id),q=s=>document.querySelector(s);
 if (!q('.app-header') || !$('accounts-body') || !q('.side-panel')) return;
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
 const btn=(id,text,fn,cls='quiet')=>{const e=el('button',cls,text);e.id=id;e.type='button';e.addEventListener('click',fn);return e};
 const set=(e,text)=>{if(e.textContent!==text)e.textContent=text};
 const main=q('main'),accounts=$('accounts-section'),side=q('.side-panel'),overview=q('.overview'),summary=q('.summary');
 const hero=el('section','b-hero');hero.setAttribute('aria-labelledby','b-title');
 const title=el('h2','','我的账号');title.id='b-title';
 const subtitle=el('p','b-subtitle');subtitle.id='b-subtitle';
 const live=btn('b-live-status','本机工作台',()=>openPanel('task'),'b-live-status');
 hero.append(title,subtitle,live);overview.before(hero);
 const panel=el('dialog','b-panel');panel.id='b-panel';panel.setAttribute('aria-labelledby','b-panel-title');
 const panelHead=el('div','b-panel-head'),panelTitle=el('h2','','账号处理');panelTitle.id='b-panel-title';
 const close=btn('b-close-panel','×',()=>panel.close(),'icon-button');close.setAttribute('aria-label','关闭操作面板');
 panelHead.append(panelTitle,close);
 const panelTabs=el('div','b-panel-tabs');panelTabs.setAttribute('aria-label','操作面板分类');
 for(const [key,label]of[['task','处理账号'],['export','导出结果']]){
  const b=btn('b-panel-'+key,label,()=>openPanel(key));b.dataset.panel=key;panelTabs.append(b)
 }
 panel.append(panelHead,panelTabs,side);document.body.append(panel);
 const guidance=el('details','b-guidance');guidance.append(el('summary','','下一步建议'),overview);q('.task-card').append(guidance);
 const stats=el('details','b-overview-summary');stats.append(el('summary','','查看账号统计'),summary);
 const management=q('.management'),manage=el('details','b-management');manage.id='b-manage';manage.append(el('summary','','账号管理'),management);accounts.append(manage);
 accounts.after(stats);
 const log=q('#logs-panel');if(log)stats.after(log);

 // Use the ORIGINAL export section and controls, so their state and handlers survive.
 const exportCard=$('export-card');exportCard.classList.add('b-export-dock');
 const exportIntro=el('div','b-export-intro');
 exportIntro.append(exportCard.querySelector('.section-heading'),exportCard.querySelector('.export-total'));
 const exportFields=el('div','b-export-fields');
 for(const id of ['export-scope-select','export-format']){
  const field=el('div','b-export-field');
  field.append(exportCard.querySelector('label[for="'+id+'"]'),$(id));exportFields.append(field);
 }
 const exportActions=el('div','b-export-actions');exportActions.append($('download-btn'),$('copy-btn'));
 const exportNotes=el('div','b-export-notes');exportNotes.append($('export-format-hint'),$('plus-count'),$('export-empty'));
 exportCard.append(exportIntro,exportFields,exportActions,exportNotes);
 hero.after(exportCard);
 exportCard.addEventListener('animationend',()=>exportCard.classList.remove('is-highlighted'));
 const autoNote=$('auto-export-round').parentElement.nextElementSibling;
 if(autoNote&&autoNote.textContent.startsWith('按下方选定格式'))autoNote.textContent=autoNote.textContent.replace('按下方选定格式','按主页面选定格式');
 const headerActions=q('.header-actions');
 headerActions.insertBefore(btn('b-open-task','处理账号',()=>openPanel('task')), $('open-import'));
 headerActions.insertBefore(btn('b-open-export','导出',()=>openPanel('export')), $('open-import'));
 const brand=q('.brand-mark');brand.textContent='›_';
 const brandHeading=q('.brand h1');brandHeading.textContent='Codex';
 brandHeading.append(el('span','','工作台'));
 const command=el('div','b-commandbar');command.id='b-commandbar';
 const filters=el('div','b-filters');filters.id='b-filters';filters.hidden=true;
 const toggle=btn('b-filter-toggle','筛选',()=>{filters.hidden=!filters.hidden;toggle.setAttribute('aria-expanded',String(!filters.hidden))},'b-filter-toggle');
 toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','b-filters');
 const tabs=$('filter-tabs'),toolbar=q('.list-toolbar'),search=q('.search-box');
 const runSlot=el('div','b-run-slot');runSlot.id='b-run-slot';
 // Move the real node. Its original action, disabled state and scoped counts remain authoritative.
 runSlot.append($('run-btn'));
 command.append(tabs,runSlot,search,toggle);
 const returnToRun=btn('b-return-to-run','返回列表 · 一键处理',()=>{
  panel.close();command.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth',block:'center'});
  if(!$('run-btn').disabled)$('run-btn').focus({preventScroll:true});
 },'secondary full');
 $('main-processing-actions').prepend(returnToRun);
 set($('b-open-task'),'处理设置');
 const filterLabel=el('label','','详细筛选');filterLabel.htmlFor='filter';filterLabel.append($('filter'));
 const sortLabel=el('label','','排序');sortLabel.htmlFor='sort';sortLabel.append($('sort'));
 filters.append(filterLabel,sortLabel,$('failure-export-btn'));
 toolbar.replaceWith(command,filters);
 const accountsHeading=accounts.querySelector('.section-heading');accountsHeading.classList.add('b-list-heading','sr-only');
 const origCaption=el('span','b-accessible-caption','账号列表，可按状态筛选，点击邮箱或更多查看完整原因。');
 origCaption.id='b-table-description';accounts.querySelector('table').setAttribute('aria-describedby','b-table-description');accounts.prepend(origCaption);
 const selection=$('selection-bar');command.after(filters,selection);
 const taskStrip=el('section','b-task-strip');taskStrip.id='b-task-strip';taskStrip.setAttribute('aria-label','本轮任务与处理范围');
 const taskTop=el('div','b-task-top'),scope=q('.task-scope'),taskTools=el('div','b-task-tools');
 taskTools.append(btn('b-inline-settings','处理设置',()=>openPanel('task'),'quiet'),$('stop-btn'));
 taskTop.append(scope,taskTools);taskStrip.append(taskTop,$('live-concurrency'),$('task-progress'),$('stopping-note'));
 selection.after(taskStrip);
 const waitingNotice=el('div','b-verification-note');waitingNotice.id='b-verification-note';waitingNotice.hidden=true;
 waitingNotice.append(el('span','b-note-symbol','!'),el('p','b-note-text'));
 waitingNotice.append(btn('b-show-verification','查看需验证账号',()=>$('tab-verify').click(),'quiet'));
 taskStrip.after(waitingNotice);
 const heads=Array.from(accounts.querySelector('thead tr').children),cols=Array.from(accounts.querySelector('colgroup').children);
 heads[1].textContent='账号';heads[2].textContent='状态';heads[3].textContent='套餐';heads[4].classList.add('b-original-reason');
 const updatedHead=el('th','b-updated-cell','最近更新');updatedHead.scope='col';
 accounts.querySelector('thead tr').replaceChildren(heads[0],heads[1],heads[3],heads[2],updatedHead,heads[5],heads[4]);
 cols[4].classList.add('b-original-reason');const updatedCol=el('col','b-updated-col');
 accounts.querySelector('colgroup').replaceChildren(cols[0],cols[1],cols[3],cols[2],updatedCol,cols[5],cols[4]);
 const dateLabel=value=>{
  if(!value)return '—';let input=value;
  // SQLite's existing timestamps without timezone are retained as local values.
  const date=new Date(input);if(!Number.isFinite(date.valueOf()))return '—';
  const now=new Date(),hh=String(date.getHours()).padStart(2,'0'),mm=String(date.getMinutes()).padStart(2,'0');
  const day=date.toDateString()===now.toDateString()?'今天':(date.getMonth()+1)+'月'+date.getDate()+'日';
  return day+' '+hh+':'+mm
 };
 function dressRows(){
  for(const row of $('accounts-body').children){
   if(row.dataset.bDressed)continue;
   const cells=Array.from(row.children);if(cells.length!==6)continue;
   row.dataset.bDressed='true';
   if(cells[3].textContent==='未完成登录（套餐待获取）'){cells[3].title=cells[3].textContent;cells[3].textContent='待获取';}
   const web=cells[2].querySelector('.web-result');if(web&&web.textContent==='网页版：未检查')web.classList.add('sr-only');
   cells[0].classList.add('b-check-cell');cells[2].classList.add('b-status-cell');cells[4].classList.add('b-original-reason');cells[5].classList.add('b-action-cell');
   const updated=el('td','b-updated-cell',dateLabel(row.getAttribute('data-updated-at')));
   updated.title=row.getAttribute('data-updated-at')||'暂无更新时间';
   cells[1].title=[cells[1].textContent,cells[4].textContent].join('\n');
   cells[4].id='b-reason-'+row.getAttribute('data-account-id');
   const reasonBlock=el('div','b-row-explanation');
   const reasonTitle=cells[4].getAttribute('data-reason-title');
   if(reasonTitle)reasonBlock.append(el('strong','b-reason-title',reasonTitle));
   for(const child of Array.from(cells[4].children))reasonBlock.append(child);
   const displayedReason=reasonBlock.querySelector('.row-reason');
   if(displayedReason&&row.getAttribute('data-blocked-email')==='true'){
    displayedReason.title=displayedReason.textContent;
    displayedReason.textContent='未配置邮箱收码，已跳过自动重试。需取得邮箱验证码后手动完成；2FA 不能替代。';
   }else if(displayedReason&&row.getAttribute('data-verification-history')==='true'){
    displayedReason.title=displayedReason.textContent;
    displayedReason.textContent='上次遇到邮箱验证，本轮中断未确认。建议先核实邮箱访问权限，再打开官方窗口。';
   }
   if(row.getAttribute('data-status')!=='success'){reasonBlock.id=cells[4].id+'-visible';cells[2].append(reasonBlock);}else{for(const child of Array.from(reasonBlock.children))cells[4].append(child);}
   const meta=cells[1].querySelector('.account-meta');
   if(meta)meta.classList.add('b-account-capability');
   if(row.getAttribute('data-blocked-email')==='true')row.classList.add('b-row-blocked');
   if(row.getAttribute('data-verification-history')==='true')row.classList.add('b-row-history');
   cells[1].querySelector('button').setAttribute('aria-describedby',row.getAttribute('data-status')!=='success'?reasonBlock.id:cells[4].id);
   row.replaceChildren(cells[0],cells[1],cells[3],cells[2],updated,cells[5],cells[4]);
  }
 }
 new MutationObserver(dressRows).observe($('accounts-body'),{childList:true});dressRows();
 // Counts come from the existing renderer; do not duplicate filtering decisions.
 const labels={all:'全部',exportable:'可导出',verify:'等验证',recoverable:'待处理',issues:'需检查'};
 for(const [key,label]of Object.entries(labels)){
  const button=$('tab-'+key);button.replaceChildren(el('span','b-tab-label',label),el('span','b-tab-count'));
 }
 function sync(){
  set(subtitle,'共 '+$('count-total').textContent+' 个账号 · '+$('last-updated').textContent.replace(/^刚刚更新 · /,'更新于 '));
  const state=$('queue-state').textContent;
  const connection=$('connection'),connected=!connection.classList.contains('disconnected')&&connection.textContent.includes('已连接');
  const active=$('workers-active').textContent,waiting=$('workers-waiting').textContent;
  set(live,!connected?connection.textContent:(state==='空闲'||state==='未开始'?'本机已连接 · 随时就绪':state+' · '+active+' 个运行中 · '+waiting+' 个排队'));
  live.classList.toggle('is-offline',!connected);
  live.classList.toggle('is-running',connected&&!['空闲','未开始'].includes(state));
  for(const key of Object.keys(labels)){
   const b=$('tab-'+key),count=b.querySelector('.b-tab-count'),value=b.getAttribute('data-count');
   if(value!==null)set(count,value);
  }
  const running=!['空闲','未开始'].includes(state);
  $('b-task-strip').classList.toggle('is-active',running);
  const verificationCount=Number($('tab-verify').getAttribute('data-count'))||0;
  const note=$('b-verification-note');note.hidden=!verificationCount;
  set(note.querySelector('p'),verificationCount+' 个账号需要完成验证。其中已确认需邮箱且未配置收码的，已跳过后台重试；邮箱码与 2FA 不同。');
  placeMarker();
 }
 let frame=0;const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;sync()})};
 for(const id of ['count-total','last-updated','queue-state','workers-active','workers-waiting','connection']){
  new MutationObserver(schedule).observe($(id),{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['class']})
 }
 for(const b of tabs.querySelectorAll('button')){
  new MutationObserver(schedule).observe(b,{attributes:true,attributeFilter:['class','aria-pressed','data-count']})
 }
 function placeMarker(){
  const selected=tabs.querySelector('button.active');if(!selected)return;
  const a=selected.getBoundingClientRect(),r=tabs.getBoundingClientRect();
  tabs.style.setProperty('--b-marker-x',(a.left-r.left+tabs.scrollLeft)+'px');
  tabs.style.setProperty('--b-marker-y',(a.top-r.top)+'px');
  tabs.style.setProperty('--b-marker-w',a.width+'px');
  tabs.style.setProperty('--b-marker-h',a.height+'px');
 }
 tabs.classList.add('b-has-marker');
 new ResizeObserver(schedule).observe(tabs);
 function openPanel(section){
  if(section==='export'){
   if(panel.open)panel.close();
   exportCard.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth',block:'center'});
   exportCard.classList.add('is-highlighted');
   return;
  }
  panel.dataset.section=section;set(panelTitle,section==='export'?'导出结果':'账号处理');
  for(const b of panelTabs.children){b.setAttribute('aria-pressed',String(b.dataset.panel===section));b.classList.toggle('active',b.dataset.panel===section)}
  if(!panel.open)panel.showModal();
  panel.scrollTop=0;
 }
 panel.addEventListener('click',e=>{if(e.target===panel){const r=panel.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)panel.close()}});
 // The old hero may navigate to a list filter from the drawer; reveal that list.
 $('hero-action').addEventListener('click',()=>{if(!document.querySelector('dialog[open]:not(#b-panel)')&&panel.dataset.section!=='export')panel.close()});
 for(const id of ['stat-all','stat-ready','stat-verify','stat-issues'])$(id).addEventListener('click',()=>accounts.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth',block:'start'}));
 const sentry=el('span','b-sticky-sentry');command.before(sentry);
 new IntersectionObserver(entries=>command.classList.toggle('is-stuck',!entries[0].isIntersecting),{rootMargin:'-12px 0px 0px 0px'}).observe(sentry);
 document.body.classList.add('b-workbench');
 sync();document.fonts.ready.then(schedule);
})();