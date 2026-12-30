import {describe,it,expect} from 'vitest';
import JSZip from 'jszip';
import {inflateRawSync,inflateSync} from 'node:zlib';
import {demoState} from './demo';
import {invalidateAllIfChanged,invalidateIfChanged,trySign} from './core';
import {buildReportCharts,chartDataRows,DRAFT_CHART_IDS,deflateFixed,FINAL_CHART_IDS,renderChartPng,renderChartSvg} from './charts';
import {makeAnalyticsCsv,makeAnalyticsExcel,makeAnalyticsPdf,makeBackup,makeExcel,makePdf,makeWord,parseBackupFile,templateWordingLines} from './reports';
import {accessibleEngagements,analyticsCsv,analyticsRows,backupStatus,buildReminders,canDeleteEngagement,
 canEditReportTemplates,canWriteEngagement,effectiveRole,engagementYear,groupAnalytics,mergedAudit,retentionStatus} from './firm';
import {analyzeDuplicates,importSizeAssessment,IMPORT_MAX_ROWS} from './importer';
import {migrateState,restoreBackup} from './features';
import type {Rec} from '../types';

const userByRole=async(role:string)=>{const s=await demoState();return{s,user:s.team.find(m=>m.role===role)!};};
const mediaCount=async(file:File,prefix:string)=>{
 const zip=await JSZip.loadAsync(await file.arrayBuffer());
 return Object.keys(zip.files).filter(n=>n.startsWith(prefix)&&!zip.files[n].dir);};
const zipText=async(file:File,path:string)=>{
 const zip=await JSZip.loadAsync(await file.arrayBuffer());
 return zip.file(path)!.async('string');};

