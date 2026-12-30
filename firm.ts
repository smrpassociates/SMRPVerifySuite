// Firm-level layer: role/assigned-access model, cross-engagement analytics,
// reminders centre, archive/retention/backup status and the acceptance
// checklist. Pure logic — the same rules are enforced in Supabase by
// profiles.role + engagement_members + RLS (see supabase/migrations).
// Analytics/reminders/audit ALWAYS operate only on engagements the acting
// user can access.
import type {AppState,Engagement,ModuleKind,Rec,Role,TeamMember} from '../types';
import {actionCounts,derivedActionStatus,samplingCoverage,tpCounts,tpFollowUpOverdue,tpIsPending,todayStr} from './features';
import {isException,totals} from './core';

/* ---------------- Roles & assigned access ---------------- */
export const ROLE_RANK:Record<Role,number>={viewer:0,verifier:1,reviewer:2,partner:3,admin:4};
export const isBroadRole=(role?:Role)=>role==='admin'||role==='partner';
export function currentUser(state:AppState):TeamMember|undefined{
 return state.team.find(m=>m.id===state.currentUserId&&m.active!==false)
  ||state.team.find(m=>m.active!==false);}
/** Effective role on an engagement: admin/partner broad access everywhere;
 *  reviewer/verifier/viewer only where assigned, capped at their global role
 *  (an assignment can restrict, never elevate). Null = no access. */
export function effectiveRole(state:AppState,user:TeamMember|undefined,eng:Engagement):Role|null{
 if(!user||user.active===false)return null;
 if(isBroadRole(user.role))return user.role;
 const assignment=(state.engagementMembers||[]).find(m=>m.engagementId===eng.id&&m.memberId===user.id);
 if(!assignment)return null;
 return ROLE_RANK[assignment.role]<=ROLE_RANK[user.role]?assignment.role:user.role;}
export const canAccessEngagement=(state:AppState,user:TeamMember|undefined,eng:Engagement)=>
 effectiveRole(state,user,eng)!==null;
export const accessibleEngagements=(state:AppState,user:TeamMember|undefined)=>
 state.engagements.filter(e=>canAccessEngagement(state,user,e));
/** Write = verify/count/edit engagement data. Viewer read-only; archived
 *  engagements read-only for everyone (unarchive first); locked-final only
 *  admin/partner may change (unlock with reason). */
export function canWriteEngagement(state:AppState,user:TeamMember|undefined,eng:Engagement):boolean{
 const role=effectiveRole(state,user,eng);if(!role||role==='viewer')return false;
 if(eng.archived)return false;
 if(eng.reviewStatus==='Locked-final'&&!isBroadRole(role))return false;
 return true;}
/** Review workflow transitions: reviewer (assigned) / partner / admin. */
export function canReviewEngagement(state:AppState,user:TeamMember|undefined,eng:Engagement):boolean{
 const role=effectiveRole(state,user,eng);
 return !!role&&(isBroadRole(role)||role==='reviewer')&&!eng.archived;}
export const canManageFirm=(user?:TeamMember)=>!!user&&user.active!==false&&isBroadRole(user.role);
/** Archive / lock / retention / delete: admin/partner only. */
export const canArchiveOrDelete=canManageFirm;
/** Report template wording: partner/admin only. */
export const canEditReportTemplates=canManageFirm;
/** Engagement member assignment: admin/partner only. */
export const canManageMembers=canManageFirm;
export const assignedMembers=(state:AppState,engId:string)=>
 (state.engagementMembers||[]).filter(m=>m.engagementId===engId);

/* ---------------- Engagement year / lifecycle status ---------------- */
export function engagementYear(eng:Engagement):string{
 const d=eng.periodTo||eng.asAt||eng.periodFrom||'';
 const m=/^(\d{4})-(\d{2})/.exec(d);if(!m)return'—';
 const y=Number(m[1]),mo=Number(m[2]);
 // Indian FY label: Apr–Mar. e.g. period ending Mar 2026 -> FY 2025-26.
 const fyStart=mo>=4?y:y-1;
 return`FY ${fyStart}-${String(fyStart+1).slice(2)}`;}
