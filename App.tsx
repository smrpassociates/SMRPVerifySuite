import {useEffect,useMemo,useRef,useState} from 'react';import * as XLSX from 'xlsx';import QRCode from 'qrcode';
import type {AppState,DateType,Engagement,ManagementAction,ModuleKind,Partner,Rec,ReviewStatus,SamplingConfig,ThirdPartyConfirmation} from './types';import {defaultDateType,defaultSampling,emptyControl,emptySigning,uid} from './types';
import {actionCounts,applySampling,derivedActionStatus,fmtDate,migrateState,restoreBackup,samplingCoverage,samplingMethodologyText,SAMPLING_METHOD_LABELS,selectSample,tpCounts,tpFollowUpOverdue,verificationStarted} from './lib/features';
import {BRAND,activePartners,groupBy,groupVariance,emailBody,hashPin,inr,invalidateIfChanged,isException,makeSalt,normUdin,num,periodText,shareSubject,shareText,summaryOnlyText,totals,trySign,validUdin,varianceTotals} from './lib/core';
import {FIELD_LABELS,FIELDS,IMPORT_MAX_ROWS,VERIFY_PAGE_SIZE,analyzeDuplicates,autoMap,detectHeaderRow,importSizeAssessment,reconcile,rowsToRecords,type Field} from './lib/importer';
import {demoState} from './lib/demo';import {isProduction,signInEmail,signInGoogle,allowedDomain} from './lib/backend';
import {clearQueue,compressImage,downloadFile,formatBytes,listQueue,openFile,prepareForOffline,queueOp,shareFile} from './lib/offline';
import {makeBackup,makeExcel,makePdf,makeWord,parseBackupFile} from './lib/reports';
import {accessibleEngagements,buildReminders,canManageFirm,canReviewEngagement,canWriteEngagement,currentUser,effectiveRole} from './lib/firm';
import {FirmTab,ReportCharts} from './FirmTab';
import {CompletedImportTab} from './CompletedImportTab';
const LS='smrp-verifysuite-state-v1';
const STATUSES=['pending','found','not_found','shortage','excess','damaged','expired','obsolete','location_mismatch'];
const REVIEWS:ReviewStatus[]=['Draft','In progress','Submitted for review','Reviewed','Partner approved','Locked-final'];
function SigPad({onSave}:{onSave:(d:string)=>void}){const ref=useRef<HTMLCanvasElement>(null);const drawing=useRef(false);
 const pos=(e:React.PointerEvent)=>{const r=ref.current!.getBoundingClientRect();return{x:(e.clientX-r.left)*(ref.current!.width/r.width),y:(e.clientY-r.top)*(ref.current!.height/r.height)};};
 return <div><canvas ref={ref} width={640} height={200} className="sigpad" onPointerDown={e=>{drawing.current=true;const c=ref.current!.getContext('2d')!;const p=pos(e);c.beginPath();c.moveTo(p.x,p.y);}} onPointerMove={e=>{if(!drawing.current)return;const c=ref.current!.getContext('2d')!;c.lineWidth=3;c.lineCap='round';const p=pos(e);c.lineTo(p.x,p.y);c.stroke();}} onPointerUp={()=>drawing.current=false}/>
 <div className="row"><button onClick={()=>ref.current!.getContext('2d')!.clearRect(0,0,640,200)}>Clear</button><button className="primary" onClick={()=>onSave(ref.current!.toDataURL('image/png'))}>Use this signature</button></div></div>;}
const fileEvidence=async(f:File)=>({fileName:f.name,data:f.size<=2000000?await new Promise<string>((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=()=>rej(r.error);r.readAsDataURL(f);}):undefined});
function DateSelector({eng,patchEng}:{eng:Engagement;patchEng:(p:Partial<Engagement>)=>void}){
 return <div><div className="row">
  <label>Report date type<select value={eng.dateType} onChange={e=>patchEng({dateType:e.target.value as DateType})}>
   <option value="as_on">As on (single date)</option><option value="period">Period (from–to / label)</option></select></label>
  {eng.dateType==='as_on'
   ?<label>As on date<input type="date" value={eng.periodTo||eng.asAt} onChange={e=>patchEng({periodTo:e.target.value})}/></label>
   :<><label>Period from<input type="date" value={eng.periodFrom||''} onChange={e=>patchEng({periodFrom:e.target.value})}/></label>
     <label>Period to<input type="date" value={eng.periodTo||''} onChange={e=>patchEng({periodTo:e.target.value})}/></label>
     <label>Period label (optional)<input value={eng.periodLabel||''} placeholder="e.g. FY 2025-26" onChange={e=>patchEng({periodLabel:e.target.value})}/></label></>}
 </div><p className="small">Report date wording: <b>{periodText(eng)}</b> — used in headings, PDF/Excel/Word and WhatsApp/email text. Changing date type/dates/label after partner signing requires re-signing.</p></div>;}
