import {jsPDF} from 'jspdf';import ExcelJS from 'exceljs';import JSZip from 'jszip';
import type {AppState,Engagement,Partner,Rec} from '../types';import {BRAND,groupBy,groupVariance,inr,isException,num,pendingIdentityText,periodText,statusProgress,totals,valuationBasisText,varianceLine,varianceTotals,type VarianceTotals} from './core';
import {actionCounts,derivedActionStatus,fmtDate,reportTemplateFor,samplingCoverage,samplingMethodologyText,tpCounts,tpFollowUpOverdue,tpIsPending} from './features';
import {buildReportCharts,bytesToBase64,chartDataRows,chartPngDataUrl,isFinalReport,renderChartPng,type ChartSpec} from './charts';
import {REPORT_ANNEXURE_CAP} from './importer';
import {ANALYTICS_COLUMNS,analyticsCsv,type AnalyticsGroup,type EngagementAnalytics} from './firm';

// ---- Shared report sections (points 5, 6, 7, 8) ----
const capPhrase=(e:Engagement)=>{const t=periodText(e);return t?t[0].toUpperCase()+t.slice(1):'';};
/** Basic client/engagement particulars shown prominently on page 1 of every
 *  report format: who, what, where, period covered and key dates. */
export function clientDetailRows(eng:Engagement,records:Rec[]=[]):[string,string,string,string][]{
 const locs=[...new Set(records.map(r=>eng.module==='fixed'?r.location:r.warehouse).filter(Boolean))];
 const site=eng.site+(locs.length?` — ${locs.join(', ')}`:'');
 const visits=(eng.control?.visitDates||[]).map(d=>fmtDate(d)).filter(Boolean).join(', ');
 return [
  ['Client',eng.clientName,'Engagement',eng.module==='fixed'?'Fixed Asset Physical Verification':'Inventory Physical Verification'],
  ['Site / Locations',site||'—','Period covered',capPhrase(eng)||'—'],
  ['Register as at',eng.asAt?fmtDate(eng.asAt):'—','Verification dates',visits||'—'],
  ['Report date',eng.signing?.date?fmtDate(eng.signing.date):'—','Prepared by',`${BRAND.firm}, ${BRAND.firmSub}`],
 ];}
const BILLING_LABELS:Record<string,string>={not_billed:'Not billed',billed:'Billed',part_paid:'Part paid',paid:'Paid',waived:'Waived',not_applicable:'Not applicable'};
const TP_STATUS_LABELS:Record<string,string>={not_requested:'Not requested',requested:'Requested — pending',partially_received:'Partially received',received:'Received',not_received:'Not received',waived:'Waived'};
const TP_HOLDER_LABELS:Record<string,string>={job_worker:'Job worker',warehouse_keeper:'Warehouse keeper',transporter:'Transporter',customer:'Customer',supplier:'Supplier',bank:'Bank',other:'Other'};
export function controlLines(eng:Engagement,includeBilling:boolean):[string,string][]{
 const c=eng.control;if(!c)return[];
 const rows:[string,string][]=[
  ['Client contact',[c.clientContactName,c.clientContactDesignation,c.clientContactEmail,c.clientContactMobile].filter(Boolean).join(' · ')],
  ['Site contact',[c.siteContactName,c.siteContactDesignation,c.siteContactEmail,c.siteContactMobile].filter(Boolean).join(' · ')],
  ['Visit dates',(c.visitDates||[]).map(d=>fmtDate(d)).join(', ')],
  ['Team attendance',(c.attendance||[]).map(a=>`${fmtDate(a.date)} ${a.memberName} (${a.role})${a.location?' @ '+a.location:''}${a.checkIn?' '+a.checkIn+'–'+(a.checkOut||''):''}`).join('; ')],
  ['Report due date',c.reportDueDate?fmtDate(c.reportDueDate):''],
  ['Site access notes',c.siteAccessNotes||'']];
 if(includeBilling){rows.push(['Billing / fees status',BILLING_LABELS[c.billingStatus]||c.billingStatus]);
  rows.push(['Fees amount',c.feesAmount!=null?inr(c.feesAmount):'']);
  rows.push(['Fees remarks',c.feesRemarks||'']);}
 return rows.filter(([,v])=>v);}
const engActions=(state:AppState,eng:Engagement)=>(state.managementActions||[]).filter(a=>a.engagementId===eng.id);
const engThirdParty=(state:AppState,eng:Engagement)=>(state.thirdPartyConfirmations||[]).filter(t=>t.engagementId===eng.id);
/** Editable template wording (scope/methodology/limitations/remarks). */
export function templateWordingLines(state:AppState,eng:Engagement):[string,string][]{
 const t=reportTemplateFor(state,eng.module);
 return[['Scope',t.scope],['Methodology',t.methodology],['Limitations',t.limitations],['Remarks',t.remarks]];}
export const graphicalHeading=(eng:Engagement)=>isFinalReport(eng)
 ?'Key Graphs'
 :'Key Graphs (Draft — Unsigned)';

/** Recorded client confirmation as shown after verification: declaration,
 *  frozen snapshot totals and representative details (signature image is
 *  embedded separately by each format). */
export const confirmationDeclaration=(eng:Engagement,c:{scope:string;location:string}) =>
 `Declaration: We confirm the verification ${c.scope==='Final'?'for the engagement':'for '+c.location} of ${eng.clientName} (${periodText(eng)}) was carried out in our presence / to our knowledge and the snapshot below is as recorded. Exceptions/remarks are as stated.`;
export function confirmationLines(eng:Engagement,c:any):string[]{
 const sn=c.snapshot||{};
 const snap=Object.keys(sn).length?Object.entries(sn).map(([k,v])=>`${k}: ${v}`).join(' · '):'—';
 return [
  `${c.scope} confirmation · ${c.location} · Date: ${c.date} · Status: ${c.status}${c.changedAfter?' · CHANGED AFTER CONFIRMATION — RECONFIRMATION REQUIRED':''}`,
  confirmationDeclaration(eng,c),
  `Snapshot at confirmation — ${snap}`,
  `Representative: ${c.repName}${c.designation?', '+c.designation:''}${c.department?' · '+c.department:''}${c.employeeId?' · Employee ID: '+c.employeeId:''}`,
  ...(c.remarks?[`Remarks: ${c.remarks}`]:[]),
  `Recorded in app: ${c.createdAt?String(c.createdAt).replace('T',' ').slice(0,16)+' UTC':c.date}`,
 ];
}

export interface ReportOptions{includeDetailedAnnexures?:boolean}
export const reportOptionsFor=(eng:Engagement,o:ReportOptions={}):Required<ReportOptions>=>
 ({includeDetailedAnnexures:o.includeDetailedAnnexures??!!eng.includeDetailedAnnexures});
const SERIOUS_STATUSES=new Set(['not_found','damaged','expired','obsolete','location_mismatch','mismatch']);
/** Management-highlight exceptions only: serious status, or a quantity
 *  variance whose value is material (>= ₹1 lakh or >= 2% of book value). */
export function seriousExceptions(records:Rec[],module:'fixed'|'inventory'='fixed'):Rec[]{
 const totalValue=records.reduce((sum,r)=>sum+(r.bookValue||0),0);
 const threshold=Math.max(100000,totalValue*0.02);
 const valueOf=(r:Rec)=>{const v=varianceLine(r,module);
  return v.netAmount!=null&&v.netAmount!==0?Math.abs(v.netAmount):(r.bookValue||0);}
 return records.filter(r=>isException(r)&&(SERIOUS_STATUSES.has(r.status)||
   (r.physicalQty!=null&&r.physicalQty!==r.bookQty&&valueOf(r)>=threshold)))
  .sort((a,b)=>valueOf(b)-valueOf(a));}
export const CONCISE_REPORT_SECTIONS=['Client Details','Executive Summary',
 'Variance Summary — Quantity & Amount','Key Findings','Verification Progress',
 'Analysis by Category','Analysis by Location/Warehouse','Sampling','Exceptions',
 'Management Actions','Third-Party Confirmations','Conclusion',
 'Client Confirmation','Partner Sign-off'];
/* ---- v8 shared section data (PDF / Word / Excel / on-screen) ---- */
export const pctOfBook=(amt:number,t:VarianceTotals)=>
 t.bookValue?amt/t.bookValue*100:0;
export const fmtPct=(n:number)=>n.toFixed(1)+'%';
/** Variance Summary rows: shortage / excess / net / gross, qty + amount. */
export function varianceSummaryRows(t:VarianceTotals):[string,number,number,number][]{
 return[['Total shortage (book > physical)',t.shortageQty,t.shortageAmount,pctOfBook(t.shortageAmount,t)],
  ['Total excess (physical > book)',t.excessQty,t.excessAmount,pctOfBook(t.excessAmount,t)],
  ['Net variance (excess − shortage)',t.netQty,t.netAmount,pctOfBook(t.netAmount,t)],
  ['Gross variance (shortage + excess)',t.grossQty,t.grossAmount,pctOfBook(t.grossAmount,t)]];}
export function keyFindingsRows(state:AppState,eng:Engagement,records:Rec[]):[string,string,string][]{
 const t=varianceTotals(records,eng.module);const pct=t.lines?Math.round(t.verified/t.lines*100):0;
 const serious=seriousExceptions(records,eng.module);
 const open=engActions(state,eng).filter(a=>derivedActionStatus(a)!=='closed');
 const tps=engThirdParty(state,eng);const tc=tpCounts(tps);
 const netWord=t.netQty<0?'net shortage':t.netQty>0?'net excess':'no net variance';
 return[
  ['1','Verification coverage',`${t.verified} of ${t.lines} lines verified (${pct}%); ${t.pendingQty?`pending qty ${num(t.pendingQty)} on ${t.pendingLines} line(s) — pending is not shortage`:'no pending verification'}.`],
  ['2','Variance in amount',`Shortage ${inr(t.shortageAmount)} (${num(t.shortageQty)} nos.) partly offset by excess ${inr(t.excessAmount)} (${num(t.excessQty)} nos.); ${netWord} ${num(Math.abs(t.netQty))} nos. amounting to ${inr(Math.abs(t.netAmount))}. Gross variance ${inr(t.grossAmount)} (${fmtPct(pctOfBook(t.grossAmount,t))} of book value).${t.unvaluedExcessQty?` Excess qty ${num(t.unvaluedExcessQty)} not in books — value to be ascertained, excluded from amounts.`:''}`],
  ['3','Exceptions',`${t.exceptions} exception line(s); ${serious.length} serious item(s) need management attention.`],
  ['4','Follow-up',`${open.length} management action(s) open${tps.length?`; third-party confirmations ${tc.pending} pending, ${tc.received} received`:''}.`]];}
/** v8 Conclusion: coverage, variance, significance, controls + bullets.
 *  Derived only from recorded data — no invented management explanations. */