describe('draft = 3 graphs, final = 4 important graphs, table-based analysis (both modules)',()=>{
 it('chart specs by signing status',async()=>{
  const s=await demoState();
  for(const eng of s.engagements.slice(0,2)){
   const records=s.records.filter(r=>r.engagementId===eng.id);
   const draft=buildReportCharts(s,eng,records);
   expect(draft.map(c=>c.id)).toEqual(DRAFT_CHART_IDS);
   expect(draft.map(c=>c.title)).toEqual(['Verification Status','Book vs Physical by Category','Exceptions by Type']);
   const signed=await trySign(s,eng.id,'246810','DUMMYUDIN000000001');expect(signed.ok).toBe(true);
   const seng=signed.state.engagements.find(e=>e.id===eng.id)!;
   const final=buildReportCharts(signed.state,seng,records);
   expect(final.map(c=>c.id)).toEqual(FINAL_CHART_IDS);
   expect(final).toHaveLength(4);
   // every final graph carries data rows for Excel/Word validation
   expect(chartDataRows(final).length).toBeGreaterThan(8);
   for(const c of final){expect(c.labels.length).toBeGreaterThan(0);
    expect(renderChartSvg(c)).toContain(c.title.replace(/&/g,'&amp;'));}
  }});
 it('chart PNG is a valid compressed PNG; DEFLATE round-trips',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const chart=buildReportCharts(s,eng,s.records.filter(r=>r.engagementId===eng.id))[0];
  const png=renderChartPng(chart);
  expect([...png.slice(0,8)]).toEqual([137,80,78,71,13,10,26,10]);
  // parse chunks, inflate IDAT, check scanline size 450*(1+960*3)
  let off=8;const idat:Buffer[]=[];let width=0,height=0;
  while(off<png.length){const len=new DataView(png.buffer,png.byteOffset+off).getUint32(0);
   const type=String.fromCharCode(...png.slice(off+4,off+8));
   if(type==='IHDR'){width=new DataView(png.buffer,png.byteOffset+off+8).getUint32(0);
    height=new DataView(png.buffer,png.byteOffset+off+12).getUint32(0);}
   if(type==='IDAT')idat.push(Buffer.from(png.slice(off+8,off+8+len)));
   off+=12+len;}
  expect([width,height]).toEqual([960,450]);
  expect(inflateSync(Buffer.concat(idat)).length).toBe(450*(1+960*3));
  expect(png.length).toBeLessThan(60000); // compressed, not stored raster
  const data=new TextEncoder().encode('SMRP VerifySuite '.repeat(500));
  expect(inflateRawSync(deflateFixed(data)).toString()).toBe(new TextDecoder().decode(data));
 });
 it('PDF/Word/Excel graph counts + no signature in draft, signature+UDIN in final',async()=>{
  const s=await demoState();
  for(const eng of s.engagements.slice(0,2)){
   const records=s.records.filter(r=>r.engagementId===eng.id);
   const partner=s.partners[0];
   const signedRes=await trySign(s,eng.id,'246810','DUMMYUDIN000000001');
   const seng=signedRes.state.engagements.find(e=>e.id===eng.id)!;
   for(const [label,state,e,expectedGraphs] of [
     ['draft',s,eng,3],['final',signedRes.state,seng,4]] as const){
    const pdf=await makePdf(state,e,records,partner);
    const pdfText=Buffer.from(await pdf.arrayBuffer()).toString('latin1');
    const pdfImages=(pdfText.match(/\/Subtype\s*\/Image/g)||[]).length;
    expect(pdfImages,label+' pdf chart images').toBe(expectedGraphs);
    expect(pdf.name).toContain(label==='draft'?'DRAFT-UNSIGNED':'report');
    const word=await makeWord(state,e,records,partner);
    const wordMedia=await mediaCount(word,'word/media/');
    expect(wordMedia.length,label+' word chart images').toBe(expectedGraphs);
    const doc=await zipText(word,'word/document.xml');
    expect((doc.match(/Graph: /g)||[]).length).toBe(expectedGraphs);
    expect(doc).toContain('Key Findings');expect(doc).toContain('Analysis by Category');
    expect(doc).toContain('Serious Exceptions');expect(doc).not.toContain('Detailed Annexures (selected)');
    expect(doc).not.toContain('FINAL REPORT');expect(doc).not.toContain('Review status');
    if(label==='draft'){
     expect(doc).toContain('DRAFT — UNSIGNED');
     expect(doc).toContain('Graph: Verification Status');
     expect(doc).not.toContain('Graph: Photo Coverage');
     expect(doc).not.toContain('DUMMY — Dummy Partner');
     expect(doc).not.toContain('DUMMYUDIN000000001');
    }else{
     expect(doc).toContain('Graph: Book vs Physical by');
     expect(doc).not.toContain('Graph: Photo Coverage');
     expect(doc).not.toContain('Graph: Sampling Coverage');
     expect(doc).toContain('DUMMY — Dummy Partner');
     expect(doc).toContain('UDIN: DUMMYUDIN000000001');
     expect(doc).not.toContain('DRAFT — UNSIGNED');
    }
    const excel=await makeExcel(state,e,records,partner);
    const xlMedia=await mediaCount(excel,'xl/media/');
    expect(xlMedia.length,label+' excel chart images').toBe(expectedGraphs);
    const wb=await zipText(excel,'xl/workbook.xml');
    for(const sheet of ['Graphical Dashboard','Chart Data','Report Wording'])expect(wb).toContain(sheet);
    const strings=await zipText(excel,'xl/sharedStrings.xml');
    expect(strings).toContain('Graph: Verification Status');
    expect(strings).toContain(label==='draft'
     ?'Draft — unsigned: 3 key graphs':'Key graphs (4 important graphs)');
    if(label==='final'){expect(strings).toContain('Graph: Exceptions by Type');expect(strings).not.toContain('Graph: Photo Coverage');}
    else{expect(strings).not.toContain('Graph: Photo Coverage');expect(strings).not.toContain('DUMMYUDIN000000001');}
   }
  }
 },90000);
});

