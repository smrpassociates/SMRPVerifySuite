import type {AppState,ModuleKind,Partner,Rec} from '../types';
import {sharePeriodPhrase,snapshotExtrasFor,snapshotHash} from './features';
export {fmtDate,inferDateType,periodText,reportDateText,sharePeriodPhrase,snapshotHash} from './features';
export const BRAND={app:'SMRP VerifySuite',tagline:'Fixed Asset & Inventory Physical Verification',firm:'SMRP & Associates LLP',firmSub:'Chartered Accountants',createdBy:'Created by SMRP & Associates LLP, Chartered Accountants',copyright:'© 2026 SMRP & Associates LLP. All rights reserved.',proprietary:'SMRP VerifySuite is a proprietary product of SMRP & Associates LLP. Unauthorised copying, modification, redistribution or removal of this attribution is prohibited.',version:'Version 1.0',officeFooterLines:['S M R P & ASSOCIATES LLP','Chartered Accountants','401, 402, 413-416, Vihav Supremus II, Near Ward No. 11,','Diwalipura, Vadodara – 390007 GJ IN | www.smrp.in | connect@smrp.in','VADODARA | HALOL | MUMBAI']};
export const inr=(n:number|null|undefined)=>n==null?'—':'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
export const num=(n:number|null|undefined)=>n==null?'—':Number(n).toLocaleString('en-IN',{maximumFractionDigits:3});
export async function sha256(s:string){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');}
export const makeSalt=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');
export async function hashPin(pin:string,salt:string){let h=salt+':'+pin;for(let i=0;i<5000;i++)h=await sha256(h);return h;}
export const validUdin=(u:string)=>/^[A-Z0-9]{18}$/.test(u.trim().toUpperCase());
export const normUdin=(u:string)=>u.trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
export function totals(records:Rec[]){const counted=records.filter(r=>r.physicalQty!=null);return{lines:records.length,book:records.reduce((s,r)=>s+(r.bookQty||0),0),physical:counted.reduce((s,r)=>s+(r.physicalQty||0),0),pendingBook:records.filter(r=>r.physicalQty==null).reduce((s,r)=>s+(r.bookQty||0),0),variance:counted.reduce((s,r)=>s+((r.physicalQty||0)-(r.bookQty||0)),0),exceptions:records.filter(r=>isException(r)).length,verified:records.filter(r=>r.physicalQty!=null||['found','verified'].includes(r.status)).length,bookValue:records.reduce((s,r)=>s+(r.bookValue||0),0)};}
export const isException=(r:Rec)=>['not_found','shortage','excess','damaged','expired','obsolete','location_mismatch'].includes(r.status)||(r.physicalQty!=null&&r.physicalQty!==r.bookQty);
export function groupBy(records:Rec[],key:(r:Rec)=>string){const m=new Map<string,Rec[]>();records.forEach(r=>{const k=key(r)||'—';m.set(k,[...(m.get(k)||[]),r]);});return [...m.entries()].map(([k,rs])=>({key:k,...totals(rs)}));}

/* ---- v8 approved report format: variance quantity AND amount ----
 * Pending is NOT shortage. Identity for every total/group:
 *   Book = Physical (counted lines only) + Shortage - Excess + Pending
 * Valuation: Fixed Assets = WDV per unit (register WDV / book qty);
 * Inventory = book rate per unit (rate, else book value / book qty).
 * Excess not in books (book qty 0 / isExcess) has no register unit value:
 * a management-estimated unit value entered in Rate is used if present,
 * otherwise the amount is "value to be ascertained" (qty shown, amount
 * excluded from amount totals and counted in unvaluedExcess*). */
export const REPORT_FORMAT_VERSION='v8';
export interface VarianceLine{pending:boolean;physicalQty:number|null;pendingQty:number;
 shortageQty:number;excessQty:number;netQty:number|null;unitValue:number|null;
 shortageAmount:number|null;excessAmount:number|null;netAmount:number|null;
 valueToBeAscertained:boolean}
export function unitValueOf(r:Rec,module:ModuleKind):number|null{
 const notInBooks=r.isExcess||!(r.bookQty>0);
 if(notInBooks)return r.rate!=null&&r.rate>0?r.rate:null; // management-estimated unit value
 if(module==='inventory'){
  if(r.rate!=null)return r.rate;
  return r.bookValue!=null?r.bookValue/r.bookQty:null;}
 return r.bookValue!=null?r.bookValue/r.bookQty:null;} // WDV per unit
export function varianceLine(r:Rec,module:ModuleKind):VarianceLine{
 const unitValue=unitValueOf(r,module);
 // "Not found" with no count entered is a counted nil, not pending.
 const physicalQty=r.physicalQty!=null?r.physicalQty:(r.status==='not_found'?0:['found','verified','counted'].includes(r.status)?(r.bookQty||0):null);
 if(physicalQty==null)return{pending:true,physicalQty:null,pendingQty:r.bookQty||0,
  shortageQty:0,excessQty:0,netQty:null,unitValue,shortageAmount:null,
  excessAmount:null,netAmount:null,valueToBeAscertained:false};
 const shortageQty=Math.max((r.bookQty||0)-physicalQty,0);
 const excessQty=Math.max(physicalQty-(r.bookQty||0),0);
 const amt=(qty:number)=>qty===0?0:(unitValue==null?null:qty*unitValue);
 const shortageAmount=amt(shortageQty),excessAmount=amt(excessQty);
 const netAmount=(shortageQty>0&&shortageAmount==null)||(excessQty>0&&excessAmount==null)
  ?null:(excessAmount||0)-(shortageAmount||0);
 return{pending:false,physicalQty,pendingQty:0,shortageQty,excessQty,
  netQty:physicalQty-(r.bookQty||0),unitValue,shortageAmount,excessAmount,netAmount,
  valueToBeAscertained:netAmount==null&&(shortageQty>0||excessQty>0)};}
export interface VarianceTotals{lines:number;verified:number;pendingLines:number;
 book:number;physical:number;pendingQty:number;shortageQty:number;excessQty:number;
 netQty:number;grossQty:number;shortageAmount:number;excessAmount:number;
 netAmount:number;grossAmount:number;bookValue:number;exceptions:number;
 unvaluedExcessQty:number;unvaluedExcessLines:number;unvaluedShortageQty:number}
export function varianceTotals(records:Rec[],module:ModuleKind):VarianceTotals{
 const t:VarianceTotals={lines:records.length,verified:0,pendingLines:0,book:0,physical:0,
  pendingQty:0,shortageQty:0,excessQty:0,netQty:0,grossQty:0,shortageAmount:0,
  excessAmount:0,netAmount:0,grossAmount:0,bookValue:0,exceptions:0,
  unvaluedExcessQty:0,unvaluedExcessLines:0,unvaluedShortageQty:0};
 records.forEach(r=>{const v=varianceLine(r,module);
  t.book+=r.bookQty||0;t.bookValue+=r.bookValue||0;
  if(isException(r))t.exceptions++;
  if(v.pending){t.pendingLines++;t.pendingQty+=v.pendingQty;}
  else{t.verified++;t.physical+=v.physicalQty||0;
   t.shortageQty+=v.shortageQty;t.excessQty+=v.excessQty;
   t.shortageAmount+=v.shortageAmount||0;t.excessAmount+=v.excessAmount||0;
   if(v.excessQty>0&&v.excessAmount==null){t.unvaluedExcessQty+=v.excessQty;t.unvaluedExcessLines++;}
   if(v.shortageQty>0&&v.shortageAmount==null)t.unvaluedShortageQty+=v.shortageQty;}});
 t.netQty=t.excessQty-t.shortageQty;t.grossQty=t.shortageQty+t.excessQty;
 t.netAmount=t.excessAmount-t.shortageAmount;
 t.grossAmount=t.shortageAmount+t.excessAmount;return t;}
export function groupVariance(records:Rec[],module:ModuleKind,key:(r:Rec)=>string){
 const m=new Map<string,Rec[]>();records.forEach(r=>{const k=key(r)||'—';
  m.set(k,[...(m.get(k)||[]),r]);});
 return[...m.entries()].map(([k,rs])=>({key:k,...varianceTotals(rs,module)}));}
export const valuationBasisText=(module:ModuleKind)=>module==='fixed'
 ?'Basis of valuation: shortage / excess amount = variance qty × WDV per unit (register WDV ÷ book qty) for register lines. Excess found not in books is valued at the management-estimated unit value where recorded, or shown as qty only with “value to be ascertained”.'
 :'Basis of valuation: shortage / excess amount = variance qty × book rate per unit for stock lines. Excess found not in books is valued at the management-estimated unit value where recorded, or shown as qty only with “value to be ascertained”.';
export const pendingIdentityText=(t:VarianceTotals)=>
 `Pending Qty is shown separately and is not treated as shortage. Book (${num(t.book)}) = Physical (${num(t.physical)}) + Shortage (${num(t.shortageQty)}) − Excess (${num(t.excessQty)}) + Pending (${num(t.pendingQty)}).`;
const STATUS_PROGRESS:[string,string,string][]=[
 ['found','Found','Verified and agreed'],['verified','Found','Verified and agreed'],
 ['counted','Counted','Counted and agreed'],['pending','Pending','Verification pending — not shortage'],
 ['shortage','Shortage','See Exceptions section'],['excess','Excess','Physical > book'],
 ['not_found','Not found','Serious exception'],['damaged','Damaged','Condition exception'],
 ['expired','Expired','Condition exception'],['obsolete','Obsolete','Condition exception'],
 ['location_mismatch','Location mismatch','Record correction required'],
 ['mismatch','Mismatch','Record correction required'],['recount_required','Recount required','Recount pending']];
/** Verification-progress rows (status, lines, % of lines, remarks), v8 order. */
export function statusProgress(records:Rec[]){
 const counts=new Map<string,number>();const remarks=new Map<string,string>();
 records.forEach(r=>{const row=STATUS_PROGRESS.find(([s])=>s===r.status);
  const label=row?row[1]:(r.status||'Pending').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
  counts.set(label,(counts.get(label)||0)+1);
  if(!remarks.has(label))remarks.set(label,row?row[2]:'');});
 const order=['Found','Counted','Pending','Shortage','Excess','Not found','Damaged','Expired','Obsolete','Location mismatch','Mismatch','Recount required'];
 return[...counts.entries()]
  .sort((a,b)=>(order.indexOf(a[0])<0?99:order.indexOf(a[0]))-(order.indexOf(b[0])<0?99:order.indexOf(b[0])))
  .map(([status,lines])=>({status,lines,
   percent:records.length?lines/records.length*100:0,remarks:remarks.get(status)||''}));}

export async function trySign(state:AppState,engId:string,pin:string,udin:string):Promise<{ok:boolean;error?:string;state:AppState}>{
 const eng=state.engagements.find(e=>e.id===engId);if(!eng)return{ok:false,error:'Engagement not found',state};
 const partner=state.partners.find(p=>p.id===eng.signing.partnerId);
 if(!partner)return{ok:false,error:'Select signing partner first',state};
 if(partner.isDummy&&!eng.isDummy)return{ok:false,error:'Dummy partner cannot sign a real engagement',state};
 if(!validUdin(udin))return{ok:false,error:'UDIN must be exactly 18 alphanumeric characters',state};
 if(partner.lockedUntil&&new Date(partner.lockedUntil)>new Date())return{ok:false,error:'Signing locked after failed PIN attempts. Try later.',state};
 const hash=await hashPin(pin,partner.pinSalt);
 const audit=(action:string,detail:string)=>({id:Math.random().toString(36).slice(2),at:new Date().toISOString(),actor:partner.name,action,detail,engagementId:engId});
 if(hash!==partner.pinHash){const failed=partner.failed+1;const locked=failed>=5?new Date(Date.now()+15*60000).toISOString():partner.lockedUntil;
  return{ok:false,error:failed>=5?'Wrong PIN. Signing locked for 15 minutes.':'Wrong PIN. Only the selected signing partner can sign.',state:{...state,partners:state.partners.map(p=>p.id===partner.id?{...p,failed,lockedUntil:locked}:p),audit:[audit('sign_failed',`Failed PIN attempt ${failed} (PIN not recorded)`),...state.audit]}};}
 const records=state.records.filter(r=>r.engagementId===engId);
 const signedEng={...eng,signing:{...eng.signing,udin:normUdin(udin),status:'signed' as const,signedAt:new Date().toISOString(),snapshotHash:''}};
 signedEng.signing.snapshotHash=snapshotHash(signedEng,records,snapshotExtrasFor(state,engId));
 return{ok:true,state:{...state,partners:state.partners.map(p=>p.id===partner.id?{...p,failed:0,lockedUntil:undefined}:p),engagements:state.engagements.map(e=>e.id===engId?signedEng:e),audit:[audit('signed',`Signed with UDIN ${normUdin(udin)} at ${eng.signing.place} on ${eng.signing.date}`),...state.audit]}};
}
export function invalidateIfChanged(state:AppState,engId:string):AppState{const eng=state.engagements.find(e=>e.id===engId);if(!eng||eng.signing.status!=='signed')return state;const h=snapshotHash(eng,state.records.filter(r=>r.engagementId===engId),snapshotExtrasFor(state,engId));if(h===eng.signing.snapshotHash)return state;return{...state,engagements:state.engagements.map(e=>e.id===engId?{...e,signing:{...e.signing,status:'changed_after_signing'}}:e),confirmations:state.confirmations.map(c=>c.engagementId===engId?{...c,changedAfter:true}:c),audit:[{id:Math.random().toString(36).slice(2),at:new Date().toISOString(),actor:'system',action:'signing_invalidated',detail:'Changed after partner signing — partner must sign again',engagementId:engId},...state.audit]};}
export const activePartners=(ps:Partner[])=>ps.filter(p=>p.active);

export type ShareKind='pdf'|'excel'|'word'|'backup';
const periodSuffix=(period?:string)=>{const phrase=sharePeriodPhrase(period);return phrase?' '+phrase:'';};
export const shareText=(kind:ShareKind,company:string,period?:string)=>kind==='excel'?`Please find attached the physical verification variance report for ${company}${periodSuffix(period)}.`:
 kind==='word'?`Please find attached the editable Word physical verification report for ${company}${periodSuffix(period)}.`:
 kind==='backup'?`Please find attached the physical verification backup for ${company}${periodSuffix(period)}.`:
 `Please find attached the physical verification report for ${company}${periodSuffix(period)}.`;
export const shareSubject=(kind:ShareKind,company:string,period?:string)=>`${kind==='excel'?'Physical verification variance report':kind==='word'?'Physical verification report (Word)':kind==='backup'?'Physical verification backup':'Physical verification report'} — ${company}${sharePeriodPhrase(period)?' — '+sharePeriodPhrase(period):''}`;
export const emailBody=(kind:ShareKind,company:string,period?:string)=>`Dear Sir/Madam,\n\n${shareText(kind,company,period)}\n\nRegards,\n${BRAND.firm}`;
export const summaryOnlyText=(company:string,period?:string)=>`Physical verification report for ${company}${periodSuffix(period)}.`;
/** Invalidate every signed engagement whose snapshot changed (e.g. report
 *  template wording edited for a module). */
export function invalidateAllIfChanged(state:AppState):AppState{
 let next=state;
 for(const e of state.engagements)next=invalidateIfChanged(next,e.id);
 return next;}
