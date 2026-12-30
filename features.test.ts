import {describe,it,expect} from 'vitest';
import {demoState} from './demo';
import {actionCounts,applySampling,derivedActionStatus,inferDateType,migrateState,reportDateText,restoreBackup,samplingCoverage,samplingMethodologyText,selectSample,tpCounts,tpFollowUpOverdue,tpIsPending} from './features';
import {invalidateIfChanged,shareSubject,shareText,trySign} from './core';
import {defaultDateType,defaultSampling} from '../types';
import type {ManagementAction,Rec,SamplingConfig,ThirdPartyConfirmation} from '../types';
import {makeBackup,makeExcel,makeWord,parseBackupFile} from './reports';
import JSZip from 'jszip';

const rec=(p:Partial<Rec>):Rec=>({id:p.code||'x',engagementId:'e',code:'',name:'',category:'Cat',location:'Loc',warehouse:'',uom:'Nos',batch:'',serial:'',expiry:'',bookQty:1,physicalQty:null,rate:null,bookValue:0,status:'pending',tagging:false,assigned:'',remarks:'',managementResponse:'',clientBarcode:'',qrId:'',custom:{},photos:[],history:[],...p});
const cfg=(p:Partial<SamplingConfig>):SamplingConfig=>({...defaultSampling(),mode:'sample',...p});
const pool=[rec({code:'A',category:'Plant',location:'P1',bookValue:600}),
 rec({code:'B',category:'Plant',location:'P1',bookValue:300}),
 rec({code:'C',category:'Furniture',location:'Office',bookValue:60}),
 rec({code:'D',category:'Furniture',location:'Office',bookValue:40})];

describe('report date selector defaults + wording (both modules)',()=>{
 it('defaults fixed=period, inventory=as_on; either switchable',async()=>{
  expect(defaultDateType('fixed')).toBe('period');
  expect(defaultDateType('inventory')).toBe('as_on');
  const s=await demoState();
  expect(s.engagements[0].dateType).toBe('period');
  expect(s.engagements[1].dateType).toBe('as_on');
  expect(reportDateText(s.engagements[0])).toBe('for the period 1 April 2025 to 31 March 2026');
  expect(reportDateText(s.engagements[1])).toBe('as on 31 March 2026');
  // switch either module
  expect(reportDateText({...s.engagements[0],dateType:'as_on'})).toBe('as on 31 March 2026');
  expect(reportDateText({...s.engagements[1],dateType:'period',periodFrom:'2025-04-01',periodLabel:'FY 2025-26'})).toBe('for the period FY 2025-26');
 });
 it('share text/subject short, exact wording, no counts/Powered-by/UDIN',()=>{
  for(const phrase of ['as on 31 March 2026','for the period FY 2025-26']){
   const t=shareText('pdf','ABC Ltd',phrase);
   expect(t).toBe(`Please find attached the physical verification report for ABC Ltd ${phrase}.`);
   expect(t).not.toMatch(/Powered by|Created by|UDIN|\d+ lines/i);
   expect(shareSubject('word','ABC Ltd',phrase)).toContain(phrase);
   expect(shareSubject('word','ABC Ltd',phrase)).not.toContain('for the period for the period');
  }});
 it('changing date type/dates/label after signing invalidates',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const good=await trySign(s,eng.id,'246810','DUMMYUDIN000000001');expect(good.ok).toBe(true);
  for(const patch of [{dateType:'as_on' as const},{periodTo:'2026-04-30'},{periodLabel:'FY 2025-26'},{periodFrom:'2025-05-01'}]){
   const changed={...good.state,engagements:good.state.engagements.map(e=>e.id===eng.id?{...e,...patch}:e)};
   expect(invalidateIfChanged(changed,eng.id).engagements.find(e=>e.id===eng.id)!.signing.status).toBe('changed_after_signing');}
  // unchanged stays signed; action / third-party / sampling changes also invalidate
  expect(invalidateIfChanged(good.state,eng.id).engagements[0].signing.status).toBe('signed');
  const actChanged={...good.state,managementActions:good.state.managementActions.map(a=>a.engagementId===eng.id?{...a,status:'closed' as const}:a)};
  expect(invalidateIfChanged(actChanged,eng.id).engagements[0].signing.status).toBe('changed_after_signing');
  const tpChanged={...good.state,thirdPartyConfirmations:good.state.thirdPartyConfirmations.map(t=>t.engagementId===eng.id?{...t,status:'received' as const}:t)};
  expect(invalidateIfChanged(tpChanged,eng.id).engagements[0].signing.status).toBe('changed_after_signing');
 });
});