export function conclusionRows(state:AppState,eng:Engagement,records:Rec[]):[string,string][]{
 const t=varianceTotals(records,eng.module);const pct=t.lines?(t.verified/t.lines*100):0;
 const cov=samplingCoverage(records);const sample=eng.sampling?.mode==='sample';
 const serious=seriousExceptions(records,eng.module)
  .filter(r=>{const v=varianceLine(r,eng.module);return v.netAmount!=null&&v.netAmount!==0;});
 const top=serious[0];const topAmt=top?Math.abs(varianceLine(top,eng.module).netAmount||0):0;
 const concentrated=top&&t.grossAmount>0&&topAmt>=t.grossAmount*0.5;
 const condition=records.filter(r=>['damaged','expired','obsolete','location_mismatch'].includes(r.status));
 const open=engActions(state,eng).filter(a=>derivedActionStatus(a)!=='closed');
 const tps=engThirdParty(state,eng);const tc=tpCounts(tps);
 const subject=eng.module==='fixed'?'fixed assets':'inventory';
 return[
  ['Coverage',`${t.verified} of ${t.lines} lines verified (${fmtPct(pct)} of lines${sample?`; ${fmtPct(cov.valuePercent)} of book value in sample`:''}). ${t.pendingQty?`Pending qty ${num(t.pendingQty)} on ${t.pendingLines} line(s) remains to be verified and is not treated as shortage.`:'No pending verification.'}`],
  ['Variance',`${t.netQty<0?'Net shortage':t.netQty>0?'Net excess':'No net variance'} of ${num(Math.abs(t.netQty))} nos. amounting to ${inr(Math.abs(t.netAmount))} (shortage ${inr(t.shortageAmount)} less excess ${inr(t.excessAmount)}); gross variance ${inr(t.grossAmount)}, i.e. ${fmtPct(pctOfBook(t.grossAmount,t))} of book value.${t.unvaluedExcessQty?` Excess qty ${num(t.unvaluedExcessQty)} not in books is excluded from amounts — value to be ascertained.`:''}`],
  ['Significance',concentrated&&top
    ?`Concentrated in one item — ${top.name} (${top.code}), ${inr(topAmt)} ${top.status==='not_found'?'not found':'variance'} at ${eng.module==='fixed'?top.location:top.warehouse}. Balance variance is ${t.grossAmount-topAmt>0?'small and dispersed':'nil'}.`
    :t.grossAmount===0?'No quantity variance was found on the lines verified.'
    :'Variance is dispersed across items; no single item accounts for half or more of the gross variance amount.'],
  ['Controls',condition.length
    ?`${condition.length} condition / location-record exception(s) (${[...new Set(condition.map(r=>r.status.replace(/_/g,' ')))].join(', ')}) indicate location-record and custody controls need tightening.`
    :'No damaged / location-mismatch exceptions were recorded; location and custody records agreed on the lines verified.'],
  ['Overall',`Subject to management explanations and accounting adjustments for the shortage / excess above${t.pendingQty?' and completion of the pending verification':''}, the ${subject} physically verified were generally found to exist at the locations recorded, except as stated in this report.`],
  ['Next steps',[
    ...(t.shortageQty?[`Management should trace or formally approve write-off / transfer for the shortage items (${inr(t.shortageAmount)})${t.excessQty?`, capitalise or remove the excess items (${inr(t.excessAmount)}${t.unvaluedExcessQty?', after ascertaining their value':''}) after approval`:''}, and correct location records for mismatch items.`]:[]),
    ...(tc.pending?['The pending third-party confirmation(s) should be obtained and reported before the register is finalised for the period.']:[]),
    ...(open.length?[`Close the ${open.length} open management action(s) by due date, complete tagging where pending, and carry out location-wise custodian confirmation at each quarter-end.`]:['Carry out location-wise custodian confirmation at each quarter-end.']),
   ].join(' ')],
  ['Scope',`This conclusion is based on physical verification ${sample?'on a sample basis as stated above':'of the lines listed in this report'} and does not cover ownership, valuation or impairment beyond the ${eng.module==='fixed'?'WDV':'book-rate'} basis used for variance amounts.`]];}
export const conclusionText=(state:AppState,eng:Engagement,records:Rec[])=>
 conclusionRows(state,eng,records).map(([k,v])=>`${k}: ${v}`).join(' ');
/** Group analysis table rows (category or location/warehouse), v8 columns. */
export function groupAnalysisRows(records:Rec[],eng:Engagement,by:'category'|'location'){
 const groups=groupVariance(records,eng.module,
  by==='category'?r=>r.category:r=>(eng.module==='fixed'?r.location:r.warehouse))
  .sort((a,b)=>b.book-a.book);
 return groups;}
const fileBase=(e:Engagement,signed:boolean)=>(e.clientName.replace(/[^A-Za-z0-9]+/g,'-')+'-'+(e.module==='fixed'?'physical-verification':'inventory-verification')+'-report'+(signed?'':'-DRAFT-UNSIGNED'));
async function logoDataUrl(){try{const r=await fetch('/brand/smrp-logo.png');const b=await r.blob();return await new Promise<string>(res=>{const fr=new FileReader();fr.onload=()=>res(String(fr.result));fr.readAsDataURL(b);});}catch{return'';}}

/** Embed Roboto Slab (regular + bold) in generated PDFs so reports match
 *  the SMRP brand font instead of a standard PDF font. Falls back to
 *  helvetica only if the font files cannot be fetched. */
async function registerBrandFonts(doc:jsPDF):Promise<string>{
 try{
  const load=async(url:string,file:string,style:string)=>{
   const r=await fetch(url);if(!r.ok)throw new Error(url);
   const buf=new Uint8Array(await r.arrayBuffer());let bin='';
   for(let i=0;i<buf.length;i+=0x8000)bin+=String.fromCharCode(...buf.subarray(i,i+0x8000));
   doc.addFileToVFS(file,btoa(bin));doc.addFont(file,'RobotoSlab',style);};
  await load('/fonts/RobotoSlab-Regular.ttf','RobotoSlab-Regular.ttf','normal');
  await load('/fonts/RobotoSlab-Bold.ttf','RobotoSlab-Bold.ttf','bold');
  return 'RobotoSlab';
 }catch{return 'helvetica';}}