describe('roles & assigned access (frontend model)',()=>{
 it('admin/partner broad; reviewer/verifier/viewer only assigned',async()=>{
  const s=await demoState();
  const byRole=(r:string)=>s.team.find(m=>m.role===r)!;
  expect(s.engagements).toHaveLength(6); // dummy multi-year set
  expect(accessibleEngagements(s,byRole('admin'))).toHaveLength(6);
  expect(accessibleEngagements(s,byRole('partner'))).toHaveLength(6);
  expect(accessibleEngagements(s,byRole('reviewer'))).toHaveLength(4);
  expect(accessibleEngagements(s,byRole('verifier'))).toHaveLength(2);
  expect(accessibleEngagements(s,byRole('viewer'))).toHaveLength(2);
  const fa=s.engagements[0];const archived=s.engagements.find(e=>e.archived)!;
  expect(effectiveRole(s,byRole('viewer'),fa)).toBe('viewer');
  expect(canWriteEngagement(s,byRole('viewer'),fa)).toBe(false);
  expect(canWriteEngagement(s,byRole('verifier'),fa)).toBe(true);
  expect(canWriteEngagement(s,byRole('admin'),archived)).toBe(false); // archived read-only
  expect(effectiveRole(s,byRole('verifier'),archived)).toBeNull();
  // assignment can restrict, never elevate
  const elevated={...s,engagementMembers:[...s.engagementMembers,
   {id:'x',engagementId:archived.id,memberId:byRole('viewer').id,role:'reviewer' as const}]};
  expect(effectiveRole(elevated,byRole('viewer'),archived)).toBe('viewer');
  // archive/retention/delete + templates: admin/partner only
  expect(canDeleteEngagement(byRole('admin'),archived,'2026-12-25')).toBe(true);
  expect(canDeleteEngagement(byRole('reviewer'),archived,'2026-12-25')).toBe(false);
  expect(canDeleteEngagement(byRole('admin'),fa,'2026-12-25')).toBe(false); // not archived
  expect(retentionStatus(archived,'2026-12-25')).toBe('due_for_deletion');
  expect(canEditReportTemplates(byRole('partner'))).toBe(true);
  expect(canEditReportTemplates(byRole('reviewer'))).toBe(false);
  expect(backupStatus(fa,'2026-12-25').status).toBe('never');
 });
 it('analytics/reminders/audit only cover accessible engagements',async()=>{
  const{s,user:verifier}=await userByRole('verifier');
  const rows=analyticsRows(s,verifier);
  expect(rows).toHaveLength(2);
  expect(rows.every(r=>r.clientName.includes('Dummy Client'))).toBe(true);
  const admin=s.team.find(m=>m.role==='admin')!;
  expect(analyticsRows(s,admin)).toHaveLength(6);
  expect(analyticsRows(s,admin,{module:'inventory'})).toHaveLength(3);
  expect(analyticsRows(s,admin,{year:'FY 2025-26'})).toHaveLength(3);
  expect(analyticsRows(s,admin,{archived:'archived'})).toHaveLength(1);
  expect(engagementYear(s.engagements[0])).toBe('FY 2025-26');
  const grouped=groupAnalytics(analyticsRows(s,admin),'year');
  expect(grouped.reduce((sum,g)=>sum+g.engagements,0)).toBe(6);
  expect(analyticsCsv(rows).split('\n')).toHaveLength(3); // header + 2
  const reminders=buildReminders(s,verifier,'2026-04-10');
  const accessibleIds=new Set(accessibleEngagements(s,verifier).map(e=>e.id));
  expect(reminders.every(r=>accessibleIds.has(r.engagementId))).toBe(true);
  expect(reminders.some(r=>r.kind==='backup_stale')).toBe(true);
  const adminReminders=buildReminders(s,admin,'2026-12-25');
  expect(adminReminders.some(r=>r.kind==='retention_due')).toBe(true);
  expect(mergedAudit(s,verifier).every(a=>!a.engagementId||accessibleIds.has(a.engagementId))).toBe(true);
 });
 it('analytics exports generate CSV/Excel/PDF',async()=>{
  const s=await demoState();const admin=s.team.find(m=>m.role==='admin')!;
  const rows=analyticsRows(s,admin);const groups=groupAnalytics(rows,'client');
  expect(makeAnalyticsCsv(rows).name).toMatch(/\.csv$/);
  const xl=await makeAnalyticsExcel(rows,groups,'client');
  const wb=await zipText(xl,'xl/workbook.xml');
  expect(wb).toContain('Firm Analytics');expect(wb).toContain('Grouped Summary');
  const pdf=await makeAnalyticsPdf(rows,groups,'client');
  expect(pdf.size).toBeGreaterThan(1000);expect(pdf.name).toMatch(/\.pdf$/);
 },60000);
});