describe('sampling methods + coverage',()=>{
 it('100% mode selects all',()=>{expect(selectSample(pool,{...defaultSampling()}).size).toBe(4);});
 it('materiality threshold',()=>{
  expect([...selectSample(pool,cfg({method:'materiality',materialityThreshold:100})).keys()].sort()).toEqual(['A','B']);});
 it('top-value coverage % stops at cumulative target',()=>{
  // total 1000; 80% => A(600)+B(300)=900 >= 800, C/D excluded
  expect([...selectSample(pool,cfg({method:'top_value',coveragePercent:80})).keys()].sort()).toEqual(['A','B']);
  expect([...selectSample(pool,cfg({method:'top_value',coveragePercent:50})).keys()]).toEqual(['A']);});
 it('random is reproducible for a seed and respects size',()=>{
  const a=[...selectSample(pool,cfg({method:'random',sampleSize:2,seed:'SEED-1'})).keys()];
  const b=[...selectSample([...pool].reverse(),cfg({method:'random',sampleSize:2,seed:'SEED-1'})).keys()];
  expect(a.sort()).toEqual(b.sort());expect(a).toHaveLength(2);
  expect(selectSample(pool,cfg({method:'random',samplePercent:50,seed:'S'})).size).toBe(2);});
 it('stratified takes from every category/location stratum',()=>{
  const sel=selectSample(pool,cfg({method:'stratified',samplePercent:50,seed:'SEED-1'}));
  expect(sel.size).toBe(2); // 1 of Plant|P1 + 1 of Furniture|Office
  const again=selectSample(pool,cfg({method:'stratified',samplePercent:50,seed:'SEED-1'}));
  expect([...sel.keys()].sort()).toEqual([...again.keys()].sort());});
 it('risk-based picks exceptions, variances, high value and risk flags',()=>{
  const risky=[rec({code:'R1',status:'not_found',bookValue:10}),
   rec({code:'R2',bookQty:5,physicalQty:3,status:'shortage',bookValue:10}),
   rec({code:'R3',bookValue:500000}),
   rec({code:'R4',bookValue:10,custom:{'Risk Rating':'High'}}),
   rec({code:'R5',bookValue:10})];
  expect([...selectSample(risky,cfg({method:'risk_based',materialityThreshold:100000})).keys()].sort())
   .toEqual(['R1','R2','R3','R4']);});
 it('manual specific codes (case-insensitive)',()=>{
  expect([...selectSample(pool,cfg({method:'manual',manualCodes:['b','D']})).keys()].sort()).toEqual(['B','D']);});
 it('coverage count/value by category and location',()=>{
  const applied=applySampling(pool,cfg({method:'materiality',materialityThreshold:100}));
  const cov=samplingCoverage(applied);
  expect(cov.selectedLines).toBe(2);expect(cov.totalLines).toBe(4);
  expect(cov.selectedValue).toBe(900);expect(cov.valuePercent).toBeCloseTo(90);
  expect(cov.byCategory.find(g=>g.key==='Plant')).toMatchObject({selected:2,total:2});
  expect(cov.byLocation.find(g=>g.key==='Office')).toMatchObject({selected:0,total:2});});
 it('methodology text carries limitation for sample, none for 100%',async()=>{
  const s=await demoState();
  expect(samplingMethodologyText(s.engagements[0],s.records.filter(r=>r.engagementId===s.engagements[0].id)))
   .toContain('Limitation: verification was restricted to the selected sample');
  expect(samplingMethodologyText(s.engagements[1],s.records.filter(r=>r.engagementId===s.engagements[1].id)))
   .toContain('100% physical verification');});
});

const action=(p:Partial<ManagementAction>):ManagementAction=>({id:'a',engagementId:'e',action:'x',owner:'o',dueDate:'',status:'open',closureEvidenceNote:'',closureEvidenceFileName:'',sourceRef:'',createdAt:'',updatedAt:'',...p});
describe('management action overdue derivation',()=>{
 it('open/in-progress past due = overdue; closed never overdue; due today not overdue',()=>{
  expect(derivedActionStatus(action({dueDate:'2026-04-15'}),'2026-04-16')).toBe('overdue');
  expect(derivedActionStatus(action({dueDate:'2026-04-15',status:'in_progress'}),'2026-04-16')).toBe('overdue');
  expect(derivedActionStatus(action({dueDate:'2026-04-15',status:'closed'}),'2026-04-16')).toBe('closed');
  expect(derivedActionStatus(action({dueDate:'2026-04-15'}),'2026-04-15')).toBe('open');
  expect(derivedActionStatus(action({}),'2026-04-15')).toBe('open');});
 it('counts',()=>{
  const c=actionCounts([action({dueDate:'2026-01-01'}),action({dueDate:'2027-01-01'}),action({status:'in_progress',dueDate:'2027-01-01'}),action({status:'closed',dueDate:'2026-01-01'})],'2026-06-01');
  expect(c).toEqual({total:4,open:1,inProgress:1,closed:1,overdue:1});});
});