export async function makePdf(state:AppState,eng:Engagement,records:Rec[],partner?:Partner,options:ReportOptions={}):Promise<File>{
 const signed=eng.signing.status==='signed';const detailed=reportOptionsFor(eng,options).includeDetailedAnnexures;const t=totals(records);
 const doc=new jsPDF({unit:'pt',format:'a4',compress:true});const FONT=await registerBrandFonts(doc);const W=595,M=40,CW=W-2*M;let y=44;
 const limit=()=>doc.getNumberOfPages()===1?706:786;
 const ensure=(h:number)=>{if(y+h>limit()){doc.addPage();y=48;}};
 const logo=await logoDataUrl();if(logo)doc.addImage(logo,'PNG',M,y-24,140,71);
 doc.setFontSize(8.5);doc.setTextColor(91,91,91);doc.text(BRAND.app+' — '+BRAND.tagline,M,y+56);
 doc.setDrawColor(224,3,32);doc.setLineWidth(2.5);doc.line(M,y+64,W-M,y+64);y+=86;
 doc.setTextColor(67,66,66);doc.setFont(FONT,'bold');doc.setFontSize(16);
 doc.text(eng.module==='fixed'?'Fixed Asset Physical Verification Report':'Inventory Verification Report',M,y);y+=8;
 if(!signed){doc.setTextColor(224,3,32);doc.setFontSize(26);doc.text('DRAFT — UNSIGNED',150,420,{angle:32});doc.setTextColor(67,66,66);}
 const heading=(s:string)=>{ensure(34);y+=10;doc.setFillColor(224,3,32);doc.rect(M,y-10,3,14,'F');
  doc.setFont(FONT,'bold');doc.setFontSize(12.5);doc.setTextColor(67,66,66);doc.text(s,M+9,y+1);y+=12;};
 const para=(s:string,size=9.5)=>{doc.setFont(FONT,'normal');doc.setFontSize(size);doc.setTextColor(91,91,91);
  const parts=doc.splitTextToSize(s,CW);ensure(parts.length*12+6);doc.text(parts,M,y+8);y+=parts.length*12+6;doc.setTextColor(67,66,66);};
 type Cell=string|number;
 const table=(headers:Cell[],rows:Cell[][],widths:number[],aligns:('l'|'r'|'c')[]=[])=>{
  const ws=widths.map(w=>w*CW);
  const drawRow=(cells:Cell[],head:boolean,shade:boolean)=>{
   doc.setFont(FONT,head?'bold':'normal');doc.setFontSize(head?8.5:9);
   const wrapped=cells.map((c,i)=>doc.splitTextToSize(String(c),ws[i]-10));
   const h=Math.max(...wrapped.map(w=>w.length))*10.5+7;
   if(y+h>limit()){doc.addPage();y=48;if(!head){drawRow(headers,true,false);doc.setFont(FONT,'normal');doc.setFontSize(9);}}
   if(head){doc.setFillColor(67,66,66);doc.rect(M,y,ws.reduce((a,b)=>a+b,0),h,'F');doc.setTextColor(255,255,255);}
   else if(shade){doc.setFillColor(242,242,242);doc.rect(M,y,ws.reduce((a,b)=>a+b,0),h,'F');doc.setTextColor(67,66,66);}
   else doc.setTextColor(67,66,66);
   doc.setDrawColor(217,217,217);doc.setLineWidth(.6);
   let x=M;wrapped.forEach((lines,i)=>{doc.rect(x,y,ws[i],h);
    const a=aligns[i]||'l';lines.forEach((ln:string,j:number)=>{
     doc.text(ln,a==='r'?x+ws[i]-5:a==='c'?x+ws[i]/2:x+5,y+13+j*11,{align:a==='r'?'right':a==='c'?'center':'left'});});x+=ws[i];});
   y+=h;};
  drawRow(headers,true,false);rows.forEach((r,i)=>drawRow(r,false,i%2===1));y+=6;};
 const inrPdf=(n:number|null|undefined)=>n!=null&&n<0?'-Rs. '+inr(Math.abs(n)).replace('₹',''):inr(n).replace('₹','Rs. ');
 const locLabel=eng.module==='fixed'?'Location':'Warehouse';
 const locKey=(r:Rec)=>eng.module==='fixed'?r.location:r.warehouse;
 const statusLabel=(s:string)=>s.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
 // Client details / basic particulars — prominent table under the title,
 // before the executive summary. No status banners on page 1.
 heading('Client Details');
 table(['Item','Detail','Item','Detail'],clientDetailRows(eng,records),[0.16,0.34,0.18,0.32]);
 // v8: KPI tiles + Variance Summary (qty & amount) + basis + Key Findings (p.1)
 const vt=varianceTotals(records,eng.module);
 const charts=buildReportCharts(state,eng,records);
 const chartById=(id:string)=>charts.find(c=>c.id===id);
 const drawChart=(id:string)=>{const chart=chartById(id);if(!chart)return;
  const cw=300,chh=cw*450/960;ensure(chh+26);
  doc.setFont(FONT,'bold');doc.setFontSize(9.5);doc.setTextColor(67,66,66);
  doc.text(`Graph: ${chart.title}`,M,y+8);
  try{doc.addImage(chartPngDataUrl(chart),'PNG',M+(CW-cw)/2,y+12,cw,chh);}
  catch{doc.text('[Graph image could not be rendered]',M,y+24);}
  y+=chh+18;};
 heading('Executive Summary');
 const pct=vt.lines?Math.round(vt.verified/vt.lines*100):0;
 const kpis:[string,string][]=[['Lines',String(vt.lines)],['Verified',`${vt.verified} (${pct}%)`],
  ['Book qty / count',num(vt.book)],['Physical qty / count',num(vt.physical)],
  ['Net variance',num(vt.netQty)],['Pending qty',num(vt.pendingQty)],
  ['Exceptions',String(vt.exceptions)],
  [eng.module==='fixed'?'Book value (WDV)':'Book value',inrPdf(vt.bookValue)]];
 for(let i=0;i<kpis.length;i+=4){ensure(46);const tw=(CW-18)/4;
  kpis.slice(i,i+4).forEach(([k,v],j)=>{const x=M+j*(tw+6);
   doc.setFillColor(242,242,242);doc.setDrawColor(217,217,217);doc.roundedRect(x,y,tw,40,4,4,'FD');
   doc.setFillColor(224,3,32);doc.rect(x,y,tw,3,'F');
   doc.setFont(FONT,'normal');doc.setFontSize(7.5);doc.setTextColor(91,91,91);doc.text(k.toUpperCase(),x+7,y+15);
   doc.setFont(FONT,'bold');doc.setFontSize(v.length>12?10.5:13);doc.setTextColor(67,66,66);doc.text(v,x+7,y+32);});
  y+=48;}
 heading('Variance Summary — Quantity & Amount');
 table(['Variance','Qty','Amount','% of book value'],
  varianceSummaryRows(vt).map(([label,qty,amt,p])=>[label,num(qty),
   (amt<0?'-':'')+inrPdf(Math.abs(amt)),fmtPct(p)]),
  [0.46,0.16,0.22,0.16],['l','r','r','r']);
 para((eng.module==='fixed'
   ?'Basis of valuation: shortage / excess amount = variance qty × WDV per unit (register WDV ÷ book qty). Excess not in books: management-estimated value, or qty only with “value to be ascertained”. '
   :'Basis of valuation: shortage / excess amount = variance qty × book rate per unit. Excess not in books: management-estimated value, or qty only with “value to be ascertained”. ')
  +pendingIdentityText(vt)
  +(vt.unvaluedExcessQty?` Excess qty ${num(vt.unvaluedExcessQty)} excluded from amounts above.`:'')
  +' Graphs are placed within their respective sections, each followed by its table.',8.5);
 const serious=seriousExceptions(records,eng.module);
 const acts0=engActions(state,eng);
 const tps0=engThirdParty(state,eng);const tc0=tpCounts(tps0);
 heading('Key Findings');
 table(['#','Finding','Detail'],keyFindingsRows(state,eng,records)
  .map(([a,b,c])=>[a,b,c.replace(/₹/g,'Rs. ')]),[0.06,0.30,0.64]);
 // Verification Progress: graph, then table below it
 heading('Verification Progress');drawChart('status');
 {const rows=statusProgress(records);
  if(!rows.some(r=>r.status==='Pending'))
   rows.splice(Math.min(1,rows.length),0,{status:'Pending',lines:0,percent:0,remarks:'No pending verification'});
  table(['Status','Lines','% of lines','Remarks'],
   [...rows.map(r=>[r.status,r.lines,fmtPct(r.percent),r.remarks]),
    ['Total lines',vt.lines,'100%',`Verified ${vt.verified} of ${vt.lines} (${pct}%)`]],
   [0.30,0.14,0.16,0.40],['l','r','r','l']);}
 const groupTable=(by:'category'|'location',label:string)=>{
  const groups=groupAnalysisRows(records,eng,by);
  const shown=groups.slice(0,10);
  const amt=(n:number)=>(n<0?'-':'')+inrPdf(Math.abs(n));
  const dash=(n:number)=>n===0?'—':num(n);
  table([label,'Lines','Book','Physical','Shortage Qty','Excess Qty','Pending Qty','Shortage Rs.','Excess Rs.','Net Variance Rs.'],
   [...shown.map(g=>[g.key,g.lines,num(g.book),num(g.physical),dash(g.shortageQty),dash(g.excessQty),
     num(g.pendingQty),g.shortageAmount?amt(g.shortageAmount):'—',
     g.excessAmount?amt(g.excessAmount):'—',g.netAmount?amt(g.netAmount):'—']),
    ['Total'+(groups.length>shown.length?' (all)':''),vt.lines,num(vt.book),num(vt.physical),
     num(vt.shortageQty),num(vt.excessQty),num(vt.pendingQty),amt(vt.shortageAmount),
     amt(vt.excessAmount),amt(vt.netAmount)]],
   [0.20,0.07,0.08,0.09,0.09,0.08,0.09,0.11,0.10,0.09],
   ['l','r','r','r','r','r','r','r','r','r']);
  para(pendingIdentityText(vt),8.5);};
 heading('Analysis by Category — Qty & Amount');drawChart('category_book_physical');
 groupTable('category','Category');
 heading(`Analysis by ${locLabel} — Qty & Amount`);
 if(chartById('location_book_physical'))drawChart('location_book_physical');
 else para('Draft — unsigned: location/warehouse graph is included in the final partner-signed report; table below.',8.5);
 groupTable('location',locLabel);
 if(eng.sampling?.mode==='sample'){const cov0=samplingCoverage(records);
  heading('Sampling');
  table(['Basis','Selected lines','Line coverage','Value coverage'],
   [[`Materiality ${inrPdf(eng.sampling.materialityThreshold)}`,`${cov0.selectedLines} of ${cov0.totalLines}`,
     cov0.linePercent.toFixed(1)+'%',cov0.valuePercent.toFixed(1)+'%']],
   [0.34,0.22,0.22,0.22],['l','c','c','c']);
  para(samplingMethodologyText(eng,records),8.5);}
 heading('Exceptions');drawChart('exceptions');
 if(!serious.length)para('No serious exceptions requiring management attention.');
 else table(['Code','Asset / Item','Status','Book','Physical','Variance Rs.',locLabel],
  serious.slice(0,10).map(r=>{const v=varianceLine(r,eng.module);return[r.code,r.name,statusLabel(r.status),
   num(r.bookQty),v.physicalQty==null?'Pending':num(v.physicalQty),
   v.valueToBeAscertained?'Value to be ascertained':v.netAmount?((v.netAmount<0?'-':'')+inrPdf(Math.abs(v.netAmount))):'—',
   locKey(r)];}),
  [0.11,0.27,0.17,0.08,0.09,0.15,0.13],['l','l','l','r','r','r','l']);
 para(`Serious Exceptions shown above${serious.length>10?` (top 10 of ${serious.length})`:''}. Full exception list with shortage / excess amounts is in the Excel annexure (Exceptions sheet). Damaged / location-mismatch items have no qty variance; value at risk is stated in Excel.`,8.5);
 heading('Management Actions');
 if(!acts0.length)para('No management actions recorded.');
 else table(['Action','Owner','Due date','Status'],
  acts0.slice(0,8).map(a=>[a.action,a.owner||'—',a.dueDate?fmtDate(a.dueDate):'—',statusLabel(derivedActionStatus(a))]),
  [0.52,0.20,0.14,0.14]);
 if(tps0.length){ensure(90);heading('Third-Party Confirmations');
  table(['Total','Pending','Received','Overdue follow-ups'],[[tc0.total,tc0.pending,tc0.received,tc0.overdueFollowUps]],
   [0.25,0.25,0.25,0.25],['c','c','c','c']);}
 heading('Conclusion');
 table(['Overall result','Detail'],
  conclusionRows(state,eng,records).map(([k,v])=>[k,v.replace(/₹/g,'Rs. ')]),[0.20,0.80]);
 if(detailed){heading('Detailed Annexures (selected)');
  const exc=records.filter(isException);
  table(['Code','Name','Status','Book','Physical','Variance Rs.',locLabel,'Remarks'],
   exc.slice(0,REPORT_ANNEXURE_CAP).map(r=>{const v=varianceLine(r,eng.module);return[r.code,r.name,statusLabel(r.status),num(r.bookQty),
    v.physicalQty==null?'Pending':num(v.physicalQty),
    v.valueToBeAscertained?'Value to be ascertained':v.netAmount?((v.netAmount<0?'-':'')+inrPdf(Math.abs(v.netAmount))):'—',
    locKey(r),r.remarks];}),
   [0.10,0.20,0.14,0.07,0.08,0.14,0.11,0.16]);
  const cl=controlLines(eng,false);
  if(cl.length){heading('Engagement Control');table(['Item','Detail'],cl,[0.3,0.7]);}
  heading('Sampling / Materiality');para(samplingMethodologyText(eng,records),9);
  const cov=samplingCoverage(records);
  table(['Coverage','Selected lines','Total lines','Selected value','Total value'],
   [['Overall',cov.selectedLines,cov.totalLines,inrPdf(cov.selectedValue),inrPdf(cov.totalValue)],
    ...cov.byCategory.map(g=>['Category: '+g.key,g.selected,g.total,inrPdf(g.selectedValue),inrPdf(g.totalValue)]),
    ...cov.byLocation.map(g=>[locLabel+': '+g.key,g.selected,g.total,inrPdf(g.selectedValue),inrPdf(g.totalValue)])],
   [0.34,0.16,0.14,0.18,0.18],['l','r','r','r','r']);}
 // Client confirmation — compact table + final snapshot + signature
 heading('Client Confirmation');
 const confs=state.confirmations.filter(c=>c.engagementId===eng.id);
 if(!confs.length)para('No client confirmation recorded.');
 else{
  table(['Scope','Location','Date','Status','Representative'],
   confs.map(c=>[c.scope,c.location,c.date,c.status,`${c.repName}${c.designation?' ('+c.designation+')':''}`]),
   [0.20,0.24,0.13,0.20,0.23]);
  const fin=confs.find(c=>c.scope==='Final')||confs[confs.length-1];
  para(confirmationDeclaration(eng,fin),9);
  const sn=fin.snapshot||{};const snapRows=Object.entries(sn)
   .map(([k,v])=>[k.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase()),/value|amount/i.test(k)?inrPdf(Number(v)):String(v)]);
  if(snapRows.length){const half=Math.ceil(snapRows.length/2);
   const paired=snapRows.slice(0,half).map((r,i)=>[r[0],r[1],snapRows[i+half]?.[0]||'',snapRows[i+half]?.[1]||'']);
   table(['Snapshot at final confirmation','Value','Measure','Value'],paired,[0.32,0.18,0.32,0.18],['l','r','l','r']);}
  if(fin.remarks)para('Remarks: '+fin.remarks,9);
  if(fin.changedAfter)para('CHANGED AFTER CONFIRMATION — RECONFIRMATION REQUIRED',9);
  if(fin.signature&&fin.signature.startsWith('data:image/png')){ensure(72);
   try{doc.addImage(fin.signature,'PNG',M,y,160,45);y+=50;}catch{}}
  para(`Signature of ${fin.repName} (${fin.designation||'client representative'}) — as recorded in the app.`,8.5);}
 // Sign-off
 heading('Sign-off');
 para(`For ${BRAND.firm}, ${BRAND.firmSub}`,9.5);
 if(signed&&partner){ensure(70);
  if(partner.signature.startsWith('data:image')){try{doc.addImage(partner.signature,'PNG',M,y,Math.min(partner.size,200),50);}catch{}}
  y+=56;
  table(['Partner',partner.name,'Designation',partner.designation],
   [[...(partner.membership?['Membership No.',partner.membership]:['','']),'UDIN',eng.signing.udin],
    ['Place',eng.signing.place||'—','Date',eng.signing.date||'—']],[0.20,0.30,0.20,0.30]);
 }else{para('Awaiting partner signature — draft only. Signature is applied only by the signing partner with private PIN + UDIN.',9.5);
  para(`Place: ${eng.signing.place||'__________'}    Date: ${eng.signing.date||'__________'}`,9.5);}
 const pages=doc.getNumberOfPages();for(let i=1;i<=pages;i++){doc.setPage(i);
  if(i===1){doc.setDrawColor(224,3,32);doc.setLineWidth(1.5);doc.line(M,724,W-M,724);doc.setTextColor(67,66,66);let fy=738;
   BRAND.officeFooterLines.forEach((ln,idx)=>{doc.setFont(FONT,idx===0||idx===BRAND.officeFooterLines.length-1?'bold':'normal');doc.setFontSize(idx===0?9:8);doc.text(ln,W/2,fy,{align:'center'});fy+=11;});}
  doc.setFont(FONT,'normal');doc.setFontSize(8);doc.setTextColor(120,120,120);doc.text(`${BRAND.createdBy} · Powered by ${BRAND.app} · Page ${i} of ${pages}`,M,820);}
 return new File([doc.output('blob')],fileBase(eng,signed)+'.pdf',{type:'application/pdf'});}
