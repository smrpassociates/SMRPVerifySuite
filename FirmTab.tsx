import {useMemo,useState} from 'react';
import type {AppState,Engagement,ModuleKind,Rec,Role,TeamMember} from './types';
import {ROLES,uid} from './types';
import {BRAND,groupVariance,inr,invalidateAllIfChanged,isException,num,pendingIdentityText,statusProgress,valuationBasisText,varianceLine,varianceTotals} from './lib/core';
import {fmtDate,reportTemplateFor} from './lib/features';
import {buildReportCharts,renderChartSvg} from './lib/charts';
import {downloadFile} from './lib/offline';
import {conclusionRows,fmtPct,graphicalHeading,keyFindingsRows,makeAnalyticsCsv,makeAnalyticsExcel,makeAnalyticsPdf,seriousExceptions,templateWordingLines,varianceSummaryRows} from './lib/reports';
import {ACCEPTANCE_CHECKLIST,acceptanceProgress,accessibleEngagements,analyticsRows,assignedMembers,
 backupStatus,buildReminders,canArchiveOrDelete,canDeleteEngagement,canEditReportTemplates,
 canManageFirm,canManageMembers,effectiveRole,engagementYear,groupAnalytics,mergedAudit,
 retentionStatus,type AnalyticsGroupBy} from './lib/firm';

type Update=(fn:(s:AppState)=>AppState,kind?:string)=>void;

/** On-screen v8 report: graphs distributed within their sections, each
 *  followed by its table. Draft = 3 graphs; final = 4 important graphs.
 *  Same specs/data as PDF/Word/Excel. */