const tp=(p:Partial<ThirdPartyConfirmation>):ThirdPartyConfirmation=>({id:'t',engagementId:'e',holderType:'job_worker',holderName:'H',location:'',contactName:'',contactEmail:'',contactMobile:'',itemsDescription:'',qty:null,uom:'',value:null,requestedDate:'',receivedDate:'',status:'requested',evidenceNote:'',evidenceFileName:'',followUpDate:'',followUpNote:'',createdAt:'',updatedAt:'',...p});
describe('third-party confirmation status',()=>{
 it('pending / received / follow-up overdue',()=>{
  expect(tpIsPending(tp({status:'requested'}))).toBe(true);
  expect(tpIsPending(tp({status:'partially_received'}))).toBe(true);
  expect(tpIsPending(tp({status:'received'}))).toBe(false);
  expect(tpIsPending(tp({status:'waived'}))).toBe(false);
  expect(tpFollowUpOverdue(tp({followUpDate:'2026-04-09'}),'2026-04-10')).toBe(true);
  expect(tpFollowUpOverdue(tp({status:'received',followUpDate:'2026-04-09'}),'2026-04-10')).toBe(false);});
 it('counts incl pending value',()=>{
  const c=tpCounts([tp({value:100,followUpDate:'2026-01-01'}),tp({status:'received',value:50}),tp({status:'not_requested',value:25})],'2026-06-01');
  expect(c).toMatchObject({total:3,pending:2,received:1,notRequested:1,overdueFollowUps:1,pendingValue:125,confirmedValue:50});});
});

describe('migration + backup restore defaults',()=>{
 it('old localStorage state gains dateType/control/sampling/actions/third-party',async()=>{
  const s=await demoState();
  const old=JSON.parse(JSON.stringify(s));
  delete old.managementActions;delete old.thirdPartyConfirmations;
  old.engagements.forEach((e:any)=>{delete e.dateType;delete e.control;delete e.sampling;});
  old.records.forEach((r:any)=>{delete r.selectedForVerification;delete r.selectionReason;});
  const m=migrateState(old);
  expect(m.managementActions).toEqual([]);expect(m.thirdPartyConfirmations).toEqual([]);
  expect(m.engagements[0].dateType).toBe('period'); // had period dates — wording preserved
  expect(m.engagements[1].dateType).toBe('as_on');  // as-on only
  expect(m.engagements[0].control.billingStatus).toBe('not_billed');
  expect(m.engagements[0].sampling.mode).toBe('full');
  expect(m.records.every(r=>r.selectedForVerification)).toBe(true);
  expect(inferDateType({asAt:'2026-03-31',periodLabel:'FY 2025-26'})).toBe('period');});
 it('backup ZIP round-trips actions/third-party/control/sampling/dateType',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const records=s.records.filter(r=>r.engagementId===eng.id);
  const zipFile=await makeBackup(s,eng,records,s.partners[0]);
  const data=await parseBackupFile(zipFile);
  expect(data.engagement.dateType).toBe('period');
  expect(data.managementActions).toHaveLength(2);
  expect(data.thirdPartyConfirmations).toHaveLength(1);
  const empty={...s,managementActions:[],thirdPartyConfirmations:[]};
  const restored=restoreBackup(empty,data);
  expect(restored.engagementId).toBe(eng.id);
  expect(restored.state.managementActions.filter(a=>a.engagementId===eng.id)).toHaveLength(2);
  expect(restored.state.engagements.find(e=>e.id===eng.id)!.control.clientContactName).toContain('Dummy');
  expect(restored.state.engagements.find(e=>e.id===eng.id)!.sampling.method).toBe('materiality');});
 it('Excel has control/sampling/actions/third-party sheets and date wording',async()=>{
  const s=await demoState();const inv=s.engagements[1];
  const f=await makeExcel(s,inv,s.records.filter(r=>r.engagementId===inv.id),s.partners[0]);
  const zip=await JSZip.loadAsync(await f.arrayBuffer());
  const wb=await zip.file('xl/workbook.xml')!.async('string');
  for(const name of ['Engagement Control','Sampling &amp; Coverage','Management Actions','Third-Party Confirmations'])expect(wb).toContain(name);
  const strings=await zip.file('xl/sharedStrings.xml')!.async('string');
  expect(strings).toContain('As on 31 March 2026');
  expect(strings).toContain('Dummy: reconcile excess finished-goods cartons');
  expect(strings).toContain('Dummy Job Worker');});
 it('Word inventory report is as-on with annexures',async()=>{
  const s=await demoState();const inv=s.engagements[1];
  const f=await makeWord(s,inv,s.records.filter(r=>r.engagementId===inv.id),s.partners[0]);
  const zip=await JSZip.loadAsync(await f.arrayBuffer());
  const doc=await zip.file('word/document.xml')!.async('string');
  expect(doc).toContain('As on 31 March 2026');
  expect(doc).toContain('Serious Exceptions');expect(doc).toContain('Management Actions');expect(doc).toContain('Conclusion');expect(doc).toContain('Variance Summary');expect(doc).toContain('Pending Qty');
  expect(doc).not.toContain('Record-wise Verification');
  expect(doc).not.toContain('for the period for the period');});
});