export async function makeExcel(state:AppState,eng:Engagement,records:Rec[],partner?:Partner):Promise<File>{
 // v8 structured client-ready workbook. Every formula cell also carries a
 // cached result ({formula,result}) computed here, so viewers that do not
 // recalculate (phone previews etc.) still show values; Excel/Sheets
 // recalculate the same formulas on edit.
 const signed=eng.signing.status==='signed';const wb=new ExcelJS.Workbook();
 const vt=varianceTotals(records,eng.module);
 const locLabel=eng.module==='fixed'?'Location':'Warehouse';
 const locOf=(r:Rec)=>eng.module==='fixed'?r.location:r.warehouse;
 const statusLabel=(s:string)=>s.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
 const QTY_FMT='#,##,##0;[Red](#,##,##0);"-"';
 const INR_FMT='"₹" #,##,##0;[Red]("₹" #,##,##0);"-"';
 const PCT_FMT='0.0%';
 const F=(formula:string,result:number|string)=>({formula:formula.replace(/^=/,''),result}); // ExcelJS: no leading =
 const escFooter=(x:string)=>x.replace(/&/g,'&&');
 const normalFooter=`&C&8&K808080 ${escFooter(BRAND.createdBy)} · Powered by ${escFooter(BRAND.app)} · Page &P of &N`;
 const firstFooter='&C&8&K434242 '+BRAND.officeFooterLines.map(escFooter).join('\n')+'\n'+escFooter(BRAND.createdBy)+' · Powered by '+escFooter(BRAND.app)+' · Page &P of &N';
 const DARK='FF434242',RED='FFE00320',GREY='FF5B5B5B',LIGHT='FFF2F2F2',BORDER='FFD9D9D9';
 const thin={style:'thin' as const,color:{argb:BORDER}};
 const cellBorder={top:thin,left:thin,bottom:thin,right:thin};
 const titleBlock=(ws:ExcelJS.Worksheet,title:string,cols:number,logo=false)=>{
  // With logo: actual SMRP logo image sits left in column A (rows 1-2),
  // title text starts in column B so nothing is hidden behind the logo.
  const tc=logo?2:1;
  ws.mergeCells(1,tc,1,cols);const a=ws.getCell(1,tc);
  a.value=BRAND.app+'  ·  '+BRAND.tagline;
  a.font={name:'Roboto Slab',bold:true,size:13,color:{argb:DARK}};a.alignment={vertical:'middle',wrapText:true};
  ws.mergeCells(2,tc,2,cols);const b=ws.getCell(2,tc);
  b.value=title+(signed?'':'  [DRAFT — UNSIGNED]');
  b.font={name:'Roboto Slab',bold:true,size:12,color:{argb:RED}};b.alignment={vertical:'middle',wrapText:true};
  ws.mergeCells(3,1,3,cols);const c=ws.getCell(3,1);
  c.value=`${eng.clientName}  ·  ${capPhrase(eng)}  ·  Site: ${eng.site}  ·  Register as at ${eng.asAt?fmtDate(eng.asAt):'—'}`;
  c.font={name:'Roboto Slab',size:10,color:{argb:GREY}};
  ws.getRow(1).height=20;ws.getRow(2).height=18;ws.getRow(3).height=16;};
 const headerRow=(ws:ExcelJS.Worksheet,row:number,headers:string[])=>{
  const r=ws.getRow(row);r.height=30;
  headers.forEach((h,i)=>{const cell=r.getCell(i+1);cell.value=h;
   cell.font={name:'Roboto Slab',bold:true,size:10,color:{argb:'FFFFFFFF'}};
   cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:DARK}};
   cell.alignment={wrapText:true,vertical:'middle',horizontal:'center'};
   cell.border=cellBorder;});};
 const sectionRow=(ws:ExcelJS.Worksheet,row:number,text:string,cols:number)=>{
  ws.mergeCells(row,1,row,cols);const cell=ws.getCell(row,1);cell.value=text;
  cell.font={name:'Roboto Slab',bold:true,size:12,color:{argb:DARK}};ws.getRow(row).height=20;};
 const noteRow=(ws:ExcelJS.Worksheet,row:number,text:string,cols:number,height=42)=>{
  ws.mergeCells(row,1,row,cols);const cell=ws.getCell(row,1);cell.value=text;
  cell.font={name:'Roboto Slab',size:10,color:{argb:GREY}};
  cell.alignment={wrapText:true,vertical:'top'};ws.getRow(row).height=height;};
 const finish=(ws:ExcelJS.Worksheet,opts:{widths:number[];orientation?:'portrait'|'landscape';
   freeze?:string;filter?:string;printTitles?:string;firstPageLlp?:boolean;tabColor?:string})=>{
  opts.widths.forEach((w,i)=>{ws.getColumn(i+1).width=w;});
  ws.pageSetup={paperSize:9,orientation:opts.orientation||'landscape',fitToPage:true,
   fitToWidth:1,fitToHeight:0,
   margins:{left:.4,right:.4,top:.5,bottom:opts.firstPageLlp?.95:.6,header:.2,footer:.25},
   ...(opts.printTitles?{printTitlesRow:opts.printTitles}:{})};
  ws.headerFooter=opts.firstPageLlp
   ?{differentFirst:true,firstFooter,oddFooter:normalFooter,oddHeader:'&L&9&K434242 '+escFooter(BRAND.firm)+', '+escFooter(BRAND.firmSub)+' — '+escFooter(BRAND.app)}
   :{oddFooter:normalFooter,oddHeader:'&L&9&K434242 '+escFooter(BRAND.firm)+', '+escFooter(BRAND.firmSub)+' — '+escFooter(BRAND.app)};
  if(opts.freeze)ws.views=[{state:'frozen',xSplit:opts.freeze.charCodeAt(0)-65,
   ySplit:Number(opts.freeze.slice(1))-1,topLeftCell:opts.freeze}];
  if(opts.filter)ws.autoFilter=opts.filter;
  if(opts.tabColor)ws.properties.tabColor={argb:opts.tabColor};};
 const styleDataCell=(cell:ExcelJS.Cell,fmt?:string,align:'left'|'right'|'center'='left',bold=false)=>{
  cell.font={name:'Roboto Slab',size:10.5,bold,color:{argb:DARK}};cell.border=cellBorder;
  cell.alignment={wrapText:true,vertical:'top',horizontal:align};
  if(fmt)cell.numFmt=fmt;};
 const colLetter=(n:number)=>{let s='';while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26);}return s;};

 /* ---- Detailed Variance data layout (built first for formula refs) ---- */
 const customCols=[...new Set(records.flatMap(r=>Object.keys(r.custom)))];
 const detHeaders=['Code','Asset / Item','Category',locLabel,'Book Qty','Physical Qty',
  'Shortage Qty','Excess Qty','Pending Qty','Net Variance Qty',
  eng.module==='fixed'?'WDV per Unit (₹)':'Book Rate per Unit (₹)',
  'Shortage Amount (₹)','Excess Amount (₹)','Net Variance Amount (₹)','Status',
  'Remarks / Management Response','Book Value (₹)','Rate (₹)','UOM','Batch','Serial',
  eng.module==='fixed'?'Warehouse':'Location','Tagging','Assigned','QR ID','Client Barcode',
  'Selected for Verification','Selection Reason',...customCols,'Exception? (1/0)'];
 const detFirst=6,detLast=detFirst+records.length-1,detTotal=detLast+1;
 const helperCol=detHeaders.length; // Exception? (1/0)
 const detRef=(col:number,row:number)=>`'Detailed Variance'!${colLetter(col)}${row}`;
 const detRange=(col:number)=>records.length
  ?`'Detailed Variance'!${colLetter(col)}$${detFirst}:${colLetter(col)}$${detLast}`:'0';

 /* ---- Summary (first sheet) ---- */
 const sum=wb.addWorksheet('Summary');
 titleBlock(sum,(eng.module==='fixed'?'Fixed Asset':'Inventory')+' Physical Verification Report — Summary',4,true);
 try{const lr=await fetch('/brand/smrp-logo.png');if(lr.ok){const lb=Buffer.from(await lr.arrayBuffer());
  const logoId=wb.addImage({buffer:lb as any,extension:'png'});
  sum.addImage(logoId,{tl:{col:0,row:0},ext:{width:150,height:76}} as any);
  sum.getRow(1).height=38;sum.getRow(2).height=38;sum.getRow(3).height=16;}}catch{}
 sectionRow(sum,5,'Client Details',4);
 clientDetailRows(eng,records).forEach(([a,b,c,d],i)=>{
  const r=sum.getRow(6+i);[a,b,c,d].forEach((v,j)=>{const cell=r.getCell(j+1);cell.value=v;
   styleDataCell(cell,undefined,'left',j%2===0);});
  r.height=28;});
 sectionRow(sum,11,'Variance Summary — Quantity & Amount',4);
 headerRow(sum,12,['Variance','Qty','Amount','% of Book Value']);
 const sumRows:[string,number,number,number,number][]=[ // label, detQtyCol, detAmtCol, qty, amt
  ['Total shortage',7,12,vt.shortageQty,vt.shortageAmount],
  ['Total excess',8,13,vt.excessQty,vt.excessAmount],
  ['Net variance (excess − shortage)',10,14,vt.netQty,vt.netAmount]];
 sumRows.forEach(([label,qc,ac,qty,amt],i)=>{
  const r=sum.getRow(13+i);
  r.getCell(1).value=label;styleDataCell(r.getCell(1));
  r.getCell(2).value=F(`=${detRef(qc,detTotal)}`,qty);styleDataCell(r.getCell(2),QTY_FMT,'right');
  r.getCell(3).value=F(`=${detRef(ac,detTotal)}`,amt);styleDataCell(r.getCell(3),INR_FMT,'right');
  r.getCell(4).value=F(`=IFERROR(C${13+i}/$B$21,0)`,vt.bookValue?amt/vt.bookValue:0);
  styleDataCell(r.getCell(4),PCT_FMT,'right');});
 {const r=sum.getRow(16);r.getCell(1).value='Gross variance (shortage + excess)';
  styleDataCell(r.getCell(1),undefined,'left',true);
  r.getCell(2).value=F('=B13+B14',vt.grossQty);styleDataCell(r.getCell(2),QTY_FMT,'right',true);
  r.getCell(3).value=F('=C13+C14',vt.grossAmount);styleDataCell(r.getCell(3),INR_FMT,'right',true);
  r.getCell(4).value=F('=IFERROR(C16/$B$21,0)',vt.bookValue?vt.grossAmount/vt.bookValue:0);
  styleDataCell(r.getCell(4),PCT_FMT,'right',true);}
 const sumFacts:[string,unknown,string?][]=[
  ['Book qty / count',F(`=${detRef(5,detTotal)}`,vt.book),QTY_FMT],
  ['Physical qty / count',F(`=${detRef(6,detTotal)}`,vt.physical),QTY_FMT],
  ['Pending qty (not shortage)',F(`=${detRef(9,detTotal)}`,vt.pendingQty),QTY_FMT],
  ['Exceptions',vt.exceptions,QTY_FMT],
  [eng.module==='fixed'?'Book value (WDV)':'Book value',F(`=${detRef(17,detTotal)}`,vt.bookValue),INR_FMT]];
 sumFacts.forEach(([label,val,fmt],i)=>{const r=sum.getRow(17+i);
  r.getCell(1).value=label;styleDataCell(r.getCell(1));
  r.getCell(2).value=val as ExcelJS.CellValue;styleDataCell(r.getCell(2),fmt,'right');});
 noteRow(sum,22,valuationBasisText(eng.module)+' '+pendingIdentityText(vt)
  +(vt.unvaluedExcessQty?` Excess qty ${num(vt.unvaluedExcessQty)} not in books — value to be ascertained, excluded from amounts.`:'')
  +' All amounts are formula-linked to Detailed Variance (with cached values for viewers).',4,54);
 sectionRow(sum,23,'Conclusion (summary)',4);
 noteRow(sum,24,conclusionText(state,eng,records),4,110);
 sectionRow(sum,25,'Contents — click to open sheet',4);
 const contents=['Variance Summary','Detailed Variance','Exceptions','Graphical Dashboard',
  'Chart Data','Client Confirmation','Management Actions','Third-Party Confirmations',
  'Sampling & Coverage','Engagement Control','Change Log','Report Wording','Sign-off'];
 contents.forEach((name,i)=>{const cell=sum.getCell(26+i,1);
  cell.value={text:name,hyperlink:`#'${name}'!A1`};
  cell.font={name:'Roboto Slab',size:10.5,color:{argb:RED},underline:true};});
 const metaRow=26+contents.length+1;
 [['Date type',eng.dateType==='as_on'?'As on (single date)':'Period'],
  ['Report format','v8 approved format — variance qty & amount, Pending Qty separate, graphs within sections, Conclusion'],
  ['UDIN',signed?eng.signing.udin:''],
  ['Created by',BRAND.createdBy]].forEach(([k,v],i)=>{
  const r=sum.getRow(metaRow+i);r.getCell(1).value=k;styleDataCell(r.getCell(1),undefined,'left',true);
  sum.mergeCells(metaRow+i,2,metaRow+i,4);r.getCell(2).value=v;styleDataCell(r.getCell(2));});
 {let fr=metaRow+5;BRAND.officeFooterLines.forEach((ln,i)=>{sum.mergeCells(fr,1,fr,4);
   const c=sum.getCell(fr,1);c.value=ln;c.alignment={horizontal:'center'};
   c.font={name:'Roboto Slab',bold:i===0||i===BRAND.officeFooterLines.length-1,size:i===0?10:9,color:{argb:DARK}};
   sum.getRow(fr).height=15;fr++;});}
 finish(sum,{widths:[42,24,24,20],orientation:'portrait',freeze:'A5',
  firstPageLlp:true,tabColor:RED});

 /* ---- Variance Summary (category + location/warehouse) ---- */
 const vs=wb.addWorksheet('Variance Summary');
 titleBlock(vs,`Variance Summary — By Category & ${locLabel} (Qty & Amount)`,11);
 const vsHeaders=(label:string)=>[label,'Lines','Book Qty','Physical Qty','Shortage Qty',
  'Excess Qty','Pending Qty','Shortage Amount (₹)','Excess Amount (₹)',
  'Net Variance Amount (₹)','Exceptions'];
 const vsBlock=(startRow:number,label:string,by:'category'|'location')=>{
  sectionRow(vs,startRow,'Analysis — '+label,11);
  headerRow(vs,startRow+1,vsHeaders(label));
  const groups=groupAnalysisRows(records,eng,by);
  const keyCol=by==='category'?3:4;
  groups.forEach((g,i)=>{const row=startRow+2+i;const r=vs.getRow(row);
   r.getCell(1).value=g.key;styleDataCell(r.getCell(1));
   const sumif=(detCol:number,result:number)=>
    F(`=SUMIF(${detRange(keyCol)},$A${row},${detRange(detCol)})`,result);
   const cells:[unknown,string][]=[
    [F(`=COUNTIF(${detRange(keyCol)},$A${row})`,g.lines),QTY_FMT],
    [sumif(5,g.book),QTY_FMT],[sumif(6,g.physical),QTY_FMT],
    [sumif(7,g.shortageQty),QTY_FMT],[sumif(8,g.excessQty),QTY_FMT],
    [sumif(9,g.pendingQty),QTY_FMT],[sumif(12,g.shortageAmount),INR_FMT],
    [sumif(13,g.excessAmount),INR_FMT],[sumif(14,g.netAmount),INR_FMT],
    [sumif(helperCol,g.exceptions),QTY_FMT]];
   cells.forEach(([v,fmt],j)=>{r.getCell(j+2).value=v as ExcelJS.CellValue;
    styleDataCell(r.getCell(j+2),fmt,'right');});});
  const totalRow=startRow+2+groups.length;const tr=vs.getRow(totalRow);
  tr.getCell(1).value='TOTAL';styleDataCell(tr.getCell(1),undefined,'left',true);
  const totalsRow=[vt.lines,vt.book,vt.physical,vt.shortageQty,vt.excessQty,vt.pendingQty,
   vt.shortageAmount,vt.excessAmount,vt.netAmount,vt.exceptions];
  totalsRow.forEach((v,j)=>{const col=colLetter(j+2);
   tr.getCell(j+2).value=groups.length
    ?F(`=SUM(${col}${startRow+2}:${col}${totalRow-1})`,v):v;
   styleDataCell(tr.getCell(j+2),j>=6&&j<=8?INR_FMT:QTY_FMT,'right',true);
   tr.getCell(j+2).fill={type:'pattern',pattern:'solid',fgColor:{argb:LIGHT}};});
  return totalRow;};
 const vsCatTotal=vsBlock(5,'Category','category');
 const vsLocTotal=vsBlock(vsCatTotal+2,locLabel,'location');
 noteRow(vs,vsLocTotal+2,pendingIdentityText(vt)
  +' All amounts are formula-linked to Detailed Variance (with cached values); net variance amount = excess − shortage.',11,42);
 finish(vs,{widths:[30,10,13,14,14,12,13,19,19,21,12],freeze:'A5',printTitles:'1:3'});

 /* ---- Detailed Variance (formulas + cached values) ---- */
 const det=wb.addWorksheet('Detailed Variance');
 titleBlock(det,'Detailed Variance — Line-wise Quantity & Amount',16);
 headerRow(det,5,detHeaders);
 records.forEach((rec,i)=>{const row=detFirst+i;const r=det.getRow(row);
  const v=varianceLine(rec,eng.module);
  const set=(col:number,val:unknown,fmt?:string,align:'left'|'right'|'center'='left')=>{
   r.getCell(col).value=val as ExcelJS.CellValue;styleDataCell(r.getCell(col),fmt,align);};
  set(1,rec.code);set(2,rec.name);set(3,rec.category);set(4,locOf(rec));
  set(5,rec.bookQty,QTY_FMT,'right');
  set(6,v.physicalQty,QTY_FMT,'right'); // blank = pending
  set(7,F(`=IF(F${row}="","",MAX(E${row}-F${row},0))`,v.pending?'':v.shortageQty),QTY_FMT,'right');
  set(8,F(`=IF(F${row}="","",MAX(F${row}-E${row},0))`,v.pending?'':v.excessQty),QTY_FMT,'right');
  set(9,F(`=IF(F${row}="",E${row},0)`,v.pendingQty),QTY_FMT,'right');
  set(10,F(`=IF(F${row}="","",F${row}-E${row})`,v.pending?'':(v.netQty??'')),QTY_FMT,'right');
  set(11,v.unitValue,INR_FMT,'right');
  const amtFormula=(qtyCol:string)=>`=IF(${qtyCol}${row}="","",IF(${qtyCol}${row}=0,0,IF(K${row}="","value to be ascertained",${qtyCol}${row}*K${row})))`;
  set(12,F(amtFormula('G'),v.pending?'':(v.shortageAmount??'value to be ascertained')),INR_FMT,'right');
  set(13,F(amtFormula('H'),v.pending?'':(v.excessAmount??'value to be ascertained')),INR_FMT,'right');
  set(14,F(`=IF(F${row}="","",IF(K${row}="",IF(OR(G${row}>0,H${row}>0),"value to be ascertained",0),(H${row}-G${row})*K${row}))`,
   v.pending?'':(v.netAmount??'value to be ascertained')),INR_FMT,'right');
  set(15,statusLabel(rec.status));
  set(16,[rec.remarks,rec.managementResponse].filter(Boolean).join(' · '));
  set(17,rec.bookValue,INR_FMT,'right');set(18,rec.rate,INR_FMT,'right');
  set(19,rec.uom);set(20,rec.batch);set(21,rec.serial);
  set(22,eng.module==='fixed'?rec.warehouse:rec.location);
  set(23,rec.tagging?'Yes':'No',undefined,'center');set(24,rec.assigned);
  set(25,rec.qrId);set(26,rec.clientBarcode);
  set(27,rec.selectedForVerification?'Yes':'No',undefined,'center');
  set(28,rec.selectionReason||'');
  customCols.forEach((c,j)=>set(29+j,rec.custom[c]||''));
  set(helperCol,isException(rec)?1:0,QTY_FMT,'center');
  r.height=30;});
 {const tr=det.getRow(detTotal);tr.getCell(1).value='TOTAL';
  styleDataCell(tr.getCell(1),undefined,'left',true);
  const totalCols:[number,number,string][]=[[5,vt.book,QTY_FMT],[6,vt.physical,QTY_FMT],
   [7,vt.shortageQty,QTY_FMT],[8,vt.excessQty,QTY_FMT],[9,vt.pendingQty,QTY_FMT],
   [10,vt.netQty,QTY_FMT],[12,vt.shortageAmount,INR_FMT],[13,vt.excessAmount,INR_FMT],
   [14,vt.netAmount,INR_FMT],[17,vt.bookValue,INR_FMT],[helperCol,vt.exceptions,QTY_FMT]];
  totalCols.forEach(([col,val,fmt])=>{const L=colLetter(col);
   tr.getCell(col).value=records.length?F(`=SUM(${L}${detFirst}:${L}${detLast})`,val):val;
   styleDataCell(tr.getCell(col),fmt,'right',true);
   tr.getCell(col).fill={type:'pattern',pattern:'solid',fgColor:{argb:LIGHT}};});
  tr.getCell(16).value=vt.pendingQty?`Pending qty ${num(vt.pendingQty)} — not shortage`:'No pending verification';
  styleDataCell(tr.getCell(16),undefined,'left',true);}
 noteRow(det,detTotal+2,'Sign convention: Net variance = Physical − Book; Net variance amount = Excess amount − Shortage amount (negative = net shortage). '
  +valuationBasisText(eng.module)+' '+pendingIdentityText(vt)
  +' Blank Physical Qty = pending verification. Formulas carry cached values so viewers show amounts without recalculating.',16,58);
 finish(det,{widths:[13,30,20,16,11,12,13,11,12,15,17,18,18,20,16,38,16,13,9,12,14,16,10,16,16,16,14,26,
   ...customCols.map(()=>18),12],
  freeze:'E6',filter:records.length?`A5:${colLetter(detHeaders.length)}${detLast}`:undefined,
  printTitles:'1:5'});

 /* ---- Exceptions (linked to Detailed Variance) ---- */
 const ex=wb.addWorksheet('Exceptions');
 titleBlock(ex,'Exceptions — With Variance Amounts',11);
 headerRow(ex,5,['Code','Asset / Item','Status','Book Qty','Physical Qty','Net Variance Qty',
  'Shortage Amount (₹)','Excess Amount (₹)','Net Variance Amount (₹)',locLabel,
  'Remarks / Management Response']);
 const excIdx=records.map((r,i)=>({r,i})).filter(({r})=>isException(r));
 excIdx.forEach(({r:rec,i},k)=>{const row=6+k;const detRow=detFirst+i;
  const v=varianceLine(rec,eng.module);const r=ex.getRow(row);r.height=36;
  const set=(col:number,val:unknown,fmt?:string,align:'left'|'right'='left')=>{
   r.getCell(col).value=val as ExcelJS.CellValue;styleDataCell(r.getCell(col),fmt,align);};
  set(1,rec.code);set(2,rec.name);set(3,statusLabel(rec.status));
  set(4,F(`=${detRef(5,detRow)}`,rec.bookQty),QTY_FMT,'right');
  set(5,F(`=${detRef(6,detRow)}`,v.physicalQty??''),QTY_FMT,'right');
  set(6,F(`=${detRef(10,detRow)}`,v.pending?'':(v.netQty??'')),QTY_FMT,'right');
  set(7,F(`=${detRef(12,detRow)}`,v.pending?'':(v.shortageAmount??'value to be ascertained')),INR_FMT,'right');
  set(8,F(`=${detRef(13,detRow)}`,v.pending?'':(v.excessAmount??'value to be ascertained')),INR_FMT,'right');
  set(9,F(`=${detRef(14,detRow)}`,v.pending?'':(v.netAmount??'value to be ascertained')),INR_FMT,'right');
  set(10,locOf(rec));
  set(11,[rec.remarks,rec.managementResponse].filter(Boolean).join(' · ')
   +(['damaged','expired','obsolete','location_mismatch'].includes(rec.status)&&rec.bookValue
     ?` [Value at risk: ${inr(rec.bookValue)}]`:'') );});
 {const totalRow=6+excIdx.length;const tr=ex.getRow(totalRow);
  tr.getCell(1).value='TOTAL';styleDataCell(tr.getCell(1),undefined,'left',true);
  const excTotals:[number,number,string][]=[[6,vt.netQty,QTY_FMT],[7,vt.shortageAmount,INR_FMT],
   [8,vt.excessAmount,INR_FMT],[9,vt.netAmount,INR_FMT]];
  excTotals.forEach(([col,val,fmt])=>{const L=colLetter(col);
   tr.getCell(col).value=excIdx.length?F(`=SUM(${L}6:${L}${totalRow-1})`,val):val;
   styleDataCell(tr.getCell(col),fmt,'right',true);
   tr.getCell(col).fill={type:'pattern',pattern:'solid',fgColor:{argb:LIGHT}};});}
 finish(ex,{widths:[13,30,18,11,12,15,18,18,20,16,44],freeze:'A6',
  filter:excIdx.length?`A5:K${5+excIdx.length}`:undefined,printTitles:'1:5'});

 /* ---- Graphical Dashboard: graph + its table below, per section ---- */
 const charts=buildReportCharts(state,eng,records);
 const dash=wb.addWorksheet('Graphical Dashboard');
 titleBlock(dash,'Graphical Dashboard — '+(signed?'4 Key Graphs':'3 Key Graphs (Draft — Unsigned)'),4);
 noteRow(dash,4,signed?'Key graphs (4 important graphs), each followed by its table summary. In the PDF/Word report the same graphs sit within their respective sections.'
  :'Draft — unsigned: 3 key graphs, each followed by its table summary. The final partner-signed report adds the location/warehouse graph.',4,30);
 let dashRow=6;
 for(const chart of charts){
  sectionRow(dash,dashRow,`Graph: ${chart.title}`,4);
  if(chart.note)noteRow(dash,dashRow+1,chart.note,4,18);
  const imgId=wb.addImage({base64:bytesToBase64(renderChartPng(chart)),extension:'png'});
  dash.addImage(imgId,{tl:{col:0,row:dashRow+1},ext:{width:700,height:328}});
  const tableRow=dashRow+19;
  headerRow(dash,tableRow,['Category / Label',...chart.series.map(s=>s.name),'',''].slice(0,4));
  chart.labels.forEach((label,i)=>{const r=dash.getRow(tableRow+1+i);
   r.getCell(1).value=label;styleDataCell(r.getCell(1));
   chart.series.forEach((s,j)=>{r.getCell(2+j).value=s.values[i]??0;
    styleDataCell(r.getCell(2+j),QTY_FMT,'right');});});
  dashRow=tableRow+1+chart.labels.length+2;}
 finish(dash,{widths:[42,22,22,22],freeze:'A5'});
 const cd=wb.addWorksheet('Chart Data');
 titleBlock(cd,'Chart Data — Key Graphs',4);
 headerRow(cd,5,['Graph','Category / Label','Series','Value']);
 chartDataRows(charts).slice(1).forEach((row,i)=>{const r=cd.getRow(6+i);
  row.forEach((v,j)=>{r.getCell(j+1).value=v;
   styleDataCell(r.getCell(j+1),j===3?QTY_FMT:undefined,j===3?'right':'left');});});
 finish(cd,{widths:[38,34,22,16],orientation:'portrait',freeze:'A6',
  filter:`A5:D${5+chartDataRows(charts).length-1}`,printTitles:'1:5'});

 /* ---- Remaining annexure sheets (structured) ---- */
 const simpleSheet=(name:string,title:string,headers:string[],widths:number[],
   rows:unknown[][],opts:{orientation?:'portrait'|'landscape';rowHeight?:number}={})=>{
  const ws=wb.addWorksheet(name);titleBlock(ws,title,headers.length);
  headerRow(ws,5,headers);
  rows.forEach((row,i)=>{const r=ws.getRow(6+i);if(opts.rowHeight)r.height=opts.rowHeight;
   row.forEach((v,j)=>{r.getCell(j+1).value=v as ExcelJS.CellValue;
    styleDataCell(r.getCell(j+1),typeof v==='number'?QTY_FMT:undefined,
     typeof v==='number'?'right':'left');});});
  finish(ws,{widths,orientation:opts.orientation,freeze:'A6',
   filter:rows.length?`A5:${colLetter(headers.length)}${5+rows.length}`:undefined,
   printTitles:'1:5'});
  return ws;};
 const cc=simpleSheet('Client Confirmation','Client Confirmation',
  ['Scope','Location','Date','Status','Representative','Designation','Department',
   'Employee ID','Snapshot at confirmation','Declaration','Remarks','Recorded in app','Changed after'],
  [18,24,13,20,26,18,16,13,44,52,34,18,18],
  state.confirmations.filter(c=>c.engagementId===eng.id).map(c=>[c.scope,c.location,c.date,
   c.status,c.repName,c.designation,c.department,c.employeeId,
   Object.entries(c.snapshot||{}).map(([k,v])=>`${k}: ${v}`).join(' · '),
   confirmationDeclaration(eng,c),c.remarks,c.createdAt||'',
   c.changedAfter?'Yes — reconfirmation required':'No']),{rowHeight:64});
 state.confirmations.filter(c=>c.engagementId===eng.id).forEach((c,i)=>{
  if(c.signature&&c.signature.startsWith('data:image/png')){
   const img=wb.addImage({base64:c.signature.split(',')[1],extension:'png'});
   cc.addImage(img,{tl:{col:0,row:7+i},ext:{width:220,height:62}});}});
 simpleSheet('Management Actions','Annexure — Management Action Tracker',
  ['Action','Owner / Responsible','Due Date','Status','Derived Status','Source Ref',
   'Closure Evidence Note','Closure Evidence File','Closed Date'],
  [52,24,13,14,14,18,36,26,13],
  engActions(state,eng).map(a=>[a.action,a.owner,a.dueDate,a.status,
   derivedActionStatus(a),a.sourceRef,a.closureEvidenceNote,a.closureEvidenceFileName,
   a.closedDate||'']),{rowHeight:36});
 simpleSheet('Third-Party Confirmations','Annexure — Third-Party Confirmations',
  ['Holder Type','Holder Name','Location','Contact','Items','Qty','UOM','Value',
   'Requested Date','Received Date','Status','Pending','Follow-up Date',
   'Follow-up Overdue','Evidence Note','Evidence File'],
  [18,26,20,30,36,11,9,15,14,14,22,10,14,14,32,26],
  engThirdParty(state,eng).map(t=>[TP_HOLDER_LABELS[t.holderType]||t.holderType,t.holderName,
   t.location,[t.contactName,t.contactEmail,t.contactMobile].filter(Boolean).join(' · '),
   t.itemsDescription,t.qty,t.uom,t.value,t.requestedDate,t.receivedDate,
   TP_STATUS_LABELS[t.status]||t.status,tpIsPending(t)?'Yes':'No',t.followUpDate,
   tpFollowUpOverdue(t)?'Yes':'No',t.evidenceNote,t.evidenceFileName]),{rowHeight:36});
 {const cov=samplingCoverage(records);
  const rows:unknown[][]=[
   ['Mode',eng.sampling?.mode==='sample'?'Sample':'100% verification'],
   ['Method',eng.sampling?.method||''],
   ['Methodology & limitation',samplingMethodologyText(eng,records)],
   ['Selected lines',cov.selectedLines],['Total lines',cov.totalLines],
   ['Line coverage %',Number(cov.linePercent.toFixed(2))],
   ['Selected book value',cov.selectedValue],['Total book value',cov.totalValue],
   ['Value coverage %',Number(cov.valuePercent.toFixed(2))],[],
   ['Coverage by category','Selected','Total','Selected value','Total value'],
   ...cov.byCategory.map(g=>[g.key,g.selected,g.total,g.selectedValue,g.totalValue]),[],
   [`Coverage by ${locLabel.toLowerCase()}`,'Selected','Total','Selected value','Total value'],
   ...cov.byLocation.map(g=>[g.key,g.selected,g.total,g.selectedValue,g.totalValue]),[],
   ['Code','Name','Category',locLabel,'Book Value','Selected','Selection Reason'],
   ...records.map(r=>[r.code,r.name,r.category,locOf(r),r.bookValue,
     r.selectedForVerification?'Yes':'No',r.selectionReason||''])];
  simpleSheet('Sampling & Coverage','Sampling / Materiality & Coverage',
   ['Item','Detail / Selected','Total','Selected Value','Total Value','Selected?','Selection Reason'],
   [34,20,14,18,18,12,40],rows,{rowHeight:22});}
 {const rows:unknown[][]=[...controlLines(eng,true).map(([k,v])=>[k,v]),[],
   ['Attendance — Date','Member','Role','Location','Check-in','Check-out','Remarks'],
   ...(eng.control?.attendance||[]).map(a=>[a.date,a.memberName,a.role,a.location,a.checkIn,a.checkOut,a.remarks])];
  simpleSheet('Engagement Control','Engagement Control',
   ['Item','Detail','Role','Location','Check-in','Check-out','Remarks'],
   [30,44,16,20,12,12,30],rows,{rowHeight:26});}
 simpleSheet('Change Log','Change Log (reason mandatory after verification)',
  ['Code','When','Actor','Detail','Reason'],[14,22,20,60,44],
  records.flatMap(r=>r.history.map(h=>[r.code,h.at,h.actor,h.detail,h.reason||''])),
  {rowHeight:30});
 simpleSheet('Report Wording','Report Template Wording (scope / methodology / limitations / remarks)',
  ['Section','Wording'],[22,130],templateWordingLines(state,eng),
  {orientation:'portrait',rowHeight:64});
 {const so=wb.addWorksheet('Sign-off');titleBlock(so,'Partner Sign-off',2);
  const rows:[string,string][]=[['For',`${BRAND.firm}, ${BRAND.firmSub}`],
   ['Signing status',signed?'Signed':'DRAFT — UNSIGNED (awaiting partner signature)'],
   ['Partner',signed&&partner?partner.name:''],
   ['Designation',signed&&partner?partner.designation:''],
   ['Membership No.',signed&&partner?partner.membership:''],
   ['UDIN',signed?eng.signing.udin:''],['Place',eng.signing.place],
   ['Date',eng.signing.date?fmtDate(eng.signing.date):''],
   ['Net variance amount',inr(vt.netAmount)],
   ['Shortage / Excess amount',`${inr(vt.shortageAmount)} / ${inr(vt.excessAmount)}`],
   ['Pending qty',num(vt.pendingQty)],['Created by',BRAND.createdBy]];
  rows.forEach(([k,v],i)=>{const r=so.getRow(5+i);
   r.getCell(1).value=k;styleDataCell(r.getCell(1),undefined,'left',true);
   r.getCell(2).value=v;styleDataCell(r.getCell(2));});
  if(signed&&partner&&partner.signature.startsWith('data:image/png')){
   const img=wb.addImage({base64:partner.signature.split(',')[1],extension:'png'});
   so.addImage(img,{tl:{col:1,row:5+rows.length},ext:{width:Math.min(partner.size,220),height:55}});}
  finish(so,{widths:[30,64],orientation:'portrait',freeze:'A5'});}
 const buf=await wb.xlsx.writeBuffer();
 return new File([buf],fileBase(eng,signed)+'.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});}
export async function makeBackup(state:AppState,eng:Engagement,records:Rec[],partner?:Partner):Promise<File>{
 const zip=new JSZip();const pdf=await makePdf(state,eng,records,partner);const xlsx=await makeExcel(state,eng,records,partner);const docx=await makeWord(state,eng,records,partner);
 zip.file(pdf.name,await pdf.arrayBuffer());zip.file(xlsx.name,await xlsx.arrayBuffer());zip.file(docx.name,await docx.arrayBuffer());
 zip.file('backup.json',JSON.stringify({backupVersion:2,engagement:eng,records,confirmations:state.confirmations.filter(c=>c.engagementId===eng.id),managementActions:engActions(state,eng),thirdPartyConfirmations:engThirdParty(state,eng),audit:state.audit.filter(a=>a.engagementId===eng.id),
  engagementMembers:(state.engagementMembers||[]).filter(m=>m.engagementId===eng.id),
  reportTemplate:reportTemplateFor(state,eng.module),completedImports:(state.completedImports||[]).filter(b=>b.engagementId===eng.id),createdBy:BRAND.createdBy},null,2));
 engActions(state,eng).forEach(a=>{if(a.closureEvidenceData?.startsWith('data:'))zip.file(`attachments/action-${a.id}-${a.closureEvidenceFileName||'evidence'}`,a.closureEvidenceData.split(',')[1],{base64:true});});
 engThirdParty(state,eng).forEach(t=>{if(t.evidenceData?.startsWith('data:'))zip.file(`attachments/third-party-${t.id}-${t.evidenceFileName||'evidence'}`,t.evidenceData.split(',')[1],{base64:true});});
 const csv=['code,name,bookQty,physicalQty,status,location,warehouse,uom',...records.map(r=>[r.code,JSON.stringify(r.name),r.bookQty,r.physicalQty??'',r.status,r.location,r.warehouse,r.uom].join(','))].join('\n');(state.completedImports||[]).filter(b=>b.engagementId===eng.id).forEach(b=>{
   if(b.sourceData?.startsWith('data:'))zip.file(`completed-import-sources/${b.id}-${b.fileName}`,b.sourceData.split(',')[1],{base64:true});
   if(b.ocrText)zip.file(`completed-import-sources/${b.id}-ocr.txt`,b.ocrText);});
  zip.file('records.csv',csv);
 records.forEach(r=>r.photos.forEach((p,i)=>{if(p.startsWith('data:'))zip.file(`photos/${r.code||r.id}-${i+1}.jpg`,p.split(',')[1],{base64:true});}));
 const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE'});const d=new Date().toISOString().slice(0,10);
 return new File([blob],`SMRP-VerifySuite-backup-${eng.clientName.replace(/[^A-Za-z0-9]+/g,'-')}-${d}.zip`,{type:'application/zip'});}

// Restore helper: accept a backup ZIP (reads backup.json) or a bare backup.json.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function parseBackupFile(file:File):Promise<any>{
 if(/\.json$/i.test(file.name)||file.type==='application/json')return JSON.parse(await file.text());
 const zip=await JSZip.loadAsync(await file.arrayBuffer());
 const entry=zip.file('backup.json');if(!entry)throw new Error('backup.json not found in ZIP');
 return JSON.parse(await entry.async('string'));}

