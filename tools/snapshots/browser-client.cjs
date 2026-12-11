'use strict';
const {validate}=require('./schema.cjs');
const {validatePublishedHistory}=require('./retention.cjs');
const {plan}=require('./activity.cjs');
const {createViewAdapter}=require('../presentation/contract-dashboard.cjs');
const {approvedPlayerDestination}=require('../presentation/form-entry.cjs');

// Only the same-origin public artifact can supply either live data or history.
function install(root,config){
 if(!config||Object.keys(config).join(',')!=='snapshot'||config.snapshot!=='./data/snapshot.json')throw Error('Same-origin snapshot required');
 const retryMs=900000;
 let degraded=false,current=null,lastFile=null,historyOnly=false,pending=null,expiry=0,timer=null,acceptedAt=-1,acceptedRevision=-1,activityTimer=null;
 const emit=name=>root.document.dispatchEvent(new root.Event(name));
 const fresh=()=>current&&Date.now()<expiry;
 function clear(){
  current=null;
  root.clearTimeout(timer);
  root.clearTimeout(activityTimer);
  const note=root.document.getElementById('staticSnapshotNotice');
  if(note)note.textContent='Competition snapshot expired or unavailable. Refresh to retry.';
  emit('perfectpick:unavailable');
 }
 function scheduleExpiry(){
  root.clearTimeout(timer);
  if(Number.isFinite(expiry))timer=root.setTimeout(checkExpiry,Math.min(2147483647,Math.max(1,expiry-Date.now())));
 }
 function checkExpiry(){
  if(!current)return;
  if(fresh()){scheduleExpiry();return;}
  try{show(lastFile,validatePublishedHistory(lastFile,Date.now()));}
  catch{clear();return;}
  emit('perfectpick:refresh');
 }
 function scheduleRefresh(interval){
  root.clearTimeout(activityTimer);
  if(interval<21600000)activityTimer=root.setTimeout(refresh,Math.max(retryMs,interval));
 }
 function show(file,model){
  lastFile=file;
  historyOnly=model.prizes.staticFreshness?.historyOnly===true;
  const official=approvedPlayerDestination(file.payload.form);
  if(official&&(historyOnly||!model.form.available)){
   model.form={available:true,url:official,label:'Open official Form',message:'Check entry availability on the official Form. Reopening does not reset game cutoffs or authorize public picks.'};
  }
  const freshness=root.document.getElementById('staticSnapshotNotice');
  if(freshness){
   const captured=historyOnly?file.capturedAt:model.prizes.staticFreshness?.sourceObservedAt;
   if(captured){
    const when=new Date(captured).toLocaleString('en-US',{timeZone:'America/Los_Angeles',timeZoneName:'short'});
    freshness.textContent=historyOnly?`Published history as of ${when}. Live updates are unavailable.`:`Snapshot checked ${when}. Scores reflect the latest available Sheet read; score-update time is not provided. Valid for up to six hours.`;
   }else freshness.textContent='Verified short-lived competition snapshot.';
  }
  current=createViewAdapter(model,()=>Date.now());
  expiry=model.expiresAt;
  scheduleExpiry();
  scheduleRefresh(historyOnly?retryMs:plan(file.payload,Date.now()).intervalMs);
  const control=root.document.getElementById('submitPicks'),note=root.document.getElementById('submitPicksNote');
  if(control&&note){
   const form=model.form,link=root.document.createElement(form.available?'a':'button');
   link.id='submitPicks';
   link.className='submit-picks';
   link.textContent=historyOnly?(form.available?form.label:'Form status unavailable'):'Submit Picks';
   if(form.available&&approvedPlayerDestination({url:form.url,verified:true,approvedForPlayers:true})){
    link.href=form.url;
    link.target='_blank';
    link.rel='noopener noreferrer';
   }else link.disabled=true;
   link.setAttribute('aria-describedby','submitPicksNote');
   control.replaceWith(link);
   note.textContent=historyOnly&&!form.available?'Live entry status is unavailable.':form.message;
  }
 }
 async function request(force=false){
  if(current&&!fresh())checkExpiry();
  if(pending)return pending;
  if(fresh()&&!force)return current;
  emit('perfectpick:loading');
  pending=(async()=>{
   for(let attempt=0;attempt<3;attempt++){
    if(attempt)await new Promise(r=>root.setTimeout(r,attempt===1?400:1200));
    const controller=new root.AbortController(),timeout=root.setTimeout(()=>controller.abort(),10000);
    try{
     const expected=new URL(config.snapshot,root.location.href);
     const res=await root.fetch(expected.href,{signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error'});
     if(!res.ok||res.url!==expected.href||!/^application\/json\b/i.test(res.headers.get('content-type')||''))throw Error();
     const text=await res.text();if(text.length>2000000)throw Error();
     const file=JSON.parse(text),now=Date.now();
     let model;
     try{model=validate(file,now);}catch{model=validatePublishedHistory(file,now);}
     const at=Date.parse(file.generatedAt),revision=file.payload.snapshot.revision;
     if(at<acceptedAt||revision<acceptedRevision)throw Error();
     show(file,model);
     acceptedAt=at;
     acceptedRevision=revision;
     degraded=false;
     return current;
    }catch{if(attempt===2)throw Error('Snapshot unavailable');}
    finally{root.clearTimeout(timeout);}
   }
  })().catch(()=>{
   if(current&&!fresh())checkExpiry();
   if(fresh()){
    degraded=true;
    if(historyOnly)scheduleRefresh(retryMs);
    else emit('perfectpick:degraded');
    return current;
   }
   clear();
   throw Error('Competition data unavailable');
  }).finally(()=>{pending=null;emit('perfectpick:settled');});
  return pending;
 }
 async function refresh(){
  if(pending){await pending.catch(()=>{});return;}
  const previous=lastFile,wasHistory=historyOnly;
  try{
   await request(true);
   if(!degraded&&(!historyOnly||!wasHistory||previous?.generatedAt!==lastFile.generatedAt))emit('perfectpick:refresh');
  }catch{}
 }
 const adapter={kind:'live',get:async(...args)=>(await request()).get(...args)};
 for(const name of ['buildMatchView','buildWeeklyPrize','resolveMonthlyChampion'])adapter[name]=(...args)=>{
  if(current&&!fresh())checkExpiry();
  if(!current)throw Error('Competition data unavailable');
  return current[name](...args);
 };
 Object.defineProperty(root,'PerfectPickPreview',{value:Object.freeze(adapter),writable:false,configurable:false});
 root.document.addEventListener('DOMContentLoaded',()=>root.document.getElementById('refreshResults')?.addEventListener('click',refresh));
 root.document.addEventListener('visibilitychange',()=>{if(!root.document.hidden&&(!fresh()||historyOnly))return refresh();});
 root.setInterval(refresh,21600000);
}
module.exports={install};