export default function App(){
 const [state,setState]=useState<AppState|null>(null);const [engId,setEngId]=useState('');const [tab,setTab]=useState('dashboard');
 const [msg,setMsg]=useState('');const [search,setSearch]=useState('');const [online,setOnline]=useState(navigator.onLine);const [queue,setQueue]=useState(listQueue().length);
 const [pin,setPin]=useState('');const [decl,setDecl]=useState(false);const [email,setEmail]=useState('');const [ready,setReady]=useState<{file:File;kind:string;channel:string}|null>(null);
 useEffect(()=>{const on=()=>setOnline(true),off=()=>setOnline(false);addEventListener('online',on);addEventListener('offline',off);
  (async()=>{const saved=localStorage.getItem(LS);if(saved&&!isProduction){try{const s=migrateState(JSON.parse(saved));setState(s);localStorage.setItem(LS,JSON.stringify(s));setEngId(s.engagements[0]?.id||'');return;}catch{}}
   const s=await demoState();setState(s);setEngId(s.engagements[0].id);})();return()=>{removeEventListener('online',on);removeEventListener('offline',off);};},[]);
 const user=state?currentUser(state):undefined;
 const accessible=state?accessibleEngagements(state,user):[];
 const eng=accessible.find(e=>e.id===engId)||accessible[0];
 const records=useMemo(()=>state&&eng?state.records.filter(r=>r.engagementId===eng.id):[],[state,eng]);
 const partner=state?.partners.find(p=>p.id===eng?.signing.partnerId);const t=totals(records);
 const readOnlyReason=!state||!eng?'':eng.archived?'This engagement is archived (read-only). Admin/partner can unarchive it in the Firm tab.'
  :effectiveRole(state,user,eng)==='viewer'?'Viewer role is read-only.'
  :eng.reviewStatus==='Locked-final'&&!canWriteEngagement(state,user,eng)?'Locked-final: only admin/partner can change or unlock (with reason).':'';
 const update=(fn:(s:AppState)=>AppState,kind='mutation')=>{
  const firmLevel=kind.startsWith('firm:')||kind==='audit';
  if(!firmLevel&&state&&eng&&!canWriteEngagement(state,user,eng)){
   setMsg(readOnlyReason||'You do not have write access to this engagement.');return;}
  setState(prev=>{if(!prev)return prev;let next=fn(prev);
   if(eng)next=invalidateIfChanged(next,eng.id);
   localStorage.setItem(LS,JSON.stringify(next));
   if(!online){queueOp(kind,{engId:eng?.id||engId,at:Date.now()});setQueue(listQueue().length);}return next;});};
 const audit=(action:string,detail:string,actorOrEngagementId?:string,maybeEngagementId?:string)=>{
  const isEngagementId=actorOrEngagementId!==undefined&&state?.engagements.some(e=>e.id===actorOrEngagementId);
  const actor=isEngagementId?(user?.name||'user'):(actorOrEngagementId||user?.name||'user');
  const targetEngagementId=maybeEngagementId||(isEngagementId?actorOrEngagementId:eng?.id);
  update(s=>({...s,audit:[{id:uid(),at:new Date().toISOString(),actor,action,detail,engagementId:targetEngagementId},...s.audit]}),'audit');};
 if(!state)return <div className="wrap"><p>Loading {BRAND.app}…</p></div>;
 if(!eng)return <div className="wrap"><header><img src="/brand/smrp-logo.png" alt="SMRP" className="logo"/><div><h1>{BRAND.app}</h1><p>{BRAND.tagline}</p></div></header>
  <section className="card"><h3>No accessible engagements</h3>
  <p>Acting as {user?.name||'—'} ({user?.role||'no role'}). Reviewer/verifier/viewer users see only engagements assigned to them by admin/partner in the Firm tab.</p>
  <label>Acting as (demo role switcher)<select value={state.currentUserId} onChange={e=>{const id=e.target.value;
   setState(prev=>prev?{...prev,currentUserId:id}:prev);
   const nextUser=state.team.find(m=>m.id===id);
   setEngId(accessibleEngagements(state,nextUser)[0]?.id||'');}}>
   {state.team.filter(m=>m.active!==false).map(m=><option key={m.id} value={m.id}>{m.name} — {m.role}</option>)}</select></label>
  </section><footer><p><b>{BRAND.createdBy}</b> · Powered by {BRAND.app}</p></footer></div>;
 const signed=eng.signing.status==='signed';
 const patchEng=(p:Partial<Engagement>)=>{
  const role=effectiveRole(state,user,eng);
  if(p.reviewStatus!==undefined&&!canReviewEngagement(state,user,eng)&&!(eng.reviewStatus==='Locked-final'&&canManageFirm(user))){
   setMsg('Only reviewer (assigned), partner or admin can change review status.');return;}
  const reviewerOnlyKeys=['signing','control','sampling','dateType','periodFrom','periodTo','periodLabel','clientName','site','asAt','photoPolicy','blindCount','tolerance','cutoff','includeDetailedAnnexures'];
  if(role==='verifier'&&Object.keys(p).some(k=>reviewerOnlyKeys.includes(k))){
   setMsg('Verifier role can verify/count records; engagement setup, sampling, control and signing draft are reviewer/partner/admin only.');return;}
  update(s=>({...s,engagements:s.engagements.map(e=>e.id===eng.id?{...e,...p}:e)}));};
 const patchSigning=(p:Partial<Engagement['signing']>)=>patchEng({signing:{...eng.signing,...p,status:eng.signing.status==='signed'?'changed_after_signing':(p.partnerId||eng.signing.partnerId?'awaiting':'none')}});
 const patchRec=(r:Rec,p:Partial<Rec>,reason?:string)=>{const counted=r.physicalQty!=null||['found','verified'].includes(r.status);
   if(counted&&!reason&&(p.physicalQty!==undefined||p.status!==undefined)){const why=prompt('This item is already verified/counted. Reason for change is mandatory:');if(!why){setMsg('Change cancelled — reason is mandatory after verification.');return;}reason=why;}
   update(s=>({...s,records:s.records.map(x=>x.id===r.id?{...x,...p,history:[...x.history,{at:new Date().toISOString(),actor:'user',detail:Object.keys(p).join(', ')+' updated',reason}]}:x)}));};
 const period=periodText(eng);const genFile=async(kind:'pdf'|'excel'|'word'|'backup')=>kind==='pdf'?await makePdf(state,eng,records,partner):kind==='excel'?await makeExcel(state,eng,records,partner):kind==='word'?await makeWord(state,eng,records,partner):await makeBackup(state,eng,records,partner);
 const exportFile=async(kind:'pdf'|'excel'|'word'|'backup')=>{try{const f=await genFile(kind);
   if(kind==='backup')update(s=>({...s,engagements:s.engagements.map(e=>e.id===eng.id
    ?{...e,lastBackupAt:new Date().toISOString(),lastBackupBy:user?.name||'',lastBackupFileName:f.name}:e)}),'firm:backup');
   const how=await shareFile(f,shareSubject(kind,eng.clientName,period),shareText(kind,eng.clientName,period));
   if(how==='unsupported'){setReady({file:f,kind,channel:'share'});audit('export_'+kind,f.name+' ready-panel (file share unsupported)');setMsg('File is ready below. This browser cannot attach files directly — download/open it, then attach it manually. Nothing was sent.');return;}
   audit('export_'+kind,`${f.name} shared`);setMsg(`${f.name} shared. In the share sheet choose WhatsApp / Mail / Drive / Save to Files to send the actual file.`);}catch(e){if((e as Error).name!=='AbortError')setMsg('Export failed: '+(e as Error).message);}};
 const whatsappFile=async(kind:'pdf'|'excel'|'word')=>{try{setMsg('Generating '+(kind==='pdf'?'PDF':kind==='word'?'Word':'Excel')+' for WhatsApp…');const f=await genFile(kind);
   const how=await shareFile(f,shareSubject(kind,eng.clientName,period),shareText(kind,eng.clientName,period));
   if(how==='unsupported'){setReady({file:f,kind,channel:'whatsapp'});audit('whatsapp_'+kind,f.name+' ready-panel (file share unsupported)');setMsg('WhatsApp file sharing is not supported in this browser, so nothing was sent. Download the file below, then in WhatsApp use Attach → Document and select it.');return;}
   audit('whatsapp_'+kind,f.name+' share-sheet');setMsg('Choose WhatsApp in the share sheet — the '+(kind==='pdf'?'PDF':kind==='word'?'Word':'Excel')+' file will be attached with a short message including the period.');}catch(e){if((e as Error).name!=='AbortError')setMsg('WhatsApp export failed: '+(e as Error).message);}};
 const sign=async()=>{if(!decl){setMsg('Tick the partner declaration first.');return;}const res=await trySign(state,eng.id,pin,eng.signing.udin);setState(res.state);localStorage.setItem(LS,JSON.stringify(res.state));setPin('');setMsg(res.ok?'Signed by partner. Final signed PDF/Excel/Word are now available.':res.error||'Signing failed');};
 return <div className="wrap">
  <header><img src="/brand/smrp-logo.png" alt="SMRP" className="logo"/><div><h1>{BRAND.app}</h1><p>{BRAND.tagline}</p></div>
   <span className="badge">{isProduction?'LIVE':'DEMO MODE — dummy data'}</span><span className="badge">{online?'Online':'Offline · queue '+queue}</span>
   <label>Acting as{isProduction?' (live: Supabase profile)':' (demo role switcher)'}
    <select value={state.currentUserId} onChange={e=>{const id=e.target.value;
     update(s=>({...s,currentUserId:id}),'firm:user');
     const nextUser=state.team.find(m=>m.id===id);
     const first=accessibleEngagements(state,nextUser)[0];
     if(first)setEngId(first.id);setTab('firm');}}>
     {state.team.filter(m=>m.active!==false).map(m=><option key={m.id} value={m.id}>{m.name} — {m.role}</option>)}
    </select></label>
   <span className="badge">Your role here: {effectiveRole(state,user,eng)||'no access'}</span></header>
  {isProduction&&<section className="card"><h3>Team login</h3><div className="row"><input placeholder={allowedDomain?'name@'+allowedDomain:'Firm email'} value={email} onChange={e=>setEmail(e.target.value)}/>
   <button onClick={()=>signInEmail(email).then(()=>setMsg('Magic link sent to '+email)).catch(e=>setMsg(e.message))}>Email magic link</button>
   <button onClick={()=>signInGoogle().catch(e=>setMsg(e.message))}>Google sign-in</button></div></section>}
  <div className="row"><select value={eng.id} onChange={e=>setEngId(e.target.value)}>{accessible.map(e=><option key={e.id} value={e.id}>{e.module==='fixed'?'Fixed Assets':'Inventory'} — {e.clientName}{e.archived?' (archived)':''}</option>)}</select>
   {(canManageFirm(user)||user?.role==='reviewer')&&<button onClick={()=>{const clientName=prompt('Client name');if(!clientName)return;const module=(prompt('Module: fixed or inventory','fixed')==='inventory'?'inventory':'fixed') as ModuleKind;
    const defType=defaultDateType(module);
    const dateType=(prompt('Report date type: as_on or period (default for '+(module==='fixed'?'fixed assets':'inventory')+': '+defType+')',defType)==='as_on'?'as_on':'period') as DateType;
    const asAt=prompt('Register as-at date (YYYY-MM-DD)',new Date().toISOString().slice(0,10))||new Date().toISOString().slice(0,10);
    const e:Engagement={id:uid(),module,clientName,site:prompt('Site/warehouse')||'',asAt,dateType,
     periodFrom:dateType==='period'?(prompt('Report period from (YYYY-MM-DD)')||''):'' ,
     periodTo:prompt(dateType==='period'?'Report period to (YYYY-MM-DD)':'Report as-on date (YYYY-MM-DD)',asAt)||asAt,
     periodLabel:dateType==='period'?(prompt('Report period label (optional, e.g. FY 2025-26; blank = use dates)')||''):'' ,
     reviewStatus:'Draft',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{},signing:emptySigning(),createdAt:new Date().toISOString(),control:emptyControl(),sampling:defaultSampling()};
    update(s=>({...s,engagements:[...s.engagements,e],
     engagementMembers:user&&user.role==='reviewer'?[...s.engagementMembers,{id:uid(),engagementId:e.id,memberId:user.id,role:'reviewer' as const,assignedBy:user.name,assignedAt:new Date().toISOString()}]:s.engagementMembers}),'firm:create');
    audit('engagement_created',`${clientName} (${module})`,e.id);setEngId(e.id);}}>+ Engagement</button>}</div>
  <nav>{[['dashboard','Dashboard'],['verify','Verify'],['confirm','Confirm'],['setup','Setup'],['control','Engagement Control'],['actions','Actions'],['sampling','Sampling'],['thirdparty','Third-Party'],['completed','Import Completed'],['report','Report'],['firm','Firm']].map(([x,label])=><button key={x} className={tab===x?'primary':''} onClick={()=>setTab(x)}>{label}{x==='firm'?' ('+buildReminders(state,user).filter(r=>r.severity==='overdue').length+' overdue)':''}</button>)}</nav>
  {readOnlyReason&&<p className="msg" role="status">{readOnlyReason}</p>}
  {eng.archived&&<p className="msg">Archived{(eng.archivedAt)?' on '+eng.archivedAt.slice(0,10):''}{eng.archiveReason?' — '+eng.archiveReason:''}. Retention until {eng.retentionUntil||'not set'}.</p>}
  {msg&&<p className="msg">{msg}</p>}
  {tab==='dashboard'&&<section>
   <div className="grid">{(()=>{const vt=varianceTotals(records,eng.module);return [['Lines',vt.lines],['Verified/counted',vt.verified],['Book qty/count',num(vt.book)],['Physical qty/count',num(vt.physical)],['Net variance qty',num(vt.netQty)],['Pending qty (not shortage)',num(vt.pendingQty)],['Shortage',`${num(vt.shortageQty)} · ${inr(vt.shortageAmount)}`],['Excess',`${num(vt.excessQty)} · ${inr(vt.excessAmount)}`],['Net variance amount',inr(vt.netAmount)],['Gross variance amount',inr(vt.grossAmount)],['Exceptions',vt.exceptions],[eng.module==='fixed'?'Book value (WDV)':'Book value',inr(vt.bookValue)]];})().map(([k,v])=><div className="card stat" key={k}><span>{k}</span><b>{v}</b></div>)}</div>
   {(()=>{const ac=actionCounts((state.managementActions||[]).filter(a=>a.engagementId===eng.id));const tc=tpCounts((state.thirdPartyConfirmations||[]).filter(x=>x.engagementId===eng.id));const cov=samplingCoverage(records);
    return <div className="grid">{[['Report date',periodText(eng)],['Sampling',eng.sampling.mode==='full'?'100%':cov.selectedLines+'/'+cov.totalLines+' lines ('+cov.valuePercent.toFixed(1)+'% value)'],['Actions open',ac.open+ac.inProgress],['Actions overdue',ac.overdue],['Actions closed',ac.closed],['Third-party pending',tc.pending],['Third-party received',tc.received],['Report due',eng.control.reportDueDate?fmtDate(eng.control.reportDueDate):'—'],['Billing / fees',eng.control.billingStatus.replace(/_/g,' ')],['Visit dates',(eng.control.visitDates||[]).map(d=>fmtDate(d)).join(', ')||'—']].map(([k,v])=><div className="card stat" key={k}><span>{k}</span><b style={{fontSize:16}}>{v}</b></div>)}</div>;})()}
   <div className="card"><h3>Review control</h3><div className="row"><select value={eng.reviewStatus} onChange={e=>{const v=e.target.value as ReviewStatus;if(['Reviewed','Partner approved','Locked-final'].includes(v)&&t.exceptions>0&&!confirm(t.exceptions+' exception(s) unresolved. Continue?'))return;patchEng({reviewStatus:v});audit('review',v);}}>{REVIEWS.map(r=><option key={r}>{r}</option>)}</select>
   <button onClick={()=>{const why=prompt('Reason for return/unlock (mandatory)');if(why){patchEng({reviewStatus:'In progress'});audit('review_return',why);}}}>Return / unlock with reason</button></div>
   <p>Signing: <b>{eng.signing.status}</b>{partner?' · '+partner.name:''}{eng.signing.udin?' · UDIN '+eng.signing.udin:''}</p>
   <div className="row"><button onClick={async()=>{await prepareForOffline(state);setMsg('Prepared for offline — engagement copy cached and verified ('+records.length+' records).');}}>Prepare for offline</button>
   <button onClick={()=>{clearQueue();setQueue(0);setMsg('Offline queue synced/cleared.');}}>Sync now ({queue})</button></div></div>
   <div className="card"><h3>Category variance — qty &amp; amount</h3>{groupVariance(records,eng.module,r=>r.category).map(g=><p key={g.key}>{g.key}: book {num(g.book)} · physical {num(g.physical)} · shortage {num(g.shortageQty)} ({inr(g.shortageAmount)}) · excess {num(g.excessQty)} ({inr(g.excessAmount)}) · pending {num(g.pendingQty)} · net {inr(g.netAmount)} · exceptions {g.exceptions}</p>)}</div>
   <div className="card"><h3>{eng.module==='fixed'?'Location':'Warehouse'} variance — qty &amp; amount</h3>{groupVariance(records,eng.module,r=>eng.module==='fixed'?r.location:r.warehouse).map(g=><p key={g.key}>{g.key}: book {num(g.book)} · physical {num(g.physical)} · shortage {num(g.shortageQty)} ({inr(g.shortageAmount)}) · excess {num(g.excessQty)} ({inr(g.excessAmount)}) · pending {num(g.pendingQty)} · net {inr(g.netAmount)}</p>)}</div>
  </section>}
  {tab==='verify'&&<VerifyTab state={state} eng={eng} records={records} search={search} setSearch={setSearch} patchRec={patchRec} update={update} setMsg={setMsg} canReview={canReviewEngagement(state,user,eng)}/>}
  {tab==='confirm'&&<ConfirmTab state={state} eng={eng} records={records} update={update} setMsg={setMsg}/>}
  {tab==='control'&&<ControlTab key={eng.id} eng={eng} patchEng={patchEng} setMsg={setMsg}/>}
  {tab==='actions'&&<ActionsTab key={eng.id} state={state} eng={eng} update={update} setMsg={setMsg} audit={audit} canReview={canReviewEngagement(state,user,eng)}/>}
  {tab==='sampling'&&<SamplingTab key={eng.id} state={state} eng={eng} records={records} update={update} patchEng={patchEng} setMsg={setMsg} audit={audit} canReview={canReviewEngagement(state,user,eng)}/>}
  {tab==='thirdparty'&&<ThirdPartyTab key={eng.id} state={state} eng={eng} update={update} setMsg={setMsg} audit={audit} canReview={canReviewEngagement(state,user,eng)}/>}
  {tab==='setup'&&<SetupTab key={eng.id} state={state} eng={eng} records={records} update={update} patchEng={patchEng} setMsg={setMsg} audit={audit} user={user}/>}
  {tab==='completed'&&<CompletedImportTab key={eng.id} state={state} eng={eng} records={records} update={update} setMsg={setMsg} audit={audit} user={user} canReview={canReviewEngagement(state,user,eng)}/>}
  {tab==='firm'&&<FirmTab state={state} user={user} update={update} setMsg={setMsg} audit={audit}
   onOpenEngagement={id=>{setEngId(id);setTab('dashboard');}}/>}
  {tab==='report'&&<section className="card"><h3>Report & Partner Signing</h3>
   <ReportCharts state={state} eng={eng} records={records}/>
   <p className={signed?'ok':'warn'}>{signed?'Final signed report available.':'DRAFT — UNSIGNED. Team selection does not sign; only the selected partner can sign with private PIN + UDIN.'}</p>
   <DateSelector eng={eng} patchEng={patchEng}/>
   <p className="small">Concise v8 report (3–5 pages): Client Details, executive summary, variance qty & amount (Pending Qty separate), key findings, {signed?'4':'3'} graphs within their sections each with table below, exceptions, management actions, Conclusion, client confirmation and partner sign-off.
   Detailed annexures are always in Excel.</p>
   <label><input type="checkbox" checked={!!eng.includeDetailedAnnexures}
    onChange={e=>patchEng({includeDetailedAnnexures:e.target.checked})}/> Include detailed annexures in PDF/Word also (longer report)</label>
   <label>Signing partner (active partners)<select value={eng.signing.partnerId} onChange={e=>patchSigning({partnerId:e.target.value})}><option value="">Select signing partner</option>{activePartners(state.partners).filter(p=>eng.isDummy||!p.isDummy).map(p=><option key={p.id} value={p.id}>{p.name}{p.isDefault?' — Default':''}</option>)}</select></label>
   <div className="row"><label>Place<input value={eng.signing.place} onChange={e=>patchSigning({place:e.target.value})}/></label>
   <label>Date<input type="date" value={eng.signing.date} onChange={e=>patchSigning({date:e.target.value})}/></label>
   <label>UDIN (18 characters)<input value={eng.signing.udin} maxLength={18} onChange={e=>patchSigning({udin:normUdin(e.target.value)})} placeholder="18-char UDIN"/></label></div>
   {eng.signing.udin&&!validUdin(eng.signing.udin)&&<p className="warn">UDIN must be exactly 18 alphanumeric characters.</p>}
   <div className="signoff"><p>For <b>{BRAND.firm}</b><br/>{BRAND.firmSub}</p>
    {signed&&partner?<><img src={partner.signature} style={{width:Math.min(partner.size,220)}} alt="Partner signature"/><p><b>{partner.name}</b><br/>{partner.designation}{partner.membership?<><br/>Membership No.: {partner.membership}</>:null}<br/>UDIN: {eng.signing.udin}</p></>:<p className="warn">Awaiting partner signature</p>}
    <p>Place: {eng.signing.place||'__________'} · Date: {eng.signing.date}</p></div>
   {!signed&&<div className="card"><h4>Partner sign (only signing partner)</h4>
    <label><input type="checkbox" checked={decl} onChange={e=>setDecl(e.target.checked)}/> I confirm I am {partner?.name||'the selected partner'} and I approve/sign this report with UDIN {eng.signing.udin||'—'}.</label>
    <div className="row"><input type="password" inputMode="numeric" placeholder="Partner private PIN" value={pin} onChange={e=>setPin(e.target.value)}/><button className="primary" onClick={sign}>Sign Report</button></div>
    <p className="small">Forgot PIN? In live app, reset only via partner registered email/OTP. Admin/team cannot view or reset it.</p></div>}
   {signed&&<button onClick={async()=>{const p=prompt('Partner PIN to revoke');const why=prompt('Reason for revocation');if(!p||!why||!partner)return;if(await hashPin(p,partner.pinSalt)!==partner.pinHash){setMsg('Wrong PIN — revocation rejected.');return;}patchEng({signing:{...eng.signing,status:'revoked'}});audit('revoked',why,partner.name);}}>Revoke signature (partner PIN + reason)</button>}
   <div className="row"><button className="primary" onClick={()=>exportFile('pdf')}>Save as PDF{signed?' (signed)':' (draft)'}</button>
   <button onClick={()=>exportFile('excel')}>Excel variance report{signed?' (signed)':' (draft)'}</button>
   <button onClick={()=>exportFile('word')}>Word report (editable){signed?' (signed)':' (draft)'}</button>
   <button onClick={()=>exportFile('backup')}>Backup ZIP for Drive</button>
   <label className="filebtn">Restore backup ZIP / JSON<input type="file" accept=".zip,.json" hidden onChange={async e=>{const f=e.target.files?.[0];if(!f)return;if(!canManageFirm(user)&&user?.role!=='reviewer'){setMsg('Restore backup is reviewer/partner/admin only.');return;}try{const data=await parseBackupFile(f);const r=restoreBackup(state,data);setState(r.state);localStorage.setItem(LS,JSON.stringify(r.state));setEngId(r.engagementId);audit('backup_restored',f.name);setMsg('Backup restored (engagement, records, confirmations, actions, third-party confirmations, control, sampling, members & template wording).');}catch(err){setMsg('Restore failed: '+(err as Error).message);}}}/></label></div>
   <div className="row"><button className="primary" onClick={()=>whatsappFile('pdf')}>WhatsApp PDF (with attachment)</button>
   <button className="primary" onClick={()=>whatsappFile('excel')}>WhatsApp Excel (with attachment)</button>
   <button className="primary" onClick={()=>whatsappFile('word')}>WhatsApp Word (with attachment)</button></div>
   <p className="small">WhatsApp PDF/Excel/Word generate the file first, then open the phone share sheet — choose WhatsApp there so the file is attached. A wa.me link cannot attach files.</p>
   {ready&&<div className="card" role="status"><h4>File ready to save / attach</h4>
    <p><b>{ready.file.name}</b> · {formatBytes(ready.file.size)}</p>
    <p className="small">{ready.channel==='whatsapp'?'This browser cannot share files to WhatsApp directly and nothing was sent. Download the file, open WhatsApp, then Attach → Document and select this file.':'Download or open the file, then attach it manually in WhatsApp (Attach → Document) or email.'}</p>
    <div className="row"><button className="primary" onClick={()=>downloadFile(ready.file)}>Download file</button>
    <button onClick={()=>openFile(ready.file)}>Open file</button>
    <button onClick={()=>setReady(null)}>Close</button></div></div>}
   <div className="row"><a href={'mailto:?subject='+encodeURIComponent(shareSubject('pdf',eng.clientName,period))+'&body='+encodeURIComponent(emailBody('pdf',eng.clientName,period))}>Email summary only (no attachment)</a>
   <a target="_blank" rel="noreferrer" href={'https://wa.me/?text='+encodeURIComponent(summaryOnlyText(eng.clientName,period))}>WhatsApp summary only (no attachment)</a></div>
   <div className="report-office-footer" aria-label="Office address — first page footer only">{BRAND.officeFooterLines.map((ln,i)=><div key={ln} className={i===0||i===BRAND.officeFooterLines.length-1?'office-footer-strong':''}>{ln}</div>)}</div>
   <h4>Recent audit</h4>{state.audit.slice(0,12).map(a=><p className="small" key={a.id}>{new Date(a.at).toLocaleString()} · {a.actor} · {a.action} · {a.detail}</p>)}
  </section>}
  <footer><p><b>{BRAND.createdBy}</b> · Powered by {BRAND.app} · {BRAND.version}<br/>{BRAND.copyright} {BRAND.proprietary}</p></footer>
 </div>;}