export type BackupStatus='never'|'stale'|'current';
export const BACKUP_STALE_DAYS=7;
const daysBetween=(a:string,b:string)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
export function backupStatus(eng:Engagement,today=todayStr()):{status:BackupStatus;days:number|null}{
 if(!eng.lastBackupAt)return{status:'never',days:null};
 const days=daysBetween(eng.lastBackupAt.slice(0,10),today);
 return{status:days>BACKUP_STALE_DAYS?'stale':'current',days};}
export type RetentionStatus='not_set'|'retained'|'due_for_deletion';
export function retentionStatus(eng:Engagement,today=todayStr()):RetentionStatus{
 if(!eng.retentionUntil)return'not_set';
 return eng.retentionUntil<=today?'due_for_deletion':'retained';}
/** Delete is allowed only for admin/partner, on an archived engagement whose
 *  retention date has passed. (UI additionally requires typed confirmation.) */
export function canDeleteEngagement(user:TeamMember|undefined,eng:Engagement,today=todayStr()):boolean{
 return canArchiveOrDelete(user)&&!!eng.archived&&retentionStatus(eng,today)==='due_for_deletion';}

/* ---------------- Cross-engagement analytics ---------------- */
export interface EngagementAnalytics{
 engagementId:string;clientName:string;module:ModuleKind;site:string;year:string;
 reviewStatus:string;signingStatus:string;archived:boolean;reportDueDate:string;
 lines:number;verified:number;progressPercent:number;book:number;physical:number;variance:number;
 exceptions:number;exceptionRatePercent:number;bookValue:number;
 selectedLines:number;samplingLinePercent:number;samplingValuePercent:number;
 photoLines:number;photoPercent:number;
 actionsOpen:number;actionsOverdue:number;actionsClosed:number;
 thirdPartyPending:number;thirdPartyReceived:number;thirdPartyOverdueFollowUps:number;
 backupStatus:BackupStatus;lastBackupAt:string;retentionUntil:string}
export function engagementAnalytics(state:AppState,eng:Engagement,today=todayStr()):EngagementAnalytics{
 const records=state.records.filter(r=>r.engagementId===eng.id);
 const t=totals(records);const cov=samplingCoverage(records);
 const ac=actionCounts((state.managementActions||[]).filter(a=>a.engagementId===eng.id),today);
 const tc=tpCounts((state.thirdPartyConfirmations||[]).filter(x=>x.engagementId===eng.id),today);
 const photoLines=records.filter(r=>(r.photos||[]).length>0).length;
 const pct=(n:number,d:number)=>d?Math.round(n/d*10000)/100:0;
 return{engagementId:eng.id,clientName:eng.clientName,module:eng.module,site:eng.site,
  year:engagementYear(eng),reviewStatus:eng.reviewStatus,signingStatus:eng.signing.status,
  archived:!!eng.archived,reportDueDate:eng.control?.reportDueDate||'',
  lines:t.lines,verified:t.verified,progressPercent:pct(t.verified,t.lines),
  book:t.book,physical:t.physical,variance:t.variance,exceptions:t.exceptions,
  exceptionRatePercent:pct(t.exceptions,t.lines),bookValue:t.bookValue,
  selectedLines:cov.selectedLines,samplingLinePercent:Math.round(cov.linePercent*100)/100,
  samplingValuePercent:Math.round(cov.valuePercent*100)/100,
  photoLines,photoPercent:pct(photoLines,t.lines),
  actionsOpen:ac.open+ac.inProgress,actionsOverdue:ac.overdue,actionsClosed:ac.closed,
  thirdPartyPending:tc.pending,thirdPartyReceived:tc.received,
  thirdPartyOverdueFollowUps:tc.overdueFollowUps,
  backupStatus:backupStatus(eng,today).status,lastBackupAt:eng.lastBackupAt||'',
  retentionUntil:eng.retentionUntil||''};}
export interface AnalyticsFilters{client?:string;module?:ModuleKind|'all';year?:string;
 reviewStatus?:string;signingStatus?:string;archived?:'all'|'active'|'archived';search?:string}
