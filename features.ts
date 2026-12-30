// Points 1, 5, 6, 7, 8 pure logic: report-date wording, management actions,
// engagement control defaults, sampling/materiality, third-party confirmations,
// state migration (old localStorage / old backup restore) and signing snapshot.
// Excluded by design (do NOT add): document checklist, previous-year comparison,
// fixed-asset movement reconciliation, inventory roll-forward/roll-back.
import type {AppState,DateType,Engagement,ManagementAction,ModuleKind,Rec,ReportTemplate,Role,SamplingConfig,ThirdPartyConfirmation} from '../types';
import {defaultDateType,defaultReportTemplate,defaultReportTemplates,defaultSampling,emptyControl,emptySigning,ROLES} from '../types';

export const fmtDate=(d?:string)=>{if(!d)return'';const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d);if(!m)return d;const months=['January','February','March','April','May','June','July','August','September','October','November','December'];return `${Number(m[3])} ${months[Number(m[2])-1]} ${m[1]}`;};
export const todayStr=()=>new Date().toISOString().slice(0,10);

/* ---------------- 1) Report date selector wording ---------------- */
export type DateFields=Pick<Engagement,'asAt'|'periodFrom'|'periodTo'|'periodLabel'>&{dateType?:DateType;module?:ModuleKind};
/** Infer dateType for pre-selector data, preserving the wording it used to show. */
export function inferDateType(e:DateFields):DateType{
 if(e.dateType==='as_on'||e.dateType==='period')return e.dateType;
 if(e.periodLabel?.trim()||e.periodFrom)return'period';
 return'as_on';}
/** Canonical report-date phrase used in every heading/PDF/Excel/Word/share text.
 *  as_on  -> "as on 31 March 2026"
 *  period -> "for the period 1 April 2025 to 31 March 2026"
 *         or "for the period FY 2025-26" (label; never duplicated). */
export function reportDateText(e:DateFields):string{
 const type=inferDateType(e);
 if(type==='as_on'){const d=e.periodTo||e.asAt;return d?`as on ${fmtDate(d)}`:'';}
 const label=(e.periodLabel||'').trim().replace(/^(for\s+the\s+period|period)\s*[:\-–]?\s*/i,'').trim();
 if(label)return`for the period ${label}`;
 if(e.periodFrom&&e.periodTo)return`for the period ${fmtDate(e.periodFrom)} to ${fmtDate(e.periodTo)}`;
 if(e.periodTo)return`for the period ending ${fmtDate(e.periodTo)}`;
 if(e.periodFrom)return`for the period from ${fmtDate(e.periodFrom)}`;
 return e.asAt?`for the period ending ${fmtDate(e.asAt)}`:'';}
/** Backwards-compatible name; now returns the full phrase above. */
export const periodText=reportDateText;
/** Normalise a share-text period argument so wording is never duplicated:
 *  full phrases pass through, a legacy bare range/label gains "for the period". */
export function sharePeriodPhrase(period?:string):string{
 const p=(period||'').trim();if(!p)return'';
 if(/^as on\b/i.test(p)||/^for the period\b/i.test(p))return p;
 return`for the period ${p}`;}

/* ---------------- 5) Management action tracker ---------------- */
export type DerivedActionStatus='open'|'in_progress'|'closed'|'overdue';
export function derivedActionStatus(a:ManagementAction,today=todayStr()):DerivedActionStatus{
 if(a.status==='closed')return'closed';
 if(a.dueDate&&a.dueDate<today)return'overdue';
 return a.status;}
export function actionCounts(actions:ManagementAction[],today=todayStr()){
 const c={total:actions.length,open:0,inProgress:0,closed:0,overdue:0};
 for(const a of actions){const s=derivedActionStatus(a,today);
  if(s==='open')c.open++;else if(s==='in_progress')c.inProgress++;else if(s==='closed')c.closed++;else c.overdue++;}
 return c;}

/* ---------------- 8) Third-party confirmations ---------------- */
export const TP_PENDING=['not_requested','requested','partially_received','not_received'];
export const tpIsPending=(t:ThirdPartyConfirmation)=>TP_PENDING.includes(t.status);
export const tpFollowUpOverdue=(t:ThirdPartyConfirmation,today=todayStr())=>tpIsPending(t)&&!!t.followUpDate&&t.followUpDate<today;
export function tpCounts(list:ThirdPartyConfirmation[],today=todayStr()){
 return{total:list.length,
  pending:list.filter(tpIsPending).length,
  received:list.filter(t=>t.status==='received').length,
  partiallyReceived:list.filter(t=>t.status==='partially_received').length,
  notRequested:list.filter(t=>t.status==='not_requested').length,
  overdueFollowUps:list.filter(t=>tpFollowUpOverdue(t,today)).length,
  pendingValue:list.filter(tpIsPending).reduce((s,t)=>s+(t.value||0),0),
  confirmedValue:list.filter(t=>t.status==='received'||t.status==='partially_received').reduce((s,t)=>s+(t.value||0),0)};}