function VerifyTab({state,eng,records,search,setSearch,patchRec,update,setMsg,canReview}:any){
 const [lookup,setLookup]=useState('');const [selectedOnly,setSelectedOnly]=useState(false);const [page,setPage]=useState(0);const videoRef=useRef<HTMLVideoElement>(null);
 const cov=samplingCoverage(records);
 const filtered=records.filter((r:Rec)=>(!selectedOnly||r.selectedForVerification)&&JSON.stringify(r).toLowerCase().includes(search.toLowerCase()));
 const pageCount=Math.max(1,Math.ceil(filtered.length/VERIFY_PAGE_SIZE));
 const safePage=Math.min(page,pageCount-1);
 const pageRecords=filtered.slice(safePage*VERIFY_PAGE_SIZE,(safePage+1)*VERIFY_PAGE_SIZE);
 const pager=<div className="row" aria-label="Verify list pagination">
  <span className="small">Showing {filtered.length===0?0:safePage*VERIFY_PAGE_SIZE+1}–{Math.min(filtered.length,(safePage+1)*VERIFY_PAGE_SIZE)} of {filtered.length} line(s) · Page {safePage+1} of {pageCount} ({VERIFY_PAGE_SIZE}/page — large-register safeguard)</span>
  <button disabled={safePage<=0} onClick={()=>setPage(safePage-1)}>Previous</button>
  <button disabled={safePage>=pageCount-1} onClick={()=>setPage(safePage+1)}>Next</button></div>;
 const scan=async()=>{const BD=(window as any).BarcodeDetector;if(!BD){setMsg('Camera barcode scanning not supported in this browser — use manual lookup.');return;}
  try{const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});videoRef.current!.srcObject=stream;await videoRef.current!.play();
   const det=new BD();const codes=await det.detect(videoRef.current);stream.getTracks().forEach((t:MediaStreamTrack)=>t.stop());
   if(codes[0]){setLookup(codes[0].rawValue);setSearch(codes[0].rawValue);}else setMsg('No code detected — try manual lookup.');}catch(e){setMsg('Camera unavailable: '+(e as Error).message);}};
 const labels=async()=>{const win=window.open('','_blank');if(!win)return;let html='<h2>SMRP VerifySuite QR Labels</h2><style>body{font-family:Georgia}.l{display:inline-block;border:1px solid #999;padding:10px;margin:6px;width:220px}</style>';
  for(const r of records.slice(0,1000)){const qr=await QRCode.toDataURL(r.qrId);html+=`<div class="l"><img src="${qr}" width="90"/><br/><b>${r.code}</b> ${r.name}<br/>${r.category} · ${r.location||r.warehouse}<br/>${r.qrId}<br/><small>Created by SMRP & Associates LLP</small></div>`;}
  win.document.write(html);win.document.close();win.print();};
 return <section><div className="card"><div className="row"><input placeholder="Search code/name/serial/batch/QR/custom" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
  <input placeholder="Manual QR/barcode lookup" value={lookup} onChange={e=>{setLookup(e.target.value);setSearch(e.target.value);setPage(0);}}/>
  <button onClick={scan}>Scan camera</button><button onClick={labels}>Print QR labels</button>
  <label><input type="checkbox" checked={selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);setPage(0);}}/> Selected for verification only ({cov.selectedLines}/{cov.totalLines} lines, {cov.valuePercent.toFixed(1)}% of book value)</label>
  <button onClick={()=>{const name=prompt('Excess item found on floor (not in books)');if(name)update((s:AppState)=>({...s,records:[...s.records,{id:uid(),engagementId:eng.id,code:'EXCESS-'+uid().slice(0,5),name,category:'Excess',location:'',warehouse:'',uom:'Nos',batch:'',serial:'',expiry:'',bookQty:0,physicalQty:1,rate:null,bookValue:null,status:'excess',tagging:false,assigned:'',remarks:'Found on floor, not in books',managementResponse:'',clientBarcode:'',qrId:'SMRP-'+uid().slice(0,8).toUpperCase(),custom:{},photos:[],history:[],isExcess:true,selectedForVerification:true,selectionReason:'Excess found on floor'}]}));}}>+ Excess found</button></div>
  <video ref={videoRef} style={{width:'100%',maxHeight:220}} playsInline muted/>{pager}</div>
 {pageRecords.map((r:Rec)=><div className="card" key={r.id}><b>{r.code} — {r.name}</b> <span className="badge">{r.status}</span> <span className="badge">{r.selectedForVerification?'Selected':'Not selected'}</span>{r.selectionReason&&<span className="small"> {r.selectionReason}</span>}
  <p className="small">{r.category} · {r.location} {r.warehouse} · {r.uom} {r.batch} {r.serial} · QR {r.qrId}{r.clientBarcode?' · Client barcode '+r.clientBarcode:''}</p>
  {Object.entries(r.custom).map(([k,v])=><p className="small" key={k}>{k}: {v}</p>)}
  <div className="row"><label>Book<input disabled value={eng.blindCount&&r.physicalQty==null?'Hidden (blind count)':r.bookQty}/></label>
  <label>Physical<input type="number" step="any" defaultValue={r.physicalQty??''} onBlur={e=>patchRec(r,{physicalQty:e.target.value===''?null:Number(e.target.value),status:e.target.value===''?r.status:(Number(e.target.value)===r.bookQty?'found':Number(e.target.value)<r.bookQty?'shortage':'excess')})}/></label>
  <label>Status<select value={r.status} onChange={e=>patchRec(r,{status:e.target.value})}>{STATUSES.map(s=><option key={s}>{s}</option>)}</select></label>
  <label>Location/Warehouse<input defaultValue={eng.module==='fixed'?r.location:r.warehouse} onBlur={e=>patchRec(r,eng.module==='fixed'?{location:e.target.value}:{warehouse:e.target.value})}/></label></div>
  <div className="row"><label><input type="checkbox" checked={!!r.selectedForVerification} onChange={e=>{if(!canReview){setMsg('Changing sampling selection is reviewer/partner/admin only.');return;}let reason:string|undefined;if(verificationStarted(records)){const why=prompt('Verification has started. Reason for changing selection is mandatory:');if(!why){setMsg('Selection change cancelled — reason is mandatory.');return;}reason=why;}patchRec(r,{selectedForVerification:e.target.checked,selectionReason:e.target.checked?'Manually selected (specific item)':''},reason);}}/> Selected for verification</label>
  <label><input type="checkbox" checked={r.tagging} onChange={e=>patchRec(r,{tagging:e.target.checked})}/> Tagging done</label>
  <label>Assigned<select value={r.assigned} onChange={e=>patchRec(r,{assigned:e.target.value})}><option value="">Unassigned</option>{state.team.map((m:any)=><option key={m.id}>{m.name}</option>)}</select></label>
  <label>Client barcode<input defaultValue={r.clientBarcode} onBlur={e=>patchRec(r,{clientBarcode:e.target.value})}/></label>
  <label>Remarks<input defaultValue={r.remarks} onBlur={e=>patchRec(r,{remarks:e.target.value})}/></label>
  <label>Mgmt response<input defaultValue={r.managementResponse} onBlur={e=>patchRec(r,{managementResponse:e.target.value})}/></label></div>
  <div className="row">{r.photos.map((p,i)=><img key={i} src={p} className="thumb" alt="evidence"/>)}
  <label className="filebtn">Add photo (optional)<input type="file" accept="image/*" capture="environment" hidden onChange={async e=>{const f=e.target.files?.[0];if(f)patchRec(r,{photos:[...r.photos,await compressImage(f)]});}}/></label></div>
  {r.history.length>0&&<p className="small">History: {r.history.map(h=>h.detail+(h.reason?' (Reason: '+h.reason+')':'')).join(' · ')}</p>}
 </div>)}{pager}</section>;}