/** Analytics rows for ACCESSIBLE engagements only, after filters. */
export function analyticsRows(state:AppState,user:TeamMember|undefined,
 filters:AnalyticsFilters={},today=todayStr()):EngagementAnalytics[]{
 return accessibleEngagements(state,user)
  .map(e=>engagementAnalytics(state,e,today))
  .filter(r=>(!filters.client||r.clientName===filters.client)
   &&(!filters.module||filters.module==='all'||r.module===filters.module)
   &&(!filters.year||r.year===filters.year)
   &&(!filters.reviewStatus||r.reviewStatus===filters.reviewStatus)
   &&(!filters.signingStatus||r.signingStatus===filters.signingStatus)
   &&(!filters.archived||filters.archived==='all'||(filters.archived==='archived')===r.archived)
   &&(!filters.search||`${r.clientName} ${r.site} ${r.year}`.toLowerCase().includes(filters.search.toLowerCase())))
  .sort((a,b)=>a.clientName.localeCompare(b.clientName)||a.year.localeCompare(b.year)||a.module.localeCompare(b.module));}
export type AnalyticsGroupBy='none'|'client'|'year'|'module'|'reviewStatus'|'signingStatus';
export interface AnalyticsGroup{key:string;engagements:number;lines:number;verified:number;
 progressPercent:number;book:number;physical:number;variance:number;exceptions:number;
 bookValue:number;actionsOpen:number;actionsOverdue:number;thirdPartyPending:number;signed:number}
export function groupAnalytics(rows:EngagementAnalytics[],groupBy:AnalyticsGroupBy):AnalyticsGroup[]{
 const keyOf=(r:EngagementAnalytics)=>groupBy==='client'?r.clientName:groupBy==='year'?r.year
  :groupBy==='module'?(r.module==='fixed'?'Fixed Assets':'Inventory')
  :groupBy==='reviewStatus'?r.reviewStatus:groupBy==='signingStatus'?r.signingStatus:'All engagements';
 const m=new Map<string,AnalyticsGroup>();
 rows.forEach(r=>{const k=keyOf(r);
  const g=m.get(k)||{key:k,engagements:0,lines:0,verified:0,progressPercent:0,book:0,physical:0,
   variance:0,exceptions:0,bookValue:0,actionsOpen:0,actionsOverdue:0,thirdPartyPending:0,signed:0};
  g.engagements++;g.lines+=r.lines;g.verified+=r.verified;g.book+=r.book;g.physical+=r.physical;
  g.variance+=r.variance;g.exceptions+=r.exceptions;g.bookValue+=r.bookValue;
  g.actionsOpen+=r.actionsOpen;g.actionsOverdue+=r.actionsOverdue;
  g.thirdPartyPending+=r.thirdPartyPending;if(r.signingStatus==='signed')g.signed++;
  m.set(k,g);});
 const out=[...m.values()].sort((a,b)=>a.key.localeCompare(b.key));
 out.forEach(g=>g.progressPercent=g.lines?Math.round(g.verified/g.lines*10000)/100:0);
 return out;}
export const ANALYTICS_COLUMNS:(keyof EngagementAnalytics)[]=['clientName','module','year','site',
 'reviewStatus','signingStatus','archived','reportDueDate','lines','verified','progressPercent',
 'book','physical','variance','exceptions','exceptionRatePercent','bookValue','selectedLines',
 'samplingLinePercent','samplingValuePercent','photoLines','photoPercent','actionsOpen',
 'actionsOverdue','actionsClosed','thirdPartyPending','thirdPartyReceived',
 'thirdPartyOverdueFollowUps','backupStatus','lastBackupAt','retentionUntil'];