// ---- Editable Word (.docx) report: real OOXML text/tables, not an image ----
const xesc=(v:unknown)=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
type Img={name:string;ext:'png'|'jpeg';data:Uint8Array;wPt:number;hPt:number};
function dataUrlImg(src:string,wPt:number,hPt:number):Img|null{const m=/^data:image\/(png|jpe?g);base64,(.+)$/.exec(src||'');if(!m)return null;
 const bin=atob(m[2]);const data=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)data[i]=bin.charCodeAt(i);
 return{name:'',ext:m[1]==='png'?'png':'jpeg',data,wPt,hPt};}
export async function makeWord(state:AppState,eng:Engagement,records:Rec[],partner?:Partner,options:ReportOptions={}):Promise<File>{
 const signed=eng.signing.status==='signed';const detailed=reportOptionsFor(eng,options).includeDetailedAnnexures;const t=totals(records);const period=periodText(eng);
 const images:Img[]=[];const addImg=(im:Img|null)=>{if(!im)return'';im.name=`image${images.length+1}.${im.ext}`;images.push(im);return im.name;};
 let logoName='';try{const r=await fetch('/brand/smrp-logo.png');if(r.ok)logoName=addImg({name:'',ext:'png',data:new Uint8Array(await r.arrayBuffer()),wPt:150,hPt:76});}catch{/*logo optional*/}
 const partnerSigName=signed&&partner?addImg(dataUrlImg(partner.signature,Math.min(partner.size,220),55)):'';
 const confs=state.confirmations.filter(c=>c.engagementId===eng.id);
 const confSig=new Map<string,string>();confs.forEach(c=>{const n=addImg(dataUrlImg(c.signature,160,45));if(n)confSig.set(c.id,n);});
 const charts=buildReportCharts(state,eng,records);
 const chartImg=new Map<string,string>();
 charts.forEach(c=>{const n=addImg({name:'',ext:'png',data:renderChartPng(c),wPt:380,hPt:178});if(n)chartImg.set(c.id,n);});
 const rid=(name:string)=>'rIdImg'+(images.findIndex(i=>i.name===name)+1);
 const imgXml=(name:string)=>{const im=images.find(i=>i.name===name);if(!im)return'';
  const cx=Math.round(im.wPt*12700),cy=Math.round(im.hPt*12700);
  return `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${images.indexOf(im)+1}" name="${name}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid(name)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;};
 const P=(text:string,o:{size?:number;bold?:boolean;color?:string;align?:string;font?:string;spaceAfter?:number}={})=>
  `<w:p><w:pPr>${o.align?`<w:jc w:val="${o.align}"/>`:''}<w:spacing w:after="${o.spaceAfter??80}"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${o.font||'Roboto Slab'}" w:hAnsi="${o.font||'Roboto Slab'}"/>${o.bold?'<w:b/>':''}<w:color w:val="${o.color||'434242'}"/><w:sz w:val="${(o.size||11)*2}"/></w:rPr><w:t xml:space="preserve">${xesc(text)}</w:t></w:r></w:p>`;
 const H=(text:string)=>P(text,{size:14,bold:true,font:'Roboto Slab',spaceAfter:120});
 const table=(headers:string[],rows:(string|number)[][])=>{
  const cell=(v:string|number,head=false)=>`<w:tc><w:tcPr><w:shd w:fill="${head?'434242':'FFFFFF'}"/></w:tcPr>${P(String(v),{size:9.5,bold:head,color:head?'FFFFFF':'434242',spaceAfter:20})}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top','left','bottom','right','insideH','insideV'].map(b=>`<w:${b} w:val="single" w:sz="4" w:color="BFBFBF"/>`).join('')}</w:tblBorders></w:tblPr><w:tr>${headers.map(h=>cell(h,true)).join('')}</w:tr>${rows.map(r=>`<w:tr>${r.map(v=>cell(v)).join('')}</w:tr>`).join('')}</w:tbl>`+P('',{spaceAfter:60});};
 const locKey=(r:Rec)=>eng.module==='fixed'?r.location:r.warehouse;
 let body='';
 if(logoName)body+=imgXml(logoName);
 body+=P(`${BRAND.app} — ${BRAND.tagline}`,{size:9,color:'5B5B5B'});
 body+=P(eng.module==='fixed'?'Fixed Asset Physical Verification Report':'Inventory Verification Report',{size:18,bold:true,font:'Roboto Slab'});
 body+=H('Client Details');
 body+=table(['Item','Detail','Item','Detail'],clientDetailRows(eng,records));
 if(!signed)body+=P('DRAFT — UNSIGNED',{size:14,bold:true,color:'E00320'});
 const vt=varianceTotals(records,eng.module);
 const locLabelW=eng.module==='fixed'?'Location':'Warehouse';
 const amtW=(n:number)=>(n<0?'-':'')+inr(Math.abs(n));
 const chartBlock=(id:string)=>{const chart=charts.find(c=>c.id===id);if(!chart)return'';
  let out=P(`Graph: ${chart.title}`,{size:12,bold:true,font:'Roboto Slab'});
  const cn=chartImg.get(chart.id);if(cn)out+=imgXml(cn);
  if(chart.note)out+=P(chart.note,{size:9.5,color:'5B5B5B'});return out;};
 const groupTableW=(by:'category'|'location',label:string)=>{
  const groups=groupAnalysisRows(records,eng,by);const shown=groups.slice(0,10);
  const dash=(n:number)=>n===0?'—':num(n);
  return table([label,'Lines','Book','Physical','Shortage Qty','Excess Qty','Pending Qty','Shortage Rs.','Excess Rs.','Net Variance Rs.'],
   [...shown.map(g=>[g.key,g.lines,num(g.book),num(g.physical),dash(g.shortageQty),dash(g.excessQty),
     num(g.pendingQty),g.shortageAmount?amtW(g.shortageAmount):'—',
     g.excessAmount?amtW(g.excessAmount):'—',g.netAmount?amtW(g.netAmount):'—']),
    ['Total'+(groups.length>shown.length?' (all)':''),vt.lines,num(vt.book),num(vt.physical),
     num(vt.shortageQty),num(vt.excessQty),num(vt.pendingQty),amtW(vt.shortageAmount),
     amtW(vt.excessAmount),amtW(vt.netAmount)]])
   +P(pendingIdentityText(vt),{size:9.5,color:'5B5B5B'});};
 body+=H('Executive Summary');
 body+=table(['Measure','Count / Value','Measure','Count / Value'],
  [['Lines',vt.lines,'Verified / counted',`${vt.verified} (${vt.lines?Math.round(vt.verified/vt.lines*100):0}%)`],
   ['Book qty / count',num(vt.book),'Physical qty / count',num(vt.physical)],
   ['Net variance',num(vt.netQty),'Pending qty',num(vt.pendingQty)],
   ['Exceptions',vt.exceptions,eng.module==='fixed'?'Book value (WDV)':'Book value',inr(vt.bookValue)]]);
 body+=H('Variance Summary — Quantity & Amount');
 body+=table(['Variance','Qty','Amount','% of book value'],
  varianceSummaryRows(vt).map(([label,qty,amt,p])=>[label,num(qty),amtW(amt),fmtPct(p)]));
 body+=P(valuationBasisText(eng.module)+' '+pendingIdentityText(vt)
  +(vt.unvaluedExcessQty?` Excess qty ${num(vt.unvaluedExcessQty)} not in books — value to be ascertained (excluded from amounts above).`:'')
  +' Graphs in this report are placed within their respective sections, each followed by its table summary.',{size:9.5,color:'5B5B5B'});
 body+=H('Key Findings');
 body+=table(['#','Finding','Detail'],keyFindingsRows(state,eng,records));
 body+=H('Verification Progress');body+=chartBlock('status');
 {const rows=statusProgress(records);
  if(!rows.some(r=>r.status==='Pending'))
   rows.splice(Math.min(1,rows.length),0,{status:'Pending',lines:0,percent:0,remarks:'No pending verification'});
  body+=table(['Status','Lines','% of lines','Remarks'],
   [...rows.map(r=>[r.status,r.lines,fmtPct(r.percent),r.remarks]),
    ['Total lines',vt.lines,'100%',`Verified ${vt.verified} of ${vt.lines}`]]);}
 body+=H('Analysis by Category — Qty & Amount');body+=chartBlock('category_book_physical');
 body+=groupTableW('category','Category');
 body+=H(`Analysis by ${locLabelW} — Qty & Amount`);
 if(charts.some(c=>c.id==='location_book_physical'))body+=chartBlock('location_book_physical');
 else body+=P('Draft — unsigned: location/warehouse graph is included in the final partner-signed report; table below.',{size:9.5,color:'5B5B5B'});
 body+=groupTableW('location',locLabelW);
 if(eng.sampling?.mode==='sample'){const cov0=samplingCoverage(records);
  body+=H('Sampling');
  body+=table(['Basis','Selected lines','Line coverage','Value coverage'],
   [[`Materiality ${inr(eng.sampling.materialityThreshold)}`,`${cov0.selectedLines} of ${cov0.totalLines}`,
     cov0.linePercent.toFixed(1)+'%',cov0.valuePercent.toFixed(1)+'%']]);
  body+=P(samplingMethodologyText(eng,records),{size:9.5,color:'5B5B5B'});}
 body+=H('Exceptions');body+=chartBlock('exceptions');
 {const serious=seriousExceptions(records,eng.module);
  body+=serious.length?table(['Code','Asset / Item','Status','Book','Physical','Variance Rs.',locLabelW,'Remarks / Management response'],
   serious.slice(0,10).map(r=>{const v=varianceLine(r,eng.module);return[r.code,r.name,r.status,
    num(r.bookQty),v.physicalQty==null?'Pending':num(v.physicalQty),
    v.valueToBeAscertained?'Value to be ascertained':v.netAmount?amtW(v.netAmount):'—',
    locKey(r),[r.remarks,r.managementResponse].filter(Boolean).join(' · ')];}))
   :P('No serious exceptions requiring management attention.');
  body+=P(`Serious Exceptions shown above${serious.length>10?` (top 10 of ${serious.length})`:''}. Full exception list with shortage / excess amounts is in the Excel annexure (Exceptions sheet). Damaged / location-mismatch items have no qty variance; value at risk is stated in Excel.`,{size:9.5,color:'5B5B5B'});
  body+=H('Management Actions');
  const acts0=engActions(state,eng);const open=acts0.filter(a=>derivedActionStatus(a)!=='closed');
  body+=P(`Management actions: ${acts0.length} total · ${open.length} open/in progress/overdue · ${acts0.length-open.length} closed.`);
  if(acts0.length)body+=table(['Action','Owner','Due date','Status'],
   acts0.slice(0,8).map(a=>[a.action,a.owner||'—',a.dueDate?fmtDate(a.dueDate):'—',derivedActionStatus(a)]));
  const tps0=engThirdParty(state,eng);const tc0=tpCounts(tps0);
  if(tps0.length){body+=H('Third-Party Confirmations');
   body+=table(['Total','Pending','Received','Overdue follow-ups'],
    [[tc0.total,tc0.pending,tc0.received,tc0.overdueFollowUps]]);}}
 body+=H('Conclusion');
 body+=table(['Overall result','Detail'],conclusionRows(state,eng,records));
 if(detailed){body+=H('Detailed Annexures (selected)');
 body+=H('Category Variance — Qty & Amount');body+=groupTableW('category','Category');
 body+=H((eng.module==='fixed'?'Location':'Warehouse')+' Variance — Qty & Amount');
 body+=groupTableW('location',locLabelW);
 body+=H('Exceptions — With Variance Amounts');
 const exc=records.filter(isException);
 body+=exc.length?table(['Code','Name','Status','Book','Physical','Net Variance Qty','Net Variance Rs.','Location / Warehouse','Remarks'],
  exc.map(r=>{const v=varianceLine(r,eng.module);return[r.code,r.name,r.status,num(r.bookQty),
   v.physicalQty==null?'Pending':num(v.physicalQty),v.netQty==null?'—':num(v.netQty),
   v.valueToBeAscertained?'Value to be ascertained':v.netAmount?amtW(v.netAmount):'—',locKey(r),r.remarks];})):P('No exceptions.');
 body+=H('Annexure — Record-wise Verification');
 body+=table(['Code','Name','Category','Location / Warehouse','UOM','Book','Physical','Pending Qty','Net Variance','Net Variance Rs.','Status','Tagging','Selected'],
  records.slice(0,REPORT_ANNEXURE_CAP).map(r=>{const v=varianceLine(r,eng.module);return[r.code,r.name,r.category,locKey(r),r.uom,
   num(r.bookQty),v.physicalQty==null?'Pending':num(v.physicalQty),num(v.pendingQty),
   v.netQty==null?'—':num(v.netQty),v.valueToBeAscertained?'Value to be ascertained':v.netAmount?amtW(v.netAmount):'—',
   r.status,r.tagging?'Yes':'No',r.selectedForVerification?'Yes':'No'];}));
 if(records.length>REPORT_ANNEXURE_CAP)body+=P(`Showing first ${REPORT_ANNEXURE_CAP} of ${records.length} records — full list in the Excel variance report.`,{size:9.5,color:'5B5B5B'});
 body+=H('Engagement Control');
 {const cl=controlLines(eng,false);body+=cl.length?table(['Item','Detail'],cl):P('No engagement control details recorded.');}
 body+=H('Sampling / Materiality');
 body+=P(samplingMethodologyText(eng,records));
 {const cov=samplingCoverage(records);
  body+=table(['Coverage','Selected lines','Total lines','Selected value','Total value'],
   [['Overall',cov.selectedLines,cov.totalLines,inr(cov.selectedValue),inr(cov.totalValue)],
    ...cov.byCategory.map(g=>['Category: '+g.key,g.selected,g.total,inr(g.selectedValue),inr(g.totalValue)]),
    ...cov.byLocation.map(g=>[(eng.module==='fixed'?'Location: ':'Warehouse: ')+g.key,g.selected,g.total,inr(g.selectedValue),inr(g.totalValue)])]);}
 body+=H('Annexure — Management Action Tracker');
 {const acts=engActions(state,eng);const ac=actionCounts(acts);
  body+=P(`Actions: ${ac.total} · Open ${ac.open} · In progress ${ac.inProgress} · Overdue ${ac.overdue} · Closed ${ac.closed}`);
  body+=acts.length?table(['Action','Owner','Due date','Status','Source','Closure evidence'],
   acts.map(a=>[a.action,a.owner||'—',a.dueDate?fmtDate(a.dueDate):'—',derivedActionStatus(a),a.sourceRef||'—',[a.closureEvidenceNote,a.closureEvidenceFileName].filter(Boolean).join(' ')||'—']))
   :P('No management actions recorded.');}
 body+=H('Annexure — Third-Party Confirmations');
 {const tps=engThirdParty(state,eng);const tc=tpCounts(tps);
  body+=P(`Confirmations: ${tc.total} · Pending ${tc.pending} · Received ${tc.received} · Partially received ${tc.partiallyReceived} · Overdue follow-ups ${tc.overdueFollowUps}`);
  body+=tps.length?table(['Holder','Items','Qty','Value','Requested','Received','Status','Evidence'],
   tps.map(t=>[`${TP_HOLDER_LABELS[t.holderType]||t.holderType}: ${t.holderName}${t.location?' ('+t.location+')':''}`,t.itemsDescription,t.qty==null?'—':num(t.qty)+' '+t.uom,inr(t.value),t.requestedDate?fmtDate(t.requestedDate):'—',t.receivedDate?fmtDate(t.receivedDate):'—',(TP_STATUS_LABELS[t.status]||t.status)+(tpFollowUpOverdue(t)?' · FOLLOW-UP OVERDUE':''),[t.evidenceNote,t.evidenceFileName].filter(Boolean).join(' ')||'—']))
   :P('No third-party confirmations recorded.');}
 } // end detailed annexures
 body+=H('Client Confirmation');
 if(!confs.length)body+=P('No client confirmation recorded.');
 else{body+=table(['Scope','Location','Date','Status','Representative'],
   confs.map(c=>[c.scope,c.location,c.date,c.status,`${c.repName}${c.designation?' ('+c.designation+')':''}`]));
  const fin=confs.find(c=>c.scope==='Final')||confs[confs.length-1];
  body+=P(confirmationDeclaration(eng,fin),{size:9.5,color:'5B5B5B'});
  const snapRows=Object.entries(fin.snapshot||{}).map(([k,v])=>[k.replace(/([A-Z])/g,' $1').replace(/^./,ch=>ch.toUpperCase()),/value|amount/i.test(k)?inr(Number(v)):String(v)]);
  if(snapRows.length)body+=table(['Snapshot at final confirmation','Value'],snapRows);
  if(fin.remarks)body+=P('Remarks: '+fin.remarks,{size:9.5});
  if(fin.changedAfter)body+=P('CHANGED AFTER CONFIRMATION — RECONFIRMATION REQUIRED',{bold:true,color:'E00320'});
  const sn=confSig.get(fin.id);if(sn)body+=imgXml(sn);
  body+=P(`Signature of ${fin.repName} (${fin.designation||'client representative'}) — as recorded in the app.`);}
 body+=H('Sign-off');
 body+=P(`For ${BRAND.firm}`)+P(BRAND.firmSub);
 if(signed&&partner){if(partnerSigName)body+=imgXml(partnerSigName);
  body+=P(partner.name,{bold:true})+P(partner.designation);
  if(partner.membership)body+=P('Membership No.: '+partner.membership);
  body+=P('UDIN: '+eng.signing.udin);
 }else{body+=P('Awaiting partner signature — draft only. Signature is applied only by the signing partner with private PIN + UDIN.',{color:'E00320'});
}
 body+=P(`Place: ${eng.signing.place||'__________'}    Date: ${eng.signing.date||'__________'}`);
 body+=P(`${BRAND.createdBy} · Powered by ${BRAND.app} · ${BRAND.version}`,{size:8.5,color:'808080'});
 body+=P(`${BRAND.copyright} ${BRAND.proprietary}`,{size:8.5,color:'808080'});
 const pageField=`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
 const numPagesField=`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
 const footerPara=(inner:string,topBorder=false)=>`<w:p><w:pPr><w:jc w:val="center"/>${topBorder?'<w:pBdr><w:top w:val="single" w:sz="12" w:color="E00320" w:space="4"/></w:pBdr>':''}<w:spacing w:after="20"/></w:pPr>${inner}</w:p>`;
 const fRun=(text:string,bold=false,size=8)=>`<w:r><w:rPr><w:rFonts w:ascii="Roboto Slab" w:hAnsi="Roboto Slab"/>${bold?'<w:b/>':''}<w:color w:val="434242"/><w:sz w:val="${size*2}"/></w:rPr><w:t xml:space="preserve">${xesc(text)}</w:t></w:r>`;
 const normalLine=footerPara(fRun(`${BRAND.createdBy} · Powered by ${BRAND.app} · Page `)+pageField+fRun(' of ')+numPagesField);
 const firstFooter=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
  +BRAND.officeFooterLines.map((ln,i)=>footerPara(fRun(ln,i===0||i===BRAND.officeFooterLines.length-1,i===0?9:8),i===0)).join('')+normalLine+'</w:ftr>';
 const defaultFooter=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${normalLine}</w:ftr>`;
 const documentXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
  +`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}`
  +`<w:sectPr><w:footerReference w:type="first" r:id="rIdFooterFirst"/><w:footerReference w:type="default" r:id="rIdFooterDefault"/><w:titlePg/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="1080" w:left="720" w:header="360" w:footer="360"/></w:sectPr></w:body></w:document>`;
 const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Roboto Slab" w:hAnsi="Roboto Slab"/><w:color w:val="434242"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
 const contentTypes=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`;
 const rootRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
 const docRels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  +`<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
  +`<Relationship Id="rIdFooterFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`
  +`<Relationship Id="rIdFooterDefault" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer2.xml"/>`
  +images.map((im,i)=>`<Relationship Id="rIdImg${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${im.name}"/>`).join('')
  +'</Relationships>';
 const zip=new JSZip();
 zip.file('[Content_Types].xml',contentTypes);zip.file('_rels/.rels',rootRels);
 zip.file('word/document.xml',documentXml);zip.file('word/styles.xml',styles);
 zip.file('word/footer1.xml',firstFooter);zip.file('word/footer2.xml',defaultFooter);
 zip.file('word/_rels/document.xml.rels',docRels);
 images.forEach(im=>zip.file('word/media/'+im.name,im.data));
 const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
 return new File([blob],fileBase(eng,signed)+'.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});}

/* ---- Firm analytics exports (accessible engagements only — caller filters) ---- */
export function makeAnalyticsCsv(rows:EngagementAnalytics[]):File{
 return new File(['﻿'+analyticsCsv(rows)],'SMRP-VerifySuite-firm-analytics.csv',{type:'text/csv'});}
export async function makeAnalyticsExcel(rows:EngagementAnalytics[],groups:AnalyticsGroup[],groupByLabel:string):Promise<File>{
 const wb=new ExcelJS.Workbook();
 const ws=wb.addWorksheet('Firm Analytics');
 ws.mergeCells('A1:F1');ws.getCell('A1').value=BRAND.firm+' — '+BRAND.app+' Firm Analytics';
 ws.getCell('A1').font={name:'Roboto Slab',bold:true,size:13,color:{argb:'FF434242'}};
 ws.mergeCells('A2:F2');ws.getCell('A2').value=`Cross-engagement analytics (accessible engagements only) · Grouped by ${groupByLabel} · ${new Date().toISOString().slice(0,10)}`;
 ws.getCell('A2').font={name:'Roboto Slab',size:10,color:{argb:'FF5B5B5B'}};
 ws.addRow([]);ws.addRow([...ANALYTICS_COLUMNS]);
 rows.forEach(r=>ws.addRow(ANALYTICS_COLUMNS.map(c=>r[c])));
 const gs=wb.addWorksheet('Grouped Summary');
 gs.mergeCells('A1:F1');gs.getCell('A1').value=`Grouped by ${groupByLabel}`;
 gs.getCell('A1').font={name:'Roboto Slab',bold:true,size:13,color:{argb:'FF434242'}};
 gs.addRow([]);gs.addRow(['Group','Engagements','Lines','Verified','Progress %','Book','Physical','Variance','Exceptions','Book Value','Actions Open','Actions Overdue','Third-Party Pending','Signed']);
 groups.forEach(g=>gs.addRow([g.key,g.engagements,g.lines,g.verified,g.progressPercent,g.book,g.physical,g.variance,g.exceptions,g.bookValue,g.actionsOpen,g.actionsOverdue,g.thirdPartyPending,g.signed]));
 wb.eachSheet(sh=>{sh.columns.forEach(c=>{c.width=17;});
  sh.headerFooter={differentFirst:true,firstFooter:'&C&8&K434242 '+BRAND.officeFooterLines.map(x=>x.replace(/&/g,'&&')).join('\n'),oddFooter:`&C&8&K808080 ${BRAND.createdBy.replace(/&/g,'&&')} · Powered by ${BRAND.app} · Page &P of &N`,oddHeader:'&L&9&K434242 '+BRAND.firm.replace(/&/g,'&&')+', '+BRAND.firmSub+' — '+BRAND.app};
  sh.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};});
 const buf=await wb.xlsx.writeBuffer();
 return new File([buf],'SMRP-VerifySuite-firm-analytics.xlsx',
  {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});}
export async function makeAnalyticsPdf(rows:EngagementAnalytics[],groups:AnalyticsGroup[],groupByLabel:string):Promise<File>{
 const doc=new jsPDF({unit:'pt',format:'a4',orientation:'landscape',compress:true});const FONT=await registerBrandFonts(doc);const W=842;let y=48;
 const logo=await logoDataUrl();if(logo)doc.addImage(logo,'PNG',40,y-28,200,52);
 doc.setFontSize(9);doc.setTextColor(91,91,91);doc.text(BRAND.app+' — Firm Analytics',40,y+42);
 doc.setDrawColor(224,3,32);doc.setLineWidth(2.5);doc.line(40,y+50,W-40,y+50);y+=78;
 doc.setTextColor(67,66,66);doc.setFontSize(16);
 doc.text('Cross-Engagement Analytics (accessible engagements only)',40,y);y+=20;
 doc.setFontSize(10.5);
 doc.text(`Grouped by ${groupByLabel} · Generated ${new Date().toISOString().slice(0,10)} · ${rows.length} engagement(s)`,40,y);y+=24;
 const line=(s:string,bold=false)=>{doc.setFont(FONT,bold?'bold':'normal');doc.setFontSize(bold?11.5:9.5);
  const parts=doc.splitTextToSize(s,W-80);doc.text(parts,40,y);y+=parts.length*13+3;
  if(y>520){doc.addPage();y=52;}};
 line('Grouped summary',true);
 groups.forEach(g=>line(`${g.key}: engagements ${g.engagements} · lines ${g.lines} · verified ${g.verified} (${g.progressPercent}%) · book ${g.book} · physical ${g.physical} · variance ${g.variance} · exceptions ${g.exceptions} · book value ${inr(g.bookValue)} · actions open ${g.actionsOpen} (overdue ${g.actionsOverdue}) · third-party pending ${g.thirdPartyPending} · signed ${g.signed}`));
 line('Engagement detail',true);
 rows.slice(0,REPORT_ANNEXURE_CAP).forEach(r=>line(
  `${r.clientName} · ${r.module==='fixed'?'Fixed Assets':'Inventory'} · ${r.year} · ${r.site} · ${r.reviewStatus} · signing ${r.signingStatus}${r.archived?' · ARCHIVED':''} · lines ${r.lines} · verified ${r.verified} (${r.progressPercent}%) · exceptions ${r.exceptions} (${r.exceptionRatePercent}%) · book value ${inr(r.bookValue)} · actions open ${r.actionsOpen} (overdue ${r.actionsOverdue}) · third-party pending ${r.thirdPartyPending} · backup ${r.backupStatus}${r.reportDueDate?' · report due '+r.reportDueDate:''}`));
 if(rows.length>REPORT_ANNEXURE_CAP)line(`Showing first ${REPORT_ANNEXURE_CAP} of ${rows.length} engagements — full data in CSV/Excel export.`);
 const pages=doc.getNumberOfPages();
 for(let i=1;i<=pages;i++){doc.setPage(i);
  if(i===1){doc.setDrawColor(224,3,32);doc.setLineWidth(1.5);doc.line(40,492,W-40,492);
   doc.setTextColor(67,66,66);let fy=504;
   BRAND.officeFooterLines.forEach((ln,idx)=>{doc.setFont(FONT,idx===0||idx===BRAND.officeFooterLines.length-1?'bold':'normal');
    doc.setFontSize(idx===0?9:8);doc.text(ln,W/2,fy,{align:'center'});fy+=10;});}
  doc.setFont(FONT,'normal');doc.setFontSize(8);doc.setTextColor(120,120,120);
  doc.text(`${BRAND.createdBy} · Powered by ${BRAND.app} · Page ${i} of ${pages}`,40,578);}
 return new File([doc.output('blob')],'SMRP-VerifySuite-firm-analytics.pdf',{type:'application/pdf'});}