function ConfirmTab({state,eng,records,update,setMsg}:any){const [form,setForm]=useState({scope:'Final',location:eng.site,date:new Date().toISOString().slice(0,10),status:'Confirmed',repName:'',designation:'',department:'',employeeId:'',mobile:'',email:'',remarks:''});
 const [sig,setSig]=useState('');const [agree,setAgree]=useState(false);const t=totals(records);
 const save=()=>{if(!agree||!form.repName||!sig){setMsg('Representative name, declaration tick and signature are mandatory.');return;}
  if(form.status!=='Confirmed'&&!form.remarks){setMsg('Remarks are compulsory for Confirmed with remarks / Not confirmed.');return;}
  update((s:AppState)=>({...s,confirmations:[{id:uid(),engagementId:eng.id,...form,signature:sig,snapshot:(()=>{const vt=varianceTotals(records,eng.module);return{lines:vt.lines,verified:vt.verified,bookQty:vt.book,physicalQty:vt.physical,netVariance:vt.netQty,netVarianceAmount:vt.netAmount,shortageAmount:vt.shortageAmount,excessAmount:vt.excessAmount,grossVarianceAmount:vt.grossAmount,pendingBookQty:vt.pendingQty,exceptions:vt.exceptions,bookValue:vt.bookValue};})(),createdAt:new Date().toISOString()},...s.confirmations]}));setMsg('Client confirmation signed and locked.');};
 return <section className="card"><h3>Client Confirmation & Signature</h3>
 {(()=>{const vt=varianceTotals(records,eng.module);return <p>Snapshot: lines {vt.lines} · verified {vt.verified} · book {num(vt.book)} · physical {num(vt.physical)} · net variance {num(vt.netQty)} ({inr(vt.netAmount)}) · shortage {inr(vt.shortageAmount)} / excess {inr(vt.excessAmount)} · pending qty {num(vt.pendingQty)} · exceptions {vt.exceptions} · book value {inr(vt.bookValue)}</p>;})()}
 <p className="small">We confirm that the physical verification/counting for {eng.clientName} at {form.location||eng.site} was carried out in our presence and the variances/exceptions recorded were brought to our notice.</p>
 <div className="row">{(['scope','location','date','status','repName','designation','department','employeeId','mobile','email','remarks'] as const).map(k=><label key={k}>{k}{k==='scope'||k==='status'?<select value={(form as any)[k]} onChange={e=>setForm({...form,[k]:e.target.value})}>{(k==='scope'?['Daily','Location-wise','Final']:['Confirmed','Confirmed with remarks','Not confirmed']).map(o=><option key={o}>{o}</option>)}</select>:<input type={k==='date'?'date':'text'} value={(form as any)[k]} onChange={e=>setForm({...form,[k]:e.target.value})}/>}</label>)}</div>
 <label><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/> I have read and understood the above confirmation.</label>
 <SigPad onSave={setSig}/>{sig&&<img src={sig} className="thumb" alt="client signature"/>}
 <button className="primary" onClick={save}>Save signed confirmation</button>
 {state.confirmations.filter((c:any)=>c.engagementId===eng.id).map((c:any)=><p key={c.id}>{c.scope} · {c.location} · {c.date} · {c.status} · {c.repName}{c.changedAfter?' · CHANGED AFTER — RECONFIRMATION REQUIRED':''}</p>)}
 </section>;}