const csvCell=(v:unknown)=>{const s=String(v??'');return/[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
export function analyticsCsv(rows:EngagementAnalytics[]):string{
 return[ANALYTICS_COLUMNS.join(','),
  ...rows.map(r=>ANALYTICS_COLUMNS.map(c=>csvCell(r[c])).join(','))].join('\n');}

/* ---------------- Reminders centre ---------------- */
export type ReminderKind='report_due'|'action_due'|'third_party_followup'|'review_pending'
 |'backup_stale'|'retention_due'|'reconfirmation'|'signing_changed';
export interface Reminder{id:string;kind:ReminderKind;engagementId:string;clientName:string;
 module:ModuleKind;title:string;detail:string;dueDate:string;severity:'overdue'|'due_soon'|'info'}
export const REMINDER_SOON_DAYS=14;
export function buildReminders(state:AppState,user:TeamMember|undefined,today=todayStr()):Reminder[]{
 const out:Reminder[]=[];const soon=new Date(Date.parse(today)+REMINDER_SOON_DAYS*86400000)
  .toISOString().slice(0,10);
 const sev=(due:string):Reminder['severity']=>due<today?'overdue':due<=soon?'due_soon':'info';
 for(const eng of accessibleEngagements(state,user)){
  const base={engagementId:eng.id,clientName:eng.clientName,module:eng.module};
  if(eng.signing.status==='changed_after_signing')
   out.push({id:eng.id+':signing',kind:'signing_changed',...base,
    title:'Changed after partner signing — re-signing required',
    detail:eng.clientName,dueDate:today,severity:'overdue'});
  const reconf=state.confirmations.some(c=>c.engagementId===eng.id&&c.changedAfter);
  if(reconf)out.push({id:eng.id+':reconf',kind:'reconfirmation',...base,
   title:'Client reconfirmation required (changed after confirmation)',
   detail:eng.clientName,dueDate:today,severity:'overdue'});
  if(eng.archived){
   if(retentionStatus(eng,today)==='due_for_deletion')
    out.push({id:eng.id+':retention',kind:'retention_due',...base,
     title:'Retention period over — eligible for deletion review',
     detail:`Retention until ${eng.retentionUntil}`,dueDate:eng.retentionUntil||today,severity:'due_soon'});
   continue; // archived: no operational reminders
  }
  const due=eng.control?.reportDueDate||'';
  if(due&&eng.signing.status!=='signed'&&due<=soon)
   out.push({id:eng.id+':report',kind:'report_due',...base,
    title:due<today?'Report overdue':'Report due soon',
    detail:`Due ${due} · ${eng.reviewStatus} · signing ${eng.signing.status}`,
    dueDate:due,severity:sev(due)});
  if(eng.reviewStatus==='Submitted for review')
   out.push({id:eng.id+':review',kind:'review_pending',...base,
    title:'Submitted for review — reviewer action pending',
    detail:eng.clientName,dueDate:due||today,severity:due&&due<today?'overdue':'due_soon'});
  (state.managementActions||[]).filter(a=>a.engagementId===eng.id&&a.status!=='closed')
   .forEach(a=>{const ds=derivedActionStatus(a,today);
    if(a.dueDate&&(ds==='overdue'||a.dueDate<=soon))
     out.push({id:a.id,kind:'action_due',...base,
      title:ds==='overdue'?'Management action overdue':'Management action due soon',
      detail:`${a.action} · Owner ${a.owner||'—'} · Due ${a.dueDate}`,
      dueDate:a.dueDate,severity:sev(a.dueDate)});});
  (state.thirdPartyConfirmations||[]).filter(t=>t.engagementId===eng.id&&tpIsPending(t))
   .forEach(t=>{const overdue=tpFollowUpOverdue(t,today);
    if(overdue||(t.followUpDate&&t.followUpDate<=soon)||t.status==='not_requested')
     out.push({id:t.id,kind:'third_party_followup',...base,
      title:t.status==='not_requested'?'Third-party confirmation not requested'
       :overdue?'Third-party follow-up overdue':'Third-party follow-up due soon',
      detail:`${t.holderName} · ${t.itemsDescription} · Status ${t.status.replace(/_/g,' ')}${t.followUpDate?' · Follow-up '+t.followUpDate:''}`,
      dueDate:t.followUpDate||today,severity:overdue?'overdue':'due_soon'});});
  const bk=backupStatus(eng,today);
  if(bk.status!=='current')
   out.push({id:eng.id+':backup',kind:'backup_stale',...base,
    title:bk.status==='never'?'No backup taken yet':'Backup is stale',
    detail:bk.status==='never'?'Take a backup ZIP and save it to Drive.'
     :`Last backup ${bk.days} day(s) ago (${(eng.lastBackupAt||'').slice(0,10)}).`,
    dueDate:today,severity:'info'});
 }
 const rank={overdue:0,due_soon:1,info:2};
 return out.sort((a,b)=>rank[a.severity]-rank[b.severity]||a.dueDate.localeCompare(b.dueDate)
  ||a.clientName.localeCompare(b.clientName));}

/* ---------------- Merged audit (accessible engagements + firm events) --- */
export function mergedAudit(state:AppState,user:TeamMember|undefined,search=''){
 const accessibleIds=new Set(accessibleEngagements(state,user).map(e=>e.id));
 const nameById=new Map(state.engagements.map(e=>[e.id,e.clientName]));
 return state.audit
  .filter(a=>!a.engagementId||accessibleIds.has(a.engagementId))
  .map(a=>({...a,clientName:a.engagementId?nameById.get(a.engagementId)||'(deleted engagement)':'Firm'}))
  .filter(a=>!search||`${a.actor} ${a.action} ${a.detail} ${a.clientName}`.toLowerCase().includes(search.toLowerCase()))
  .sort((a,b)=>b.at.localeCompare(a.at));}

/* ---------------- Acceptance checklist ---------------- */
export const ACCEPTANCE_CHECKLIST:{id:string;section:string;label:string}[]=[
 {id:'roles-assignment',section:'Roles & access',label:'Reviewer/verifier/viewer see only assigned engagements; admin/partner see all'},
 {id:'roles-write',section:'Roles & access',label:'Viewer is read-only; verifier cannot review-approve, archive, delete or edit templates'},
 {id:'roles-rls',section:'Roles & access',label:'Supabase RLS verified with admin/partner/reviewer/verifier/viewer + outside-domain account'},
 {id:'draft-graphs',section:'Reports',label:'Draft (unsigned) v8 PDF/Word/Excel/on-screen show exactly 3 graphs within their sections (table below each) and no partner signature'},
 {id:'final-graphs',section:'Reports',label:'Final partner-signed v8 report is 3-5 pages: Client Details/period page 1, variance qty & amount with Pending Qty separate (Book = Physical + Shortage - Excess + Pending), 4 graphs within sections with table below each, Conclusion, recorded client confirmation, partner sign-off with UDIN, LLP footer page 1 only; no Partner Signed/review-status banner on page 1; Excel Summary first with formula + cached-value Detailed Variance'},
 {id:'signing',section:'Reports',label:'Only selected partner signs with private PIN + 18-char UDIN; wrong PIN locks after 5 attempts'},
 {id:'template-wording',section:'Reports',label:'Template wording (scope/methodology/limitations/remarks) appears in reports; editing after signing invalidates signature'},
 {id:'firm-analytics',section:'Firm dashboard',label:'Firm analytics filters/grouping correct across clients/years/modules; CSV/Excel/PDF export matches screen'},
 {id:'reminders',section:'Firm dashboard',label:'Reminders centre lists due reports, overdue actions, third-party follow-ups, review pending and stale backups'},
 {id:'archive-retention',section:'Firm dashboard',label:'Archive/lock makes engagement read-only; delete only admin/partner after retention date with confirmation'},
 {id:'import-duplicates',section:'Import & scale',label:'Duplicate code/serial/barcode warnings shown before import; large-register warning/cap and pagination work'},
 {id:'backup-restore',section:'Backup',label:'Backup ZIP taken, saved to Drive and restore tested on dummy data; backup status updates'},
 {id:'offline',section:'Field use',label:'Offline prepare/save/sync tested on phone; QR/barcode scan and photo capture tested'},
 {id:'audit',section:'Audit',label:'Merged audit view shows firm + engagement events; audit is append-only in Supabase'},
 {id:'branding',section:'Branding',label:'SMRP logo left-aligned, first-page office footer with HALOL, Created-by attribution in app/PDF/Word/Excel'},
];
export const acceptanceProgress=(state:AppState)=>{
 const done=new Set((state.acceptanceChecklist||[]).filter(i=>i.done).map(i=>i.id));
 return{done:ACCEPTANCE_CHECKLIST.filter(i=>done.has(i.id)).length,total:ACCEPTANCE_CHECKLIST.length};};
export {isException};
export type {Rec};