describe('template wording + signing invalidation',()=>{
 it('wording used in reports; editing invalidates signed module only',async()=>{
  const s=await demoState();const fa=s.engagements[0];const inv=s.engagements[1];
  expect(templateWordingLines(s,fa).map(([k])=>k)).toEqual(['Scope','Methodology','Limitations','Remarks']);
  let state=(await trySign(s,fa.id,'246810','DUMMYUDIN000000001')).state;
  state=(await trySign(state,inv.id,'246810','DUMMYUDIN000000001')).state;
  expect(state.engagements[0].signing.status).toBe('signed');
  expect(state.engagements[1].signing.status).toBe('signed');
  const edited={...state,reportTemplates:state.reportTemplates.map(t=>t.module==='fixed'
   ?{...t,scope:t.scope+' Amended scope.'}:t)};
  const after=invalidateAllIfChanged(edited);
  expect(after.engagements.find(e=>e.id===fa.id)!.signing.status).toBe('changed_after_signing');
  expect(after.engagements.find(e=>e.id===inv.id)!.signing.status).toBe('signed');
 });
 it('backup round-trips members + template; old state migrates with defaults',async()=>{
  const s=await demoState();const fa=s.engagements[0];
  const zip=await makeBackup(s,fa,s.records.filter(r=>r.engagementId===fa.id),s.partners[0]);
  const data=await parseBackupFile(zip);
  expect(data.engagementMembers.length).toBeGreaterThan(0);
  expect(data.reportTemplate.module).toBe('fixed');
  const restored=restoreBackup({...s,engagementMembers:[]},data);
  expect(restored.state.engagementMembers.filter(m=>m.engagementId===fa.id).length)
   .toBe(data.engagementMembers.length);
  // pre-firm-layer localStorage: new fields default, signed dummy stays signed
  const old=JSON.parse(JSON.stringify(s));
  delete old.engagementMembers;delete old.reportTemplates;delete old.currentUserId;delete old.acceptanceChecklist;
  const migrated=migrateState(old);
  expect(migrated.reportTemplates).toHaveLength(2);
  expect(migrated.engagementMembers).toEqual([]);
  expect(migrated.currentUserId).toBe(s.team.find(m=>m.role==='admin')!.id);
  const signedPrev=migrated.engagements.find(e=>e.signing.status==='signed'&&!e.archived)!;
  expect(invalidateIfChanged(migrated,signedPrev.id).engagements
   .find(e=>e.id===signedPrev.id)!.signing.status).toBe('signed');
 },60000);
});

describe('duplicate warnings + large-register safeguards',()=>{
 const rec=(p:Partial<Rec>):Rec=>({id:p.code||'x',engagementId:'e',code:'',name:'',category:'',location:'',warehouse:'',uom:'Nos',batch:'',serial:'',expiry:'',bookQty:1,physicalQty:null,rate:null,bookValue:null,status:'pending',tagging:false,assigned:'',remarks:'',managementResponse:'',clientBarcode:'',qrId:'',custom:{},photos:[],history:[],...p});
 it('warns on duplicate code/serial/barcode/exact/existing',()=>{
  const records=[rec({code:'A1',name:'Rod',location:'P1',serial:'S1',clientBarcode:'B1'}),
   rec({code:'A1',name:'Rod',location:'P1',serial:'S1',clientBarcode:'B1'}),
   rec({code:'',name:'No code'})];
  const warnings=analyzeDuplicates(records,[rec({code:'A1'})]);
  const kinds=warnings.map(w=>w.kind);
  for(const k of ['code','serial','barcode','exact','existing_code','blank_code'])expect(kinds).toContain(k);
  expect(warnings.find(w=>w.kind==='code')!.severity).toBe('warn');
 });
 it('size assessment warn/block thresholds',()=>{
  expect(importSizeAssessment(100).level).toBe('ok');
  expect(importSizeAssessment(5000).level).toBe('warn');
  expect(importSizeAssessment(IMPORT_MAX_ROWS+1).level).toBe('block');
  expect(importSizeAssessment(IMPORT_MAX_ROWS+1).message).toContain('cap');
 });
});