function SetupTab({state,eng,records,update,patchEng,setMsg,audit,user}:any){
 const [matrix,setMatrix]=useState<unknown[][]>([]);const [headerIdx,setHeaderIdx]=useState(0);const [mapping,setMapping]=useState<Field[]>([]);const [sheetNames,setSheetNames]=useState<string[]>([]);const wbRef=useRef<any>(null);
 const [partnerForm,setPartnerForm]=useState({name:'',designation:'Partner',membership:'',email:'',signature:'',pin:'',pin2:'',isDefault:false});
 const loadSheet=(wb:any,name:string)=>{const m=XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:''}) as unknown[][];const h=detectHeaderRow(m);setMatrix(m);setHeaderIdx(h);setMapping(autoMap((m[h]||[]).map(String)));};
 const onFile=async(f:File)=>{const wb=XLSX.read(await f.arrayBuffer(),{cellDates:true});wbRef.current=wb;setSheetNames(wb.SheetNames);loadSheet(wb,wb.SheetNames[0]);};
 const preview=matrix.length?rowsToRecords(matrix,headerIdx,mapping,eng.id,eng.module):[];const rec=reconcile(preview);
 const dupWarnings=matrix.length?analyzeDuplicates(preview,records||[]):[];
 const sizeCheck=importSizeAssessment(preview.length);
 const [dupAck,setDupAck]=useState(false);
 const canImport=canManageFirm(user)||user?.role==='reviewer';
 const broad=canManageFirm(user);
 const addPartner=async()=>{if(!broad){setMsg('Partner signatory roster is admin/partner only. Each partner sets their own private PIN.');return;}if(!partnerForm.name||!partnerForm.signature){setMsg('Partner name and signature are required.');return;}
  if(partnerForm.pin.length<6||partnerForm.pin!==partnerForm.pin2){setMsg('Partner must set own PIN (min 6 digits) and confirm it.');return;}
  const salt=makeSalt();const p:Partner={id:uid(),name:partnerForm.name,designation:partnerForm.designation,membership:partnerForm.membership,email:partnerForm.email,signature:partnerForm.signature,active:true,isDefault:partnerForm.isDefault,size:180,pinSalt:salt,pinHash:await hashPin(partnerForm.pin,salt),failed:0};
  update((s:AppState)=>({...s,partners:[...(p.isDefault?s.partners.map(x=>({...x,isDefault:false})):s.partners),p]}),'firm:partner');setPartnerForm({name:'',designation:'Partner',membership:'',email:'',signature:'',pin:'',pin2:'',isDefault:false});setMsg('Partner added — will appear in signing dropdown. PIN is known only to the partner.');};
 return <section>
 <div className="card"><h3>Engagement & Report Date</h3><div className="row">
  <label>Client<input defaultValue={eng.clientName} onBlur={e=>patchEng({clientName:e.target.value})}/></label>
  <label>Site / warehouse<input defaultValue={eng.site} onBlur={e=>patchEng({site:e.target.value})}/></label>
  <label>Register as-at<input type="date" value={eng.asAt} onChange={e=>patchEng({asAt:e.target.value})}/></label>
  </div><DateSelector eng={eng} patchEng={patchEng}/></div>
 <div className="card"><h3>Import register (any client format)</h3>
  <input type="file" accept=".xlsx,.xls,.csv" onChange={e=>e.target.files?.[0]&&onFile(e.target.files[0])}/>
  {sheetNames.length>1&&<select onChange={e=>loadSheet(wbRef.current,e.target.value)}>{sheetNames.map(s=><option key={s}>{s}</option>)}</select>}
  {matrix.length>0&&<><label>Header row<input type="number" value={headerIdx+1} onChange={e=>{const h=Math.max(0,Number(e.target.value)-1);setHeaderIdx(h);setMapping(autoMap((matrix[h]||[]).map(String)));}}/></label>
  {(matrix[headerIdx]||[]).map((h,i)=><div className="row" key={i}><span>{String(h)||'Column '+(i+1)}</span><select value={mapping[i]||'custom'} onChange={e=>setMapping(mapping.map((m,j)=>j===i?e.target.value as Field:m))}>{FIELDS.map(f=><option key={f} value={f}>{FIELD_LABELS[f]}</option>)}</select></div>)}
  <p>Preview: {rec.count} rows · book qty {rec.bookQty} · book value {inr(rec.bookValue)} · UOMs {rec.uoms.join(', ')||'—'} · custom columns {rec.customColumns.join(', ')||'none'} · duplicate codes kept separate: {rec.duplicateCodes.length}</p>
  {sizeCheck.level!=='ok'&&<p className="msg" role="alert">{sizeCheck.level==='block'?'Import blocked: ':'Large-register warning: '}{sizeCheck.message}</p>}
  {dupWarnings.length>0&&<div className="card" role="alert"><h4>Duplicate warnings — review before import</h4>
   {dupWarnings.map((w,i)=><p className="small" key={i}>{w.severity==='warn'?'⚠ ':'ℹ '}{w.message}</p>)}
   <label><input type="checkbox" checked={dupAck} onChange={e=>setDupAck(e.target.checked)}/> I have reviewed these duplicate warnings; import lines as separate records (no merging).</label></div>}
  {!canImport&&<p className="warn">Import is reviewer/partner/admin only for your role ({user?.role||'—'}).</p>}
  <div className="row"><button className="primary" disabled={!canImport||sizeCheck.level==='block'||(dupWarnings.some(w=>w.severity==='warn')&&!dupAck)}
   onClick={()=>{if(preview.length>IMPORT_MAX_ROWS){setMsg(sizeCheck.message);return;}
    update((s:AppState)=>({...s,records:[...s.records.filter(r=>r.engagementId!==eng.id),...applySampling(preview,eng.sampling)]}));
    audit('import',preview.length+' rows imported; sampling selection applied ('+eng.sampling.mode+(eng.sampling.mode==='sample'?'/'+eng.sampling.method:'')+'); duplicate warnings acknowledged: '+dupWarnings.length);
    setMsg('Imported '+preview.length+' rows.');}}>Import (replace engagement records)</button>
  <button onClick={()=>{const name=prompt('Mapping template name');if(name)update((s:AppState)=>({...s,templates:[...s.templates,{id:uid(),name,module:eng.module,mapping:Object.fromEntries((matrix[headerIdx]||[]).map((h,i)=>[String(h),mapping[i]]))}]}));}}>Save mapping template</button></div></>}
  <div className="row"><label>Photo policy<select value={eng.photoPolicy} onChange={e=>patchEng({photoPolicy:e.target.value})}><option value="optional">Optional (default)</option><option value="required_verified">Required for verified</option><option value="required_exceptions">Required only for exceptions</option></select></label>
  <label><input type="checkbox" checked={eng.blindCount} onChange={e=>patchEng({blindCount:e.target.checked})}/> Blind count</label>
  <label>Tolerance<input type="number" step="any" defaultValue={eng.tolerance} onBlur={e=>patchEng({tolerance:Number(e.target.value)})}/></label></div>
  {eng.module==='inventory'&&<div className="row">{['lastGrn','lastIssue','goodsInTransit','stockWithThirdParties'].map(k=><label key={k}>{k}<input defaultValue={eng.cutoff[k]||''} onBlur={e=>patchEng({cutoff:{...eng.cutoff,[k]:e.target.value}})}/></label>)}</div>}
 </div>
 <div className="card"><h3>Partner Signatures</h3>{!broad&&<p className="warn">Partner signatory roster is admin/partner only — read-only for your role.</p>}<p className="small">Add each partner once; active partners appear in Report dropdown. Each partner sets own private PIN privately — team/admin cannot see it.</p>
  {state.partners.map((p:Partner)=><div className="row" key={p.id}><img src={p.signature} className="thumb" alt=""/><b>{p.name}</b><span>{p.designation} {p.membership}</span>
   <label><input type="checkbox" checked={p.active} onChange={e=>{if(!broad){setMsg('Partner roster is admin/partner only.');return;}update((s:AppState)=>({...s,partners:s.partners.map(x=>x.id===p.id?{...x,active:e.target.checked}:x)}),'firm:partner');}}/> Active</label>
   <label><input type="checkbox" checked={p.isDefault} onChange={e=>{if(!broad){setMsg('Partner roster is admin/partner only.');return;}update((s:AppState)=>({...s,partners:s.partners.map(x=>({...x,isDefault:x.id===p.id?e.target.checked:false}))}),'firm:partner');}}/> Default</label>
   <label>Size<input type="range" min={100} max={260} value={p.size} onChange={e=>{if(!broad)return;update((s:AppState)=>({...s,partners:s.partners.map(x=>x.id===p.id?{...x,size:Number(e.target.value)}:x)}),'firm:partner');}}/></label></div>)}
  <div className="row">{(['name','designation','membership','email'] as const).map(k=><label key={k}>{k}<input value={partnerForm[k]} onChange={e=>setPartnerForm({...partnerForm,[k]:e.target.value})}/></label>)}</div>
  <label className="filebtn">Upload signature PNG/JPG<input type="file" accept="image/png,image/jpeg" hidden onChange={async e=>{const f=e.target.files?.[0];if(f)setPartnerForm({...partnerForm,signature:await compressImage(f)});}}/></label>
  <p className="small">Or draw signature:</p><SigPad onSave={d=>setPartnerForm(f=>({...f,signature:d}))}/>
  {partnerForm.signature&&<img src={partnerForm.signature} className="thumb" alt="partner signature preview"/>}
  <div className="row"><label>Partner private PIN<input type="password" inputMode="numeric" value={partnerForm.pin} onChange={e=>setPartnerForm({...partnerForm,pin:e.target.value})}/></label>
  <label>Confirm PIN<input type="password" inputMode="numeric" value={partnerForm.pin2} onChange={e=>setPartnerForm({...partnerForm,pin2:e.target.value})}/></label>
  <label><input type="checkbox" checked={partnerForm.isDefault} onChange={e=>setPartnerForm({...partnerForm,isDefault:e.target.checked})}/> Default partner</label></div>
  <button className="primary" onClick={addPartner}>Add Partner</button></div>
 <div className="card"><h3>Team</h3>{state.team.map((m:any)=><p key={m.id}>{m.name} — {m.role} {m.email}</p>)}
  {broad?<button onClick={()=>{const name=prompt('Team member name');if(!name)return;const role=prompt('Role: admin/partner/reviewer/verifier/viewer','verifier')||'verifier';
   if(!['admin','partner','reviewer','verifier','viewer'].includes(role)){setMsg('Invalid role.');return;}
   update((s:AppState)=>({...s,team:[...s.team,{id:uid(),name,email:prompt('Email')||'',role:role as any,active:true}]}),'firm:team');
   audit('team_member_added',`${name} (${role})`);}}>+ Team member</button>
  :<p className="small">Team roles and engagement assignment are managed by admin/partner in the Firm tab.</p>}
  <h3>About</h3><p><b>{BRAND.app}</b> — {BRAND.tagline}<br/>{BRAND.createdBy}<br/>{BRAND.copyright}<br/>{BRAND.proprietary}</p></div>
 </section>;}