export function ReportCharts({state,eng,records}:{state:AppState;eng:Engagement;records:Rec[]}){
 const charts=buildReportCharts(state,eng,records);
 const signed=eng.signing.status==='signed';
 const vt=varianceTotals(records,eng.module);
 const locLabel=eng.module==='fixed'?'Location':'Warehouse';
 const amt=(n:number)=>(n<0?'-':'')+inr(Math.abs(n));
 const chartCard=(id:string)=>{const c=charts.find(x=>x.id===id);if(!c)return null;
  return <div className="card chart-card" data-chart-id={c.id}>
   <div dangerouslySetInnerHTML={{__html:renderChartSvg(c)}}/>
   {c.note&&<p className="small">{c.note}</p>}</div>;};
 const groupTable=(by:'category'|'location',label:string)=>{
  const groups=groupVariance(records,eng.module,
   by==='category'?r=>r.category:r=>(eng.module==='fixed'?r.location:r.warehouse))
   .sort((a,b)=>b.book-a.book);
  return <div className="table-scroll"><table>
   <thead><tr><th>{label}</th><th>Lines</th><th>Book</th><th>Physical</th>
    <th>Shortage Qty</th><th>Excess Qty</th><th>Pending Qty</th>
    <th>Shortage ₹</th><th>Excess ₹</th><th>Net Variance ₹</th></tr></thead>
   <tbody>{groups.map(g=><tr key={g.key}><td>{g.key}</td><td>{g.lines}</td>
     <td>{num(g.book)}</td><td>{num(g.physical)}</td><td>{num(g.shortageQty)}</td>
     <td>{num(g.excessQty)}</td><td>{num(g.pendingQty)}</td>
     <td>{amt(g.shortageAmount)}</td><td>{amt(g.excessAmount)}</td>
     <td>{amt(g.netAmount)}</td></tr>)}
    <tr><td><b>Total</b></td><td><b>{vt.lines}</b></td><td><b>{num(vt.book)}</b></td>
     <td><b>{num(vt.physical)}</b></td><td><b>{num(vt.shortageQty)}</b></td>
     <td><b>{num(vt.excessQty)}</b></td><td><b>{num(vt.pendingQty)}</b></td>
     <td><b>{amt(vt.shortageAmount)}</b></td><td><b>{amt(vt.excessAmount)}</b></td>
     <td><b>{amt(vt.netAmount)}</b></td></tr></tbody></table></div>;};
 const progress=statusProgress(records);
 if(!progress.some(r=>r.status==='Pending'))
  progress.splice(Math.min(1,progress.length),0,
   {status:'Pending',lines:0,percent:0,remarks:'No pending verification'});
 const serious=seriousExceptions(records,eng.module);
 return <section aria-label="Report graphs">
  <h4>{graphicalHeading(eng)} — v8 report preview ({charts.length} graph{charts.length===1?'':'s'} in sections)</h4>
  {!signed&&<p className="warn">Draft — unsigned: exactly 3 graphs in their sections (verification progress, category, exceptions); the location/warehouse graph is added in the final partner-signed report (4 important graphs). No partner signature is shown in a draft.</p>}
  <h4>Variance Summary — Quantity &amp; Amount</h4>
  <div className="table-scroll"><table>
   <thead><tr><th>Variance</th><th>Qty</th><th>Amount</th><th>% of book value</th></tr></thead>
   <tbody>{varianceSummaryRows(vt).map(([label,qty,a,p])=>
    <tr key={label}><td>{label}</td><td>{num(qty)}</td><td>{amt(a)}</td><td>{fmtPct(p)}</td></tr>)}
   </tbody></table></div>
  <p className="small">{valuationBasisText(eng.module)} {pendingIdentityText(vt)}
   {vt.unvaluedExcessQty?` Excess qty ${num(vt.unvaluedExcessQty)} not in books — value to be ascertained.`:''}</p>
  <h4>Key Findings</h4>
  {keyFindingsRows(state,eng,records).map(([n,f,d])=>
   <p key={n} className="small"><b>{n}. {f}:</b> {d}</p>)}
  <h4>Verification Progress</h4>{chartCard('status')}
  <div className="table-scroll"><table>
   <thead><tr><th>Status</th><th>Lines</th><th>% of lines</th><th>Remarks</th></tr></thead>
   <tbody>{progress.map(r=><tr key={r.status}><td>{r.status}</td><td>{r.lines}</td>
     <td>{fmtPct(r.percent)}</td><td>{r.remarks}</td></tr>)}
    <tr><td><b>Total lines</b></td><td><b>{vt.lines}</b></td><td><b>100%</b></td>
     <td>Verified {vt.verified} of {vt.lines}</td></tr></tbody></table></div>
  <h4>Analysis by Category — Qty &amp; Amount</h4>{chartCard('category_book_physical')}
  {groupTable('category','Category')}
  <h4>Analysis by {locLabel} — Qty &amp; Amount</h4>
  {chartCard('location_book_physical')||<p className="small">Draft — location/warehouse graph in final report; table below.</p>}
  {groupTable('location',locLabel)}
  <h4>Exceptions</h4>{chartCard('exceptions')}
  {serious.length?<div className="table-scroll"><table>
   <thead><tr><th>Code</th><th>Asset / Item</th><th>Status</th><th>Book</th>
    <th>Physical</th><th>Variance ₹</th><th>{locLabel}</th></tr></thead>
   <tbody>{serious.slice(0,10).map(r=>{const v=varianceLine(r,eng.module);
    return <tr key={r.id}><td>{r.code}</td><td>{r.name}</td><td>{r.status}</td>
     <td>{num(r.bookQty)}</td><td>{v.physicalQty==null?'Pending':num(v.physicalQty)}</td>
     <td>{v.valueToBeAscertained?'Value to be ascertained':v.netAmount?amt(v.netAmount):'—'}</td>
     <td>{eng.module==='fixed'?r.location:r.warehouse}</td></tr>;})}</tbody></table></div>
   :<p className="small">No serious exceptions requiring management attention.
     ({records.filter(isException).length} exception line(s) in Excel.)</p>}
  <h4>Conclusion</h4>
  <div className="table-scroll"><table>
   <thead><tr><th>Overall result</th><th>Detail</th></tr></thead>
   <tbody>{conclusionRows(state,eng,records).map(([k,v])=>
    <tr key={k}><td><b>{k}</b></td><td>{v}</td></tr>)}</tbody></table></div>
  <h4>Report Wording (template)</h4>
  {templateWordingLines(state,eng).map(([k,v])=><div key={k}><p><b>{k}</b></p><p className="small">{v}</p></div>)}
 </section>;}