/* ---------------- 7) Sampling / materiality ---------------- */
export const recordValue=(r:Rec)=>r.bookValue??(r.rate!=null?r.rate*(r.bookQty||0):0);
export const verificationStarted=(records:Rec[])=>records.some(r=>r.physicalQty!=null||(r.status&&r.status!=='pending'));
function seedHash(s:string){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
function rng(seed:string){let a=seedHash(seed||'SMRP');return()=>{a|=0;a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};}
function seededShuffle<T>(items:T[],seed:string):T[]{const r=rng(seed);const a=[...items];
 for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
const stableOrder=(records:Rec[])=>[...records].sort((x,y)=>(x.code||'').localeCompare(y.code||'')||x.id.localeCompare(y.id));
const EXCEPTION_STATUSES=['not_found','shortage','excess','damaged','expired','obsolete','location_mismatch','mismatch','recount_required'];

/** Returns recordId -> selection reason for the configured mode/method. */
export function selectSample(records:Rec[],cfg:SamplingConfig):Map<string,string>{
 const out=new Map<string,string>();
 if(cfg.mode==='full'){records.forEach(r=>out.set(r.id,'100% verification'));return out;}
 const ordered=stableOrder(records);
 switch(cfg.method){
  case 'materiality':{
   const thr=cfg.materialityThreshold;
   if(thr!=null&&thr>0)ordered.forEach(r=>{if(recordValue(r)>=thr)out.set(r.id,`Book value ≥ materiality threshold ${thr}`);});
   break;}
  case 'top_value':{
   const pct=Math.min(100,Math.max(0,cfg.coveragePercent));
   const sorted=[...ordered].sort((x,y)=>recordValue(y)-recordValue(x)||(x.code||'').localeCompare(y.code||''));
   const total=sorted.reduce((s,r)=>s+Math.max(0,recordValue(r)),0);
   if(total>0){let cum=0;for(const r of sorted){if(cum>=total*pct/100)break;cum+=Math.max(0,recordValue(r));out.set(r.id,`Top-value coverage ${pct}% of book value`);}}
   else{const n=Math.ceil(sorted.length*pct/100);sorted.slice(0,n).forEach(r=>out.set(r.id,`Top-value coverage ${pct}% (no values recorded — by line count)`));}
   break;}
  case 'random':{
   const n=cfg.sampleSize!=null?cfg.sampleSize:Math.ceil(ordered.length*Math.min(100,Math.max(0,cfg.samplePercent))/100);
   seededShuffle(ordered,cfg.seed).slice(0,Math.max(0,Math.min(ordered.length,n)))
    .forEach(r=>out.set(r.id,`Random sample (seed “${cfg.seed}”)`));
   break;}
  case 'stratified':{
   const pct=Math.min(100,Math.max(0,cfg.samplePercent));
   const strata=new Map<string,Rec[]>();
   ordered.forEach(r=>{const k=`${r.category||'—'} | ${r.location||r.warehouse||'—'}`;strata.set(k,[...(strata.get(k)||[]),r]);});
   strata.forEach((rs,k)=>{if(pct<=0)return;const n=Math.max(1,Math.ceil(rs.length*pct/100));
    seededShuffle(rs,`${cfg.seed}|${k}`).slice(0,n).forEach(r=>out.set(r.id,`Stratified sample ${pct}% — ${k} (seed “${cfg.seed}”)`));});
   break;}
  case 'risk_based':{
   ordered.forEach(r=>{const reasons:string[]=[];
    if(EXCEPTION_STATUSES.includes(r.status))reasons.push(`exception status ${r.status}`);
    if(r.physicalQty!=null&&r.physicalQty!==r.bookQty)reasons.push('book vs physical variance');
    if(cfg.materialityThreshold!=null&&cfg.materialityThreshold>0&&recordValue(r)>=cfg.materialityThreshold)reasons.push('value ≥ materiality threshold');
    const riskEntry=Object.entries(r.custom||{}).find(([k,v])=>/risk/i.test(k)&&/high|critical/i.test(v));
    if(riskEntry)reasons.push(`client risk flag ${riskEntry[0]}: ${riskEntry[1]}`);
    if(reasons.length)out.set(r.id,'Risk-based: '+reasons.join('; '));});
   break;}
  case 'manual':{
   const wanted=new Set(cfg.manualCodes.map(c=>c.trim().toLowerCase()).filter(Boolean));
   ordered.forEach(r=>{if(wanted.has((r.code||'').toLowerCase())||wanted.has(r.id.toLowerCase()))out.set(r.id,'Manually selected (specific item)');});
   break;}
 }
 return out;}
export function applySampling(records:Rec[],cfg:SamplingConfig):Rec[]{
 const sel=selectSample(records,cfg);
 return records.map(r=>({...r,selectedForVerification:sel.has(r.id),selectionReason:sel.get(r.id)||''}));}
export interface CoverageRow{key:string;total:number;selected:number;totalValue:number;selectedValue:number}
export function samplingCoverage(records:Rec[]){
 const sel=records.filter(r=>r.selectedForVerification);
 const totalValue=records.reduce((s,r)=>s+recordValue(r),0);
 const selectedValue=sel.reduce((s,r)=>s+recordValue(r),0);
 const by=(key:(r:Rec)=>string):CoverageRow[]=>{const m=new Map<string,CoverageRow>();
  records.forEach(r=>{const k=key(r)||'—';const row=m.get(k)||{key:k,total:0,selected:0,totalValue:0,selectedValue:0};
   row.total++;row.totalValue+=recordValue(r);
   if(r.selectedForVerification){row.selected++;row.selectedValue+=recordValue(r);}m.set(k,row);});
  return[...m.values()].sort((a,b)=>a.key.localeCompare(b.key));};
 return{totalLines:records.length,selectedLines:sel.length,
  linePercent:records.length?sel.length/records.length*100:0,
  totalValue,selectedValue,valuePercent:totalValue?selectedValue/totalValue*100:0,
  byCategory:by(r=>r.category),byLocation:by(r=>r.location||r.warehouse)};}
export const SAMPLING_METHOD_LABELS:Record<string,string>={materiality:'Materiality threshold',top_value:'Top-value coverage',random:'Random (reproducible seed)',stratified:'Stratified by category/location',risk_based:'Risk-based',manual:'Manual specific selection'};
export function samplingMethodologyText(eng:Engagement,records:Rec[]):string{
 const cfg=eng.sampling||defaultSampling();const cov=samplingCoverage(records);
 const pct=(n:number)=>n.toFixed(1)+'%';
 if(cfg.mode==='full')return`Scope: 100% physical verification — all ${cov.totalLines} line(s) were selected for verification. No sampling limitation applies.`;
 let basis='';
 if(cfg.method==='materiality')basis=`all lines with book value ≥ ${cfg.materialityThreshold??'—'} (materiality threshold)`;
 else if(cfg.method==='top_value')basis=`highest-value lines covering ${cfg.coveragePercent}% of total book value`;
 else if(cfg.method==='random')basis=`random selection of ${cfg.sampleSize!=null?cfg.sampleSize+' line(s)':cfg.samplePercent+'% of lines'} using reproducible seed “${cfg.seed}”`;
 else if(cfg.method==='stratified')basis=`stratified random selection of ${cfg.samplePercent}% of lines from each category/location stratum (minimum 1 per stratum) using reproducible seed “${cfg.seed}”`;
 else if(cfg.method==='risk_based')basis=`risk-based selection (exceptions/variances${cfg.materialityThreshold?`, value ≥ ${cfg.materialityThreshold}`:''}, client high-risk flags)${cfg.riskNote?'; basis recorded: '+cfg.riskNote:''}`;
 else basis=`manually specified items (${cfg.manualCodes.join(', ')||'none recorded'})`;
 return`Scope: sample-based physical verification — ${SAMPLING_METHOD_LABELS[cfg.method]}: ${basis}. Selected ${cov.selectedLines} of ${cov.totalLines} line(s) (${pct(cov.linePercent)} of lines, ${pct(cov.valuePercent)} of book value). Limitation: verification was restricted to the selected sample; unselected lines were not physically verified and no conclusion is expressed on them. Exceptions found in the sample should be evaluated for possible extension to unselected lines.`;}

/* ---------------- Signing snapshot (frontend) ---------------- */
const dataFingerprint=(s?:string)=>{if(!s)return'';let h=0;for(let i=0;i<s.length;i++)h=((h<<5)-h+s.charCodeAt(i))|0;return s.length+':'+h;};
export interface SnapshotExtras{managementActions?:ManagementAction[];thirdPartyConfirmations?:ThirdPartyConfirmation[];reportTemplate?:ReportTemplate}
export function snapshotHash(eng:Engagement,records:Rec[],extras:SnapshotExtras={}):string{
 const s=JSON.stringify([eng.id,eng.module,eng.clientName,eng.site,eng.signing.partnerId,eng.signing.place,eng.signing.date,
  (eng.signing.udin||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,''),
  eng.dateType,eng.periodFrom||'',eng.periodTo||'',eng.periodLabel||'',eng.asAt,
  eng.control||null,eng.sampling||null,
  records.map(r=>[r.id,r.code,r.bookQty,r.physicalQty,r.status,r.location,r.warehouse,r.custom,!!r.selectedForVerification,r.selectionReason||'']),
  (extras.managementActions||[]).map(a=>[a.id,a.action,a.owner,a.dueDate,a.status,a.closureEvidenceNote,a.closureEvidenceFileName,dataFingerprint(a.closureEvidenceData),a.closedDate||'',a.sourceRef]),
  (extras.thirdPartyConfirmations||[]).map(t=>[t.id,t.holderType,t.holderName,t.location,t.itemsDescription,t.qty,t.value,t.requestedDate,t.receivedDate,t.status,t.evidenceNote,t.evidenceFileName,dataFingerprint(t.evidenceData),t.followUpDate]),
  // Editable report template wording is signed content: editing it after
  // partner signing changes this hash and invalidates the signature.
  extras.reportTemplate?[extras.reportTemplate.module,extras.reportTemplate.scope,extras.reportTemplate.methodology,extras.reportTemplate.limitations,extras.reportTemplate.remarks]:null]);
 let h=0;for(let i=0;i<s.length;i++)h=((h<<5)-h+s.charCodeAt(i))|0;return String(h);}
export const reportTemplateFor=(state:AppState,module:ModuleKind):ReportTemplate=>
 (state.reportTemplates||[]).find(t=>t.module===module)||defaultReportTemplate(module);
export const snapshotExtrasFor=(state:AppState,engId:string):SnapshotExtras=>{
 const eng=state.engagements.find(e=>e.id===engId);
 return{managementActions:(state.managementActions||[]).filter(a=>a.engagementId===engId),
  thirdPartyConfirmations:(state.thirdPartyConfirmations||[]).filter(t=>t.engagementId===engId),
  reportTemplate:eng?reportTemplateFor(state,eng.module):undefined};};

/* ---------------- Migration: old localStorage / old backup ---------------- */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function migrateEngagement(raw:any):Engagement{
 const e={...raw} as Engagement;
 e.module=e.module==='inventory'?'inventory':'fixed';
 e.dateType=inferDateType(e);
 e.periodFrom=e.periodFrom||'';e.periodTo=e.periodTo||'';e.periodLabel=e.periodLabel||'';
 e.control={...emptyControl(),...(raw?.control||{})};
 e.control.visitDates=Array.isArray(e.control.visitDates)?e.control.visitDates:[];
 e.control.attendance=Array.isArray(e.control.attendance)?e.control.attendance:[];
 e.sampling={...defaultSampling(),...(raw?.sampling||{})};
 e.sampling.manualCodes=Array.isArray(e.sampling.manualCodes)?e.sampling.manualCodes:[];
 e.cutoff=e.cutoff||{};e.signing={...emptySigning(),...(raw?.signing||{})};
 e.reviewStatus=e.reviewStatus||'Draft';e.photoPolicy=e.photoPolicy||'optional';
 e.blindCount=!!e.blindCount;e.tolerance=e.tolerance??0;
 e.archived=!!e.archived;e.archivedAt=e.archivedAt||'';e.archivedBy=e.archivedBy||'';e.archiveReason=e.archiveReason||'';
 e.retentionUntil=e.retentionUntil||'';e.retentionNote=e.retentionNote||'';
 e.lastBackupAt=e.lastBackupAt||'';e.lastBackupBy=e.lastBackupBy||'';e.lastBackupFileName=e.lastBackupFileName||'';
 return e;}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function migrateState(raw:any):AppState{
 const src=raw&&typeof raw==='object'?raw:{};
 const oldFormat=!Array.isArray(src.managementActions)||!Array.isArray(src.thirdPartyConfirmations)
  ||!Array.isArray(src.engagementMembers)||!Array.isArray(src.reportTemplates)
  ||(src.engagements||[]).some((e:any)=>!e.dateType||!e.control||!e.sampling);
 const state:AppState={
  engagements:(src.engagements||[]).map(migrateEngagement),
  records:(src.records||[]).map((r:any)=>({...r,custom:r.custom||{},photos:r.photos||[],history:r.history||[],
   // Pre-sampling records were all in scope; preserve that.
   selectedForVerification:r.selectedForVerification??true,selectionReason:r.selectionReason||''})),
  partners:src.partners||[],confirmations:src.confirmations||[],audit:src.audit||[],
  templates:src.templates||[],
  team:(src.team||[]).map((m:any)=>({id:m.id,name:m.name||'',email:m.email||'',
   role:(ROLES.includes(m.role)?m.role:'verifier') as Role,active:m.active!==false})),
  managementActions:src.managementActions||[],thirdPartyConfirmations:src.thirdPartyConfirmations||[],
  engagementMembers:src.engagementMembers||[],
  reportTemplates:(()=>{const given=Array.isArray(src.reportTemplates)?src.reportTemplates:[];
   return defaultReportTemplates().map(d=>{const g=given.find((t:any)=>t.module===d.module);
    return g?{...d,...g}:d;});})(),
  currentUserId:src.currentUserId||'',
  acceptanceChecklist:Array.isArray(src.acceptanceChecklist)?src.acceptanceChecklist:[],
  completedImports:Array.isArray(src.completedImports)?src.completedImports:[]};
 if(!state.team.some(m=>m.id===state.currentUserId))
  state.currentUserId=state.team.find(m=>m.role==='admin')?.id||state.team[0]?.id||'';
 if(oldFormat){
  // The snapshot-hash inputs grew (date type/control/sampling/actions/third-party).
  // A signature made by the older build over this same local data is re-bound to
  // the new hash instead of being spuriously invalidated on upgrade/restore.
  state.engagements=state.engagements.map(e=>e.signing.status==='signed'
   ?{...e,signing:{...e.signing,snapshotHash:snapshotHash(e,state.records.filter(r=>r.engagementId===e.id),snapshotExtrasFor(state,e.id))}}:e);}
 return state;}
/** Restore a backup.json payload (single engagement) into current state, or a
 *  full AppState backup. Returns the merged, migrated state + engagement id. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function restoreBackup(current:AppState,backup:any):{state:AppState;engagementId:string}{
 if(backup&&Array.isArray(backup.engagements)){const s=migrateState(backup);return{state:s,engagementId:s.engagements[0]?.id||''};}
 if(!backup?.engagement)throw new Error('Not a SMRP VerifySuite backup (missing engagement)');
 const eng=migrateEngagement(backup.engagement);
 const merged=migrateState({...current,
  engagements:[...current.engagements.filter(e=>e.id!==eng.id),eng],
  records:[...current.records.filter(r=>r.engagementId!==eng.id),...(backup.records||[])],
  confirmations:[...current.confirmations.filter(c=>c.engagementId!==eng.id),...(backup.confirmations||[])],
  managementActions:[...(current.managementActions||[]).filter(a=>a.engagementId!==eng.id),...(backup.managementActions||[])],
  thirdPartyConfirmations:[...(current.thirdPartyConfirmations||[]).filter(t=>t.engagementId!==eng.id),...(backup.thirdPartyConfirmations||[])],
  engagementMembers:[...(current.engagementMembers||[]).filter(m=>m.engagementId!==eng.id),...(backup.engagementMembers||[])],
  reportTemplates:backup.reportTemplate
   ?(current.reportTemplates||[]).map(t=>t.module===backup.reportTemplate.module?{...t,...backup.reportTemplate}:t)
   :current.reportTemplates,
  completedImports:[...(current.completedImports||[]).filter(b=>b.engagementId!==eng.id),...(backup.completedImports||[])],
  audit:[...(backup.audit||[]),...current.audit]});
 const oldBackup=!Array.isArray(backup.managementActions)||!Array.isArray(backup.thirdPartyConfirmations)||!backup.engagement.dateType||!backup.reportTemplate;
 if(oldBackup){ // re-bind an older build's signature to the enlarged hash inputs
  const e=merged.engagements.find(x=>x.id===eng.id);
  if(e&&e.signing.status==='signed')e.signing={...e.signing,snapshotHash:snapshotHash(e,merged.records.filter(r=>r.engagementId===eng.id),snapshotExtrasFor(merged,eng.id))};}
 return{state:merged,engagementId:eng.id};}
export {defaultDateType};