/* ---- Point 6: Engagement Control ---- */
function ControlTab({eng,patchEng,setMsg}:any){
 const c=eng.control;const patch=(p:any)=>patchEng({control:{...c,...p}});
 const [att,setAtt]=useState({date:new Date().toISOString().slice(0,10),memberName:'',role:'verifier',location:eng.site,checkIn:'',checkOut:'',remarks:''});
 const field=(label:string,key:string,type='text')=><label key={key}>{label}<input type={type} defaultValue={c[key]||''} onBlur={e=>patch({[key]:e.target.value})}/></label>;
 return <section><div className="card"><h3>Engagement Control</h3>
  <div className="row">{field('Client contact name','clientContactName')}{field('Client contact designation','clientContactDesignation')}{field('Client contact email','clientContactEmail','email')}{field('Client contact mobile','clientContactMobile')}</div>
  <div className="row">{field('Site contact name','siteContactName')}{field('Site contact designation','siteContactDesignation')}{field('Site contact email','siteContactEmail','email')}{field('Site contact mobile','siteContactMobile')}</div>
  <div className="row"><label>Visit dates (comma-separated YYYY-MM-DD)<input defaultValue={(c.visitDates||[]).join(', ')} onBlur={e=>patch({visitDates:e.target.value.split(',').map((x:string)=>x.trim()).filter(Boolean)})}/></label>
  <label>Report due date<input type="date" value={c.reportDueDate||''} onChange={e=>patch({reportDueDate:e.target.value})}/></label>
  <label>Billing / fees status<select value={c.billingStatus} onChange={e=>patch({billingStatus:e.target.value})}>
   {[['not_billed','Not billed'],['billed','Billed'],['part_paid','Part paid'],['paid','Paid'],['waived','Waived'],['not_applicable','Not applicable']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
  <label>Fees amount<input type="number" step="any" defaultValue={c.feesAmount??''} onBlur={e=>patch({feesAmount:e.target.value===''?null:Number(e.target.value)})}/></label>
  {field('Fees remarks','feesRemarks')}</div>
  <label>Site access notes<textarea defaultValue={c.siteAccessNotes||''} rows={3} onBlur={e=>patch({siteAccessNotes:e.target.value})}/></label>
  <p className="small">Contacts, visit dates, attendance, report due date and site access notes appear in the report summary; billing/fees status is shown on the dashboard and in the Excel Engagement Control sheet.</p></div>
 <div className="card"><h3>Team Attendance</h3>
  {(c.attendance||[]).map((a:any)=><div className="row" key={a.id}><span>{fmtDate(a.date)} · {a.memberName} ({a.role}){a.location?' @ '+a.location:''}{a.checkIn?' · '+a.checkIn+'–'+(a.checkOut||''):''}{a.remarks?' · '+a.remarks:''}</span>
   <button onClick={()=>patch({attendance:c.attendance.filter((x:any)=>x.id!==a.id)})}>Delete</button></div>)}
  <div className="row"><label>Date<input type="date" value={att.date} onChange={e=>setAtt({...att,date:e.target.value})}/></label>
  <label>Member name<input value={att.memberName} onChange={e=>setAtt({...att,memberName:e.target.value})}/></label>
  <label>Role<input value={att.role} onChange={e=>setAtt({...att,role:e.target.value})}/></label>
  <label>Location<input value={att.location} onChange={e=>setAtt({...att,location:e.target.value})}/></label>
  <label>Check-in<input type="time" value={att.checkIn} onChange={e=>setAtt({...att,checkIn:e.target.value})}/></label>
  <label>Check-out<input type="time" value={att.checkOut} onChange={e=>setAtt({...att,checkOut:e.target.value})}/></label>
  <label>Remarks<input value={att.remarks} onChange={e=>setAtt({...att,remarks:e.target.value})}/></label>
  <button className="primary" onClick={()=>{if(!att.memberName||!att.date){setMsg('Attendance date and member name are required.');return;}patch({attendance:[...(c.attendance||[]),{id:uid(),...att}]});setAtt({...att,memberName:'',remarks:''});}}>Add attendance</button></div>
 </div></section>;}

/* ---- Point 5: Management Action Tracker ---- */
function ActionsTab({state,eng,update,setMsg,audit,canReview}:any){
 const actions=(state.managementActions||[]).filter((a:ManagementAction)=>a.engagementId===eng.id);
 const counts=actionCounts(actions);
 const blank=()=>({action:'',owner:'',dueDate:'',status:'open' as const,sourceRef:'',closureEvidenceNote:'',closureEvidenceFileName:''});
 const [form,setForm]=useState<any>(blank());const [editId,setEditId]=useState('');
 const save=(evidence?:{fileName:string;data?:string})=>{
  if(!form.action.trim()){setMsg('Action description is required.');return;}
  const now=new Date().toISOString();
  const payload={...form,closureEvidenceFileName:evidence?.fileName||form.closureEvidenceFileName||'',
   closureEvidenceData:evidence?.data,closedDate:form.status==='closed'?(form.closedDate||now.slice(0,10)):undefined,updatedAt:now};
  if(editId){update((s:AppState)=>({...s,managementActions:s.managementActions.map(a=>a.id===editId?{...a,...payload,closureEvidenceData:evidence?.data??a.closureEvidenceData}:a)}));audit('action_updated',form.action);}
  else{update((s:AppState)=>({...s,managementActions:[...(s.managementActions||[]),{id:uid(),engagementId:eng.id,createdAt:now,...payload}]}));audit('action_created',form.action);}
  setForm(blank());setEditId('');setMsg('Management action saved.');};
 return <section className="card"><h3>Management Action Tracker</h3>
  <p>Actions: {counts.total} · Open {counts.open} · In progress {counts.inProgress} · <b>Overdue {counts.overdue}</b> · Closed {counts.closed} <span className="small">(overdue is derived from due date)</span></p>
  <div className="row"><label>Action<input value={form.action} onChange={e=>setForm({...form,action:e.target.value})}/></label>
  <label>Owner / responsible<input value={form.owner} onChange={e=>setForm({...form,owner:e.target.value})}/></label>
  <label>Due date<input type="date" value={form.dueDate} onChange={e=>setForm({...form,dueDate:e.target.value})}/></label>
  <label>Status<select value={form.status} onChange={e=>setForm({...form,status:e.target.value})}>
   <option value="open">Open</option><option value="in_progress">In progress</option><option value="closed">Closed</option></select></label>
  <label>Source ref (exception/code)<input value={form.sourceRef} onChange={e=>setForm({...form,sourceRef:e.target.value})}/></label></div>
  <div className="row"><label>Closure evidence note<input value={form.closureEvidenceNote} onChange={e=>setForm({...form,closureEvidenceNote:e.target.value})}/></label>
  <label>Closure evidence file name<input value={form.closureEvidenceFileName} onChange={e=>setForm({...form,closureEvidenceFileName:e.target.value})}/></label>
  <label className="filebtn">Attach closure evidence (photo/file)<input type="file" hidden onChange={async e=>{const f=e.target.files?.[0];if(f){const ev=await fileEvidence(f);setForm((x:any)=>({...x,closureEvidenceFileName:ev.fileName}));save(ev);}}}/></label>
  <button className="primary" onClick={()=>save()}>{editId?'Save changes':'Add action'}</button>
  {editId&&<button onClick={()=>{setEditId('');setForm(blank());}}>Cancel edit</button>}</div>
  {actions.map((a:ManagementAction)=>{const ds=derivedActionStatus(a);return <div className="card" key={a.id}>
   <b>{a.action}</b> <span className="badge">{ds.replace('_',' ')}</span>
   <p className="small">Owner: {a.owner||'—'} · Due: {a.dueDate?fmtDate(a.dueDate):'—'}{a.sourceRef?' · Source: '+a.sourceRef:''}
   {a.closureEvidenceNote?' · Closure evidence: '+a.closureEvidenceNote:''}{a.closureEvidenceFileName?' ('+a.closureEvidenceFileName+')':''}{a.closedDate?' · Closed '+fmtDate(a.closedDate):''}</p>
   <div className="row"><button onClick={()=>{setEditId(a.id);setForm({...a});}}>Edit</button>
   {a.status!=='closed'&&<button onClick={()=>update((s:AppState)=>({...s,managementActions:s.managementActions.map(x=>x.id===a.id?{...x,status:'closed' as const,closedDate:new Date().toISOString().slice(0,10),updatedAt:new Date().toISOString()}:x)}))}>Close</button>}
   {canReview&&<button onClick={()=>{if(confirm('Delete this action?')){update((s:AppState)=>({...s,managementActions:s.managementActions.filter(x=>x.id!==a.id)}));audit('action_deleted',a.action);}}}>Delete</button>}</div>
  </div>;})}
 </section>;}

/* ---- Point 7: Sampling / Materiality ---- */
function SamplingTab({eng,records,update,patchEng,setMsg,audit,canReview}:any){
 const [cfg,setCfg]=useState<SamplingConfig>({...eng.sampling,manualCodes:[...(eng.sampling.manualCodes||[])]});
 const preview=applySampling(records,cfg);const cov=samplingCoverage(preview);const current=samplingCoverage(records);
 const apply=()=>{if(!canReview){setMsg('Sampling configuration is reviewer/partner/admin only.');return;}
  if(cfg.mode==='sample'&&cfg.method==='materiality'&&!(cfg.materialityThreshold&&cfg.materialityThreshold>0)){setMsg('Enter a materiality threshold greater than zero.');return;}
  if(cfg.mode==='sample'&&cfg.method==='manual'&&!cfg.manualCodes.length){setMsg('Enter at least one specific code for manual selection.');return;}
  const sel=selectSample(records,cfg);
  const changed=records.some((r:Rec)=>!!r.selectedForVerification!==sel.has(r.id));
  let reason='';
  if(changed&&verificationStarted(records)){const why=prompt('Verification has already started. Reason for regenerating/changing the sample is mandatory:');if(!why){setMsg('Sample change cancelled — reason is mandatory after verification has started.');return;}reason=why;}
  const nextCfg={...cfg,generatedAt:new Date().toISOString(),generatedBy:'user',changeReason:reason||cfg.changeReason||''};
  const applied=new Map(applySampling(records,nextCfg).map(r=>[r.id,r]));
  update((s:AppState)=>({...s,
   engagements:s.engagements.map(e=>e.id===eng.id?{...e,sampling:nextCfg}:e),
   records:s.records.map(r=>r.engagementId===eng.id?(applied.get(r.id)||r):r)}));
  audit('sampling_applied',`${nextCfg.mode}${nextCfg.mode==='sample'?'/'+nextCfg.method:''} — selected ${sel.size}/${records.length} lines${reason?'; reason: '+reason:''}`);
  setCfg(nextCfg);setMsg(`Selection applied: ${sel.size} of ${records.length} line(s) selected.`);};
 const numField=(label:string,key:string,step='any')=><label key={key}>{label}<input type="number" step={step} value={(cfg as any)[key]??''} onChange={e=>setCfg({...cfg,[key]:e.target.value===''?null:Number(e.target.value)})}/></label>;
 return <section className="card"><h3>Sampling / Materiality</h3>
  <p className="small">Current selection: {current.selectedLines}/{current.totalLines} lines ({current.linePercent.toFixed(1)}%), {current.valuePercent.toFixed(1)}% of book value. Use the Verify tab “Selected for verification only” filter to work the sample.</p>
  <div className="row"><label>Mode<select value={cfg.mode} onChange={e=>setCfg({...cfg,mode:e.target.value as SamplingConfig['mode']})}>
   <option value="full">100% verification</option><option value="sample">Sample</option></select></label>
  {cfg.mode==='sample'&&<label>Method<select value={cfg.method} onChange={e=>setCfg({...cfg,method:e.target.value as SamplingConfig['method']})}>
   {Object.entries(SAMPLING_METHOD_LABELS).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>}</div>
  {cfg.mode==='sample'&&<div className="row">
   {(cfg.method==='materiality'||cfg.method==='risk_based')&&numField('Materiality threshold (book value ≥)','materialityThreshold')}
   {cfg.method==='top_value'&&numField('Top-value coverage % of book value','coveragePercent')}
   {(cfg.method==='random'||cfg.method==='stratified')&&numField('Sample % of lines'+(cfg.method==='stratified'?' (per category/location stratum)':''),'samplePercent')}
   {cfg.method==='random'&&numField('or explicit sample size (lines)','sampleSize','1')}
   {(cfg.method==='random'||cfg.method==='stratified')&&<label>Seed (reproducible)<input value={cfg.seed} onChange={e=>setCfg({...cfg,seed:e.target.value})}/></label>}
   {cfg.method==='risk_based'&&<label>Risk basis note<input value={cfg.riskNote} onChange={e=>setCfg({...cfg,riskNote:e.target.value})}/></label>}
   {cfg.method==='manual'&&<label>Specific codes (comma-separated)<input defaultValue={cfg.manualCodes.join(', ')} onBlur={e=>setCfg({...cfg,manualCodes:e.target.value.split(',').map(x=>x.trim()).filter(Boolean)})}/></label>}
  </div>}
  <p>Preview: <b>{cov.selectedLines}/{cov.totalLines} lines</b> ({cov.linePercent.toFixed(1)}% of lines, {cov.valuePercent.toFixed(1)}% of book value {inr(cov.selectedValue)} of {inr(cov.totalValue)})</p>
  <p className="small">By category: {cov.byCategory.map(g=>`${g.key} ${g.selected}/${g.total}`).join(' · ')||'—'}<br/>
  By {eng.module==='fixed'?'location':'warehouse'}: {cov.byLocation.map(g=>`${g.key} ${g.selected}/${g.total}`).join(' · ')||'—'}</p>
  <p className="small">{samplingMethodologyText({...eng,sampling:cfg},preview)}</p>
  <button className="primary" disabled={!canReview} onClick={apply}>Apply / regenerate selection</button>{!canReview&&<p className="small">Sampling configuration is reviewer/partner/admin only — read-only for your role.</p>}
  {eng.sampling.generatedAt&&<p className="small">Last generated {new Date(eng.sampling.generatedAt).toLocaleString()} by {eng.sampling.generatedBy||'—'}{eng.sampling.changeReason?' · Change reason: '+eng.sampling.changeReason:''}</p>}
 </section>;}

/* ---- Point 8: Third-Party Confirmations ---- */
function ThirdPartyTab({state,eng,update,setMsg,audit,canReview}:any){
 const list=(state.thirdPartyConfirmations||[]).filter((t:ThirdPartyConfirmation)=>t.engagementId===eng.id);
 const counts=tpCounts(list);
 const blank=()=>({holderType:'job_worker',holderName:'',location:'',contactName:'',contactEmail:'',contactMobile:'',itemsDescription:'',qty:null,uom:'',value:null,requestedDate:'',receivedDate:'',status:'not_requested',evidenceNote:'',evidenceFileName:'',followUpDate:'',followUpNote:''});
 const [form,setForm]=useState<any>(blank());const [editId,setEditId]=useState('');
 const save=(evidence?:{fileName:string;data?:string})=>{
  if(!form.holderName.trim()){setMsg('Holder name is required.');return;}
  const now=new Date().toISOString();
  const payload={...form,qty:form.qty===''||form.qty==null?null:Number(form.qty),value:form.value===''||form.value==null?null:Number(form.value),
   evidenceFileName:evidence?.fileName||form.evidenceFileName||'',evidenceData:evidence?.data,updatedAt:now};
  if(editId){update((s:AppState)=>({...s,thirdPartyConfirmations:s.thirdPartyConfirmations.map(t=>t.id===editId?{...t,...payload,evidenceData:evidence?.data??t.evidenceData}:t)}));audit('third_party_updated',form.holderName);}
  else{update((s:AppState)=>({...s,thirdPartyConfirmations:[...(s.thirdPartyConfirmations||[]),{id:uid(),engagementId:eng.id,createdAt:now,...payload}]}));audit('third_party_created',form.holderName);}
  setForm(blank());setEditId('');setMsg('Third-party confirmation saved.');};
 const f=(label:string,key:string,type='text')=><label key={key}>{label}<input type={type} value={form[key]??''} onChange={e=>setForm({...form,[key]:e.target.value})}/></label>;
 return <section className="card"><h3>Third-Party Confirmations</h3>
  <p>Confirmations: {counts.total} · Pending {counts.pending} · Received {counts.received} · Partially received {counts.partiallyReceived} · Not requested {counts.notRequested} · <b>Overdue follow-ups {counts.overdueFollowUps}</b> · Pending value {inr(counts.pendingValue)}</p>
  <div className="row"><label>Holder type<select value={form.holderType} onChange={e=>setForm({...form,holderType:e.target.value})}>
   {[['job_worker','Job worker'],['warehouse_keeper','Warehouse keeper'],['transporter','Transporter'],['customer','Customer'],['supplier','Supplier'],['bank','Bank'],['other','Other']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
  {f('Holder name','holderName')}{f('Location','location')}{f('Contact name','contactName')}{f('Contact email','contactEmail','email')}{f('Contact mobile','contactMobile')}</div>
  <div className="row">{f('Items description','itemsDescription')}{f('Qty','qty','number')}{f('UOM','uom')}{f('Value','value','number')}
  {f('Requested date','requestedDate','date')}{f('Received date','receivedDate','date')}
  <label>Status<select value={form.status} onChange={e=>setForm({...form,status:e.target.value})}>
   {[['not_requested','Not requested'],['requested','Requested — pending'],['partially_received','Partially received'],['received','Received'],['not_received','Not received'],['waived','Waived']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></div>
  <div className="row">{f('Evidence note','evidenceNote')}{f('Evidence file name','evidenceFileName')}
  <label className="filebtn">Attach evidence<input type="file" hidden onChange={async e=>{const file=e.target.files?.[0];if(file){const ev=await fileEvidence(file);setForm((x:any)=>({...x,evidenceFileName:ev.fileName}));save(ev);}}}/></label>
  {f('Follow-up date','followUpDate','date')}{f('Follow-up note','followUpNote')}
  <button className="primary" onClick={()=>save()}>{editId?'Save changes':'Add confirmation'}</button>
  {editId&&<button onClick={()=>{setEditId('');setForm(blank());}}>Cancel edit</button>}</div>
  {list.map((t:ThirdPartyConfirmation)=><div className="card" key={t.id}>
   <b>{t.holderName}</b> <span className="badge">{t.status.replace(/_/g,' ')}</span>{tpFollowUpOverdue(t)&&<span className="badge">follow-up overdue</span>}
   <p className="small">{t.holderType.replace(/_/g,' ')}{t.location?' · '+t.location:''} · {t.itemsDescription} · Qty {t.qty??'—'} {t.uom} · Value {inr(t.value)}
   {' · Requested '}{t.requestedDate?fmtDate(t.requestedDate):'—'}{' · Received '}{t.receivedDate?fmtDate(t.receivedDate):'—'}
   {t.evidenceNote?' · Evidence: '+t.evidenceNote:''}{t.evidenceFileName?' ('+t.evidenceFileName+')':''}
   {t.followUpDate?' · Follow-up '+fmtDate(t.followUpDate):''}{t.followUpNote?' · '+t.followUpNote:''}</p>
   <div className="row"><button onClick={()=>{setEditId(t.id);setForm({...t});}}>Edit</button>
   {canReview&&<button onClick={()=>{if(confirm('Delete this third-party confirmation?')){update((s:AppState)=>({...s,thirdPartyConfirmations:s.thirdPartyConfirmations.filter(x=>x.id!==t.id)}));audit('third_party_deleted',t.holderName);}}}>Delete</button>}</div>
  </div>)}
 </section>;}