export function FirmTab({state,user,update,setMsg,audit,onOpenEngagement}:{
 state:AppState;user?:TeamMember;update:Update;setMsg:(m:string)=>void;
 audit:(action:string,detail:string,engagementId?:string)=>void;
 onOpenEngagement:(id:string)=>void}){
 const accessible=useMemo(()=>accessibleEngagements(state,user),[state,user]);
 const reminders=useMemo(()=>buildReminders(state,user),[state,user]);
 const [reminderKind,setReminderKind]=useState('all');
 const [client,setClient]=useState('');const [module,setModule]=useState<'all'|ModuleKind>('all');
 const [year,setYear]=useState('');const [reviewStatus,setReviewStatus]=useState('');
 const [signingStatus,setSigningStatus]=useState('');const [archived,setArchived]=useState<'all'|'active'|'archived'>('all');
 const [search,setSearch]=useState('');const [groupBy,setGroupBy]=useState<AnalyticsGroupBy>('client');
 const rows=useMemo(()=>analyticsRows(state,user,{client:client||undefined,module,year:year||undefined,
  reviewStatus:reviewStatus||undefined,signingStatus:signingStatus||undefined,archived,search}),
  [state,user,client,module,year,reviewStatus,signingStatus,archived,search]);
 const groups=useMemo(()=>groupAnalytics(rows,groupBy),[rows,groupBy]);
 const clients=[...new Set(accessible.map(e=>e.clientName))].sort();
 const years=[...new Set(accessible.map(engagementYear))].sort();
 const [auditSearch,setAuditSearch]=useState('');
 const auditRows=useMemo(()=>mergedAudit(state,user,auditSearch),[state,user,auditSearch]);
 const [templateModule,setTemplateModule]=useState<ModuleKind>('fixed');
 const template=reportTemplateFor(state,templateModule);
 const [templateDraft,setTemplateDraft]=useState<{module:ModuleKind;scope:string;methodology:string;limitations:string;remarks:string}|null>(null);
 const draft=templateDraft&&templateDraft.module===templateModule?templateDraft
  :{module:templateModule,scope:template.scope,methodology:template.methodology,limitations:template.limitations,remarks:template.remarks};
 const [assignEng,setAssignEng]=useState('');const [assignMember,setAssignMember]=useState('');
 const [assignRole,setAssignRole]=useState<Role>('verifier');
 const broad=canManageFirm(user);
 const progress=acceptanceProgress(state);
 const overdueReminders=reminders.filter(r=>r.severity==='overdue').length;
 const exportAnalytics=async(kind:'csv'|'excel'|'pdf')=>{
  try{const label=groupBy==='none'?'All engagements':groupBy;
   const file=kind==='csv'?makeAnalyticsCsv(rows)
    :kind==='excel'?await makeAnalyticsExcel(rows,groups,label)
    :await makeAnalyticsPdf(rows,groups,label);
   downloadFile(file);audit('firm_analytics_export',`${kind.toUpperCase()} analytics exported (${rows.length} accessible engagement(s), grouped by ${label})`);
   setMsg(`Firm analytics ${kind.toUpperCase()} downloaded (${rows.length} accessible engagement(s)).`);
  }catch(e){setMsg('Analytics export failed: '+(e as Error).message);}};
 const lifecycle=(eng:Engagement,patch:Partial<Engagement>,action:string,detail:string)=>{
  if(!canArchiveOrDelete(user)){setMsg('Only admin/partner can archive, lock, set retention or delete engagements.');return;}
  update(s=>({...s,engagements:s.engagements.map(e=>e.id===eng.id?{...e,...patch}:e)}),'firm:lifecycle');
  audit(action,detail,eng.id);setMsg(detail);};
 return <section>
  <div className="card"><h3>Firm Dashboard — Cross-Engagement</h3>
   <p className="small">Acting as <b>{user?.name||'—'}</b> ({user?.role||'no role'}).
   {broad?' Admin/partner: all engagements visible.':' You see only engagements assigned to you; analytics, reminders and audit below cover accessible engagements only.'}</p>
   <div className="grid">
    {[['Accessible engagements',accessible.length],
      ['Signed (final)',accessible.filter(e=>e.signing.status==='signed').length],
      ['Draft / unsigned',accessible.filter(e=>e.signing.status!=='signed'&&!e.archived).length],
      ['Archived',accessible.filter(e=>e.archived).length],
      ['Overdue reminders',overdueReminders],
      ['Reminders total',reminders.length],
      ['Acceptance checklist',`${progress.done}/${progress.total}`],
     ].map(([k,v])=><div className="card stat" key={k}><span>{k}</span><b>{v}</b></div>)}
   </div></div>

  <div className="card"><h3>Reminders Centre</h3>
   <div className="row"><label>Show<select value={reminderKind} onChange={e=>setReminderKind(e.target.value)}>
    <option value="all">All reminders</option>
    <option value="report_due">Due reports</option><option value="action_due">Management actions</option>
    <option value="third_party_followup">Third-party follow-ups</option>
    <option value="review_pending">Review pending</option><option value="backup_stale">Backup status</option>
    <option value="retention_due">Retention / deletion review</option>
    <option value="reconfirmation">Reconfirmation</option><option value="signing_changed">Changed after signing</option>
   </select></label></div>
   {reminders.filter(r=>reminderKind==='all'||r.kind===reminderKind).length===0&&<p className="ok">No reminders in this category.</p>}
   {reminders.filter(r=>reminderKind==='all'||r.kind===reminderKind).map(r=>
    <div className="row reminder" key={r.id}>
     <span className={'badge sev-'+r.severity}>{r.severity.replace('_',' ')}</span>
     <span><b>{r.title}</b> — {r.clientName} ({r.module==='fixed'?'Fixed Assets':'Inventory'})<br/>
     <span className="small">{r.detail}{r.dueDate?' · '+fmtDate(r.dueDate):''}</span></span>
     <button onClick={()=>onOpenEngagement(r.engagementId)}>Open</button>
    </div>)}
  </div>

  <div className="card"><h3>Advanced Analytics — Clients / Years / Modules</h3>
   <div className="row">
    <label>Client<select value={client} onChange={e=>setClient(e.target.value)}><option value="">All accessible clients</option>{clients.map(c=><option key={c}>{c}</option>)}</select></label>
    <label>Module<select value={module} onChange={e=>setModule(e.target.value as 'all'|ModuleKind)}>
     <option value="all">Both modules</option><option value="fixed">Fixed Assets</option><option value="inventory">Inventory</option></select></label>
    <label>Year<select value={year} onChange={e=>setYear(e.target.value)}><option value="">All years</option>{years.map(y=><option key={y}>{y}</option>)}</select></label>
    <label>Review status<select value={reviewStatus} onChange={e=>setReviewStatus(e.target.value)}>
     <option value="">All</option>{['Draft','In progress','Submitted for review','Reviewed','Partner approved','Locked-final'].map(s=><option key={s}>{s}</option>)}</select></label>
    <label>Signing<select value={signingStatus} onChange={e=>setSigningStatus(e.target.value)}>
     <option value="">All</option>{['none','awaiting','signed','changed_after_signing','revoked'].map(s=><option key={s}>{s}</option>)}</select></label>
    <label>Archive<select value={archived} onChange={e=>setArchived(e.target.value as 'all'|'active'|'archived')}>
     <option value="all">Active + archived</option><option value="active">Active only</option><option value="archived">Archived only</option></select></label>
    <label>Search<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Client / site / year"/></label>
    <label>Group by<select value={groupBy} onChange={e=>setGroupBy(e.target.value as AnalyticsGroupBy)}>
     <option value="client">Client</option><option value="year">Year</option><option value="module">Module</option>
     <option value="reviewStatus">Review status</option><option value="signingStatus">Signing status</option>
     <option value="none">No grouping (all)</option></select></label>
   </div>
   <div className="row">
    <button className="primary" onClick={()=>exportAnalytics('csv')}>Export CSV</button>
    <button onClick={()=>exportAnalytics('excel')}>Export Excel</button>
    <button onClick={()=>exportAnalytics('pdf')}>Export PDF</button>
    <span className="small">{rows.length} accessible engagement(s) after filters. Exports contain accessible engagements only.</span>
   </div>
   <h4>Grouped summary</h4>
   <div className="table-scroll"><table><thead><tr><th>Group</th><th>Engagements</th><th>Lines</th><th>Verified</th><th>Progress %</th><th>Book</th><th>Physical</th><th>Variance</th><th>Exceptions</th><th>Book value</th><th>Actions open</th><th>Actions overdue</th><th>Third-party pending</th><th>Signed</th></tr></thead>
   <tbody>{groups.map(g=><tr key={g.key}><td>{g.key}</td><td>{g.engagements}</td><td>{g.lines}</td><td>{g.verified}</td><td>{g.progressPercent}%</td><td>{g.book}</td><td>{g.physical}</td><td>{g.variance}</td><td>{g.exceptions}</td><td>{inr(g.bookValue)}</td><td>{g.actionsOpen}</td><td>{g.actionsOverdue}</td><td>{g.thirdPartyPending}</td><td>{g.signed}</td></tr>)}</tbody></table></div>
   <h4>Engagement detail</h4>
   <div className="table-scroll"><table><thead><tr><th>Client</th><th>Module</th><th>Year</th><th>Review</th><th>Signing</th><th>Lines</th><th>Progress %</th><th>Exceptions</th><th>Exc. %</th><th>Book value</th><th>Sampling %</th><th>Photo %</th><th>Actions overdue</th><th>Third-party pending</th><th>Report due</th><th>Backup</th><th></th></tr></thead>
   <tbody>{rows.map(r=><tr key={r.engagementId}><td>{r.clientName}{r.archived?' (archived)':''}</td>
    <td>{r.module==='fixed'?'Fixed Assets':'Inventory'}</td><td>{r.year}</td><td>{r.reviewStatus}</td>
    <td>{r.signingStatus}</td><td>{r.lines}</td><td>{r.progressPercent}%</td><td>{r.exceptions}</td>
    <td>{r.exceptionRatePercent}%</td><td>{inr(r.bookValue)}</td><td>{r.samplingValuePercent}%</td>
    <td>{r.photoPercent}%</td><td>{r.actionsOverdue}</td><td>{r.thirdPartyPending}</td>
    <td>{r.reportDueDate?fmtDate(r.reportDueDate):'—'}</td><td>{r.backupStatus}</td>
    <td><button onClick={()=>onOpenEngagement(r.engagementId)}>Open</button></td></tr>)}</tbody></table></div>
  </div>

  <div className="card"><h3>Archive / Lock / Retention / Backup Status</h3>
   {!broad&&<p className="small">Archive, lock, retention and delete controls are admin/partner only. Status below is read-only for your role.</p>}
   {accessible.map(eng=>{const bk=backupStatus(eng);const ret=retentionStatus(eng);
    return <div className="card" key={eng.id}>
     <b>{eng.clientName}</b> <span className="badge">{eng.module==='fixed'?'Fixed Assets':'Inventory'}</span>
     <span className="badge">{engagementYear(eng)}</span>
     {eng.archived&&<span className="badge">archived</span>}
     {eng.reviewStatus==='Locked-final'&&<span className="badge">locked-final</span>}
     <p className="small">Review: {eng.reviewStatus} · Signing: {eng.signing.status} · Your role: {effectiveRole(state,user,eng)||'—'}
     <br/>Backup: <b>{bk.status}</b>{eng.lastBackupAt?` · last ${(eng.lastBackupAt||'').slice(0,10)} by ${eng.lastBackupBy||'—'} (${eng.lastBackupFileName||''})`:' · never backed up'}
     <br/>Retention: <b>{ret.replace(/_/g,' ')}</b>{eng.retentionUntil?` · until ${fmtDate(eng.retentionUntil)}`:''}{eng.retentionNote?' · '+eng.retentionNote:''}
     {eng.archived&&<><br/>Archived {(eng.archivedAt||'').slice(0,10)} by {eng.archivedBy||'—'}{eng.archiveReason?' · '+eng.archiveReason:''}</>}</p>
     <div className="row">
      <button onClick={()=>onOpenEngagement(eng.id)}>Open</button>
      {broad&&!eng.archived&&<button onClick={()=>{const why=prompt('Reason for archiving (engagement becomes read-only)');if(why!=null)
       lifecycle(eng,{archived:true,archivedAt:new Date().toISOString(),archivedBy:user?.name||'',archiveReason:why},
        'engagement_archived',`Archived ${eng.clientName}: ${why}`);}}>Archive</button>}
      {broad&&eng.archived&&<button onClick={()=>lifecycle(eng,{archived:false,archivedAt:'',archivedBy:'',archiveReason:''},
        'engagement_unarchived',`Unarchived ${eng.clientName}`)}>Unarchive</button>}
      {broad&&eng.reviewStatus!=='Locked-final'&&<button onClick={()=>lifecycle(eng,{reviewStatus:'Locked-final'},
        'engagement_locked',`Locked-final ${eng.clientName}`)}>Lock (Locked-final)</button>}
      {broad&&eng.reviewStatus==='Locked-final'&&<button onClick={()=>{const why=prompt('Reason for unlocking (mandatory)');if(why)
       lifecycle(eng,{reviewStatus:'In progress'},'engagement_unlocked',`Unlocked ${eng.clientName}: ${why}`);}}>Unlock with reason</button>}
      {broad&&<label>Retention until<input type="date" defaultValue={eng.retentionUntil||''}
       onBlur={e=>lifecycle(eng,{retentionUntil:e.target.value},'retention_set',
        `Retention for ${eng.clientName} set to ${e.target.value||'(cleared)'}`)}/></label>}
      {broad&&<button disabled={!canDeleteEngagement(user,eng)}
       title={canDeleteEngagement(user,eng)?'Delete permanently':'Delete requires archived engagement + retention date passed (admin/partner only)'}
       onClick={()=>{const typed=prompt(`Permanent delete. Type the client name exactly to confirm:\n${eng.clientName}`);
        if(typed!==eng.clientName){setMsg('Delete cancelled — client name did not match.');return;}
        const why=prompt('Reason for deletion (recorded in audit)');if(!why){setMsg('Delete cancelled — reason is mandatory.');return;}
        update(s=>({...s,engagements:s.engagements.filter(e=>e.id!==eng.id),
         records:s.records.filter(r=>r.engagementId!==eng.id),
         confirmations:s.confirmations.filter(c=>c.engagementId!==eng.id),
         managementActions:s.managementActions.filter(a=>a.engagementId!==eng.id),
         thirdPartyConfirmations:s.thirdPartyConfirmations.filter(t=>t.engagementId!==eng.id),
         engagementMembers:s.engagementMembers.filter(m=>m.engagementId!==eng.id)}),'firm:delete');
        audit('engagement_deleted',`Deleted archived engagement ${eng.clientName} (${eng.module}, ${engagementYear(eng)}) after retention: ${why}`,eng.id);
        setMsg(`Deleted ${eng.clientName}. Audit tombstone retained.`);}}>Delete (retention)</button>}
     </div>
     {broad&&!canDeleteEngagement(user,eng)&&<p className="small">Delete is disabled until the engagement is archived and its retention date has passed.</p>}
    </div>;})}
  </div>

  <div className="card"><h3>Team Roles & Engagement Assignment</h3>
   <p className="small">Admin/partner have broad access to all engagements. Reviewer/verifier/viewer access only assigned engagements (assignment can restrict, never elevate, their global role). Viewer is read-only.</p>
   {state.team.map(m=><div className="row" key={m.id}><b>{m.name}</b><span className="small">{m.email}</span>
    {broad?<label>Global role<select value={m.role} onChange={e=>{
      const role=e.target.value as Role;
      if(m.id===user?.id&&role!=='admin'&&user?.role==='admin'&&!confirm('Change your own role away from admin?'))return;
      update(s=>({...s,team:s.team.map(x=>x.id===m.id?{...x,role}:x)}),'firm:role');
      audit('team_role_changed',`${m.name} role set to ${role}`);}}>
     {ROLES.map(r=><option key={r}>{r}</option>)}</select></label>
    :<span className="badge">{m.role}</span>}
    <label><input type="checkbox" checked={m.active!==false} disabled={!broad}
     onChange={e=>{update(s=>({...s,team:s.team.map(x=>x.id===m.id?{...x,active:e.target.checked}:x)}),'firm:role');
      audit('team_active_changed',`${m.name} ${e.target.checked?'activated':'deactivated'}`);}}/> Active</label>
   </div>)}
   {broad&&<button onClick={()=>{const name=prompt('Team member name');if(!name)return;
     const email=prompt('Firm email')||'';const role=(prompt('Role: admin/partner/reviewer/verifier/viewer','verifier')||'verifier') as Role;
     if(!ROLES.includes(role)){setMsg('Invalid role.');return;}
     update(s=>({...s,team:[...s.team,{id:uid(),name,email,role,active:true}]}),'firm:team');
     audit('team_member_added',`${name} (${role})`);}}>+ Team member</button>}
   <h4>Assignments</h4>
   {accessible.map(eng=><p className="small" key={eng.id}><b>{eng.clientName}</b> ({eng.module==='fixed'?'Fixed Assets':'Inventory'}, {engagementYear(eng)}):{' '}
    {assignedMembers(state,eng.id).length===0?'no assigned reviewer/verifier/viewer (admin/partner only)':
     assignedMembers(state,eng.id).map(a=>{const m=state.team.find(x=>x.id===a.memberId);
      return <span key={a.id}>{m?.name||a.memberId} ({a.role}){' '}
       {canManageMembers(user)&&<button onClick={()=>{update(s=>({...s,engagementMembers:s.engagementMembers.filter(x=>x.id!==a.id)}),'firm:assign');
        audit('engagement_unassigned',`${m?.name||a.memberId} removed from ${eng.clientName}`,eng.id);}}>remove</button>}{' · '}</span>;})}
   </p>)}
   {canManageMembers(user)&&<div className="row">
    <label>Engagement<select value={assignEng} onChange={e=>setAssignEng(e.target.value)}>
     <option value="">Select engagement</option>
     {state.engagements.map(e=><option key={e.id} value={e.id}>{e.clientName} — {e.module} — {engagementYear(e)}</option>)}</select></label>
    <label>Member<select value={assignMember} onChange={e=>setAssignMember(e.target.value)}>
     <option value="">Select member</option>
     {state.team.filter(m=>m.active!==false).map(m=><option key={m.id} value={m.id}>{m.name} ({m.role})</option>)}</select></label>
    <label>Assigned role<select value={assignRole} onChange={e=>setAssignRole(e.target.value as Role)}>
     {ROLES.map(r=><option key={r}>{r}</option>)}</select></label>
    <button className="primary" onClick={()=>{if(!assignEng||!assignMember){setMsg('Select engagement and member to assign.');return;}
     const member=state.team.find(m=>m.id===assignMember);const eng=state.engagements.find(e=>e.id===assignEng);
     update(s=>({...s,engagementMembers:[...s.engagementMembers.filter(x=>!(x.engagementId===assignEng&&x.memberId===assignMember)),
      {id:uid(),engagementId:assignEng,memberId:assignMember,role:assignRole,assignedBy:user?.name||'',assignedAt:new Date().toISOString()}]}),'firm:assign');
     audit('engagement_assigned',`${member?.name} assigned as ${assignRole} to ${eng?.clientName}`,assignEng);
     setMsg(`Assigned ${member?.name} as ${assignRole}.`);}}>Assign</button>
   </div>}
  </div>

  <div className="card"><h3>Report Template Wording</h3>
   <p className="small">Scope / methodology / limitations / remarks per module, used in on-screen, PDF, Word and Excel reports.
   {canEditReportTemplates(user)?' Editing wording after partner signing invalidates the signature for signed engagements of that module.':' Partner/admin only — read-only for your role.'}</p>
   <div className="row"><label>Module<select value={templateModule} onChange={e=>{setTemplateModule(e.target.value as ModuleKind);setTemplateDraft(null);}}>
    <option value="fixed">Fixed Assets</option><option value="inventory">Inventory</option></select></label>
   <span className="small">{template.updatedBy?`Last updated by ${template.updatedBy} ${(template.updatedAt||'').slice(0,10)}`:''}</span></div>
   {(['scope','methodology','limitations','remarks'] as const).map(k=>
    <label key={k} className="block-label">{k[0].toUpperCase()+k.slice(1)}
     <textarea rows={3} value={draft[k]} disabled={!canEditReportTemplates(user)}
      onChange={e=>setTemplateDraft({...draft,[k]:e.target.value})}/></label>)}
   {canEditReportTemplates(user)&&<button className="primary" onClick={()=>{
     if(!draft.scope.trim()||!draft.methodology.trim()||!draft.limitations.trim()){
      setMsg('Scope, methodology and limitations cannot be blank.');return;}
     update(s=>invalidateAllIfChanged({...s,reportTemplates:s.reportTemplates.map(t=>t.module===templateModule
      ?{...t,scope:draft.scope,methodology:draft.methodology,limitations:draft.limitations,remarks:draft.remarks,
        updatedBy:user?.name||'',updatedAt:new Date().toISOString()}:t)}),'firm:template');
     audit('report_template_updated',`${templateModule} report template wording updated (signed ${templateModule} reports require re-signing if wording changed)`);
     setTemplateDraft(null);
     setMsg('Template wording saved. Any signed report of this module whose wording changed is now “changed after signing” and must be re-signed.');}}>
    Save template wording</button>}
  </div>

  <div className="card"><h3>Merged Audit View</h3>
   <p className="small">Firm events + accessible engagements only. In Supabase the audit log is append-only (no update/delete policies).</p>
   <div className="row"><input placeholder="Search actor / action / detail / client" value={auditSearch} onChange={e=>setAuditSearch(e.target.value)}/></div>
   {auditRows.slice(0,100).map(a=><p className="small" key={a.id}>{new Date(a.at).toLocaleString()} · {a.clientName} · {a.actor} · {a.action} · {a.detail}</p>)}
   {auditRows.length>100&&<p className="small">Showing latest 100 of {auditRows.length}.</p>}
  </div>

  <div className="card"><h3>Acceptance Checklist</h3>
   <p className="small">{progress.done} of {progress.total} complete. Full checklist with live Supabase steps: ACCEPTANCE_CHECKLIST.md in the source package.</p>
   {[...new Set(ACCEPTANCE_CHECKLIST.map(i=>i.section))].map(section=><div key={section}>
    <h4>{section}</h4>
    {ACCEPTANCE_CHECKLIST.filter(i=>i.section===section).map(item=>{
     const st=(state.acceptanceChecklist||[]).find(x=>x.id===item.id);
     const canTick=broad||user?.role==='reviewer';
     return <div className="row" key={item.id}>
      <label><input type="checkbox" checked={!!st?.done} disabled={!canTick}
       onChange={e=>{update(s=>({...s,acceptanceChecklist:[...(s.acceptanceChecklist||[]).filter(x=>x.id!==item.id),
        {id:item.id,done:e.target.checked,doneBy:e.target.checked?(user?.name||''):undefined,
         doneAt:e.target.checked?new Date().toISOString():undefined}]}),'firm:acceptance');
        audit('acceptance_checklist',`${item.id} ${e.target.checked?'completed':'reopened'}`);}}/>
      {item.label}</label>
      {st?.done&&<span className="small">✓ {st.doneBy} {(st.doneAt||'').slice(0,10)}</span>}
     </div>;})}
   </div>)}
  </div>
  <p className="small">{BRAND.createdBy} · Powered by {BRAND.app}</p>
 </section>;}
