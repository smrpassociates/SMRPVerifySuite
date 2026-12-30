// Import Completed Verification: a completed Excel/CSV sheet, or a paper
// sheet (photo/PDF) via OCR, is staged for review first. Nothing is applied
// to the register until a reviewer accepts rows and confirms the batch.
import type {AppState,CompletedImportBatch,CompletedImportRow,Engagement,Rec} from '../types';
import {uid} from '../types';
import {norm,parseNumber} from './importer';

export const COMPLETED_FIELDS=['code','name','serial','batch','physicalQty','status','location','warehouse','remarks','verifier','verifiedDate','tagging'] as const;
export type CompletedField=typeof COMPLETED_FIELDS[number];
const SYNONYMS:Record<CompletedField,string[]> = {
 code:['asset code','item code','code','asset no','asset number','tag no','tag number'],
 name:['asset name','item name','name','description','particulars'],
 serial:['serial','serial no','serial number','s no'],
 batch:['batch','batch no','lot','lot no'],
 physicalQty:['physical qty','physical quantity','physical count','qty found','quantity found','counted qty','actual qty','physical'],
 status:['status','verification status','physically verified','verified','found','condition','result'],
 location:['location','actual location','found at','place'],
 warehouse:['warehouse','store','godown'],
 remarks:['remarks','remark','comments','observation','observations','notes'],
 verifier:['verifier','verified by','checked by','counted by'],
 verifiedDate:['verified date','verification date','date verified','count date','date'],
 tagging:['tagging','tagging done','tagged','tag done']};
export function autoMapCompleted(headers:string[]):Record<string,string>{
 const map:Record<string,string>={};
 headers.forEach(h=>{const n=norm(h);
  for(const f of COMPLETED_FIELDS){if(!Object.values(map).includes(f)&&SYNONYMS[f].some(s=>norm(s)===n||n.includes(norm(s)))){map[h]=f;break;}}});
 return map;}
export function normalizeCompletedStatus(raw:string,physicalQty:number|null,bookQty?:number):string{
 const s=norm(raw);
 if(['found','verified','yes','y','ok','present','counted','available'].includes(s))return physicalQty!=null&&bookQty!=null&&physicalQty<bookQty?'shortage':physicalQty!=null&&bookQty!=null&&physicalQty>bookQty?'excess':'found';
 if(s.includes('not found')||s==='no'||s==='missing'||s==='absent')return'not_found';
 if(s.includes('short'))return'shortage';if(s.includes('excess')||s.includes('extra'))return'excess';
 if(s.includes('damage'))return'damaged';if(s.includes('expir'))return'expired';
 if(s.includes('obsolete')||s.includes('slow'))return'obsolete';
 if(s.includes('mismatch')||s.includes('different location'))return'location_mismatch';
 if(s)return s.replace(/\s+/g,'_');
 return physicalQty!=null?'found':'pending';}
const truthy=(v:string)=>['yes','y','true','done','tagged','1'].includes(norm(v));
export function matchCompletedRow(row:Pick<CompletedImportRow,'code'|'name'|'serial'|'batch'>,records:Rec[]){
 let candidates=records.filter(r=>
  (row.serial&&norm(r.serial)===norm(row.serial))||
  (row.code&&norm(r.code)===norm(row.code)&&(!row.batch||norm(r.batch)===norm(row.batch)))||
  (row.code&&norm(r.code)===norm(row.code)&&row.name&&norm(r.name)===norm(row.name)));
 if(!candidates.length&&row.name)candidates=records.filter(r=>norm(r.name)===norm(row.name));
 const reasons:string[]=[];let confidence=0;
 if(candidates.length===1){confidence=row.serial?98:row.code&&row.name?95:row.code?88:72;}
 else if(candidates.length>1){confidence=45;reasons.push(candidates.length+' register records match — choose the exact record');}
 else reasons.push('No matching register record');
 if(!row.code&&!row.serial&&!row.name)reasons.push('No code, serial or name read');
 return{candidates:candidates.map(r=>r.id),matchedRecordId:candidates.length===1?candidates[0].id:'',confidence,reasons};}
export function rowsFromSheet(headers:string[],data:Record<string,unknown>[],mapping:Record<string,string>,records:Rec[],ocr=false):CompletedImportRow[]{
 return data.filter(d=>Object.values(d).some(v=>String(v??'').trim())).map((d,i)=>{
  const raw:Record<string,string>={};headers.forEach(h=>raw[h]=String(d[h]??'').trim());
  const get=(f:CompletedField)=>{const h=headers.find(x=>mapping[x]===f);return h?raw[h]:'';};
  const physicalQty=parseNumber(get('physicalQty'));
  const base={code:get('code'),name:get('name'),serial:get('serial'),batch:get('batch')};
  const m=matchCompletedRow(base,records);const matched=records.find(r=>r.id===m.matchedRecordId);
  const reasons=[...m.reasons];
  if(physicalQty==null&&!get('status'))reasons.push('Physical quantity/status not read');
  if(ocr)reasons.push('OCR row — verify handwriting against source');
  const confidence=Math.max(0,Math.min(100,m.confidence-(ocr?18:0)-(physicalQty==null&&!get('status')?15:0)));
  return{id:uid(),sourceRow:i+2,raw,...base,physicalQty,
   status:normalizeCompletedStatus(get('status'),physicalQty,matched?.bookQty),
   location:get('location'),warehouse:get('warehouse'),remarks:get('remarks'),verifier:get('verifier'),
   verifiedDate:get('verifiedDate'),tagging:get('tagging')?truthy(get('tagging')):null,
   matchedRecordId:m.matchedRecordId,matchCandidates:m.candidates,confidence,
   uncertain:confidence<85||reasons.length>0,uncertaintyReasons:reasons,decision:'pending' as const};});}
/** Best-effort OCR text parser: one record per line, tab/comma/2+space separated.
 *  Handwriting OCR is imperfect — every parsed row stays uncertain for review. */
export function rowsFromOcrText(text:string,records:Rec[]):CompletedImportRow[]{
 const lines=text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
 if(!lines.length)return[];
 const split=(l:string)=>l.split(/\t|,| {2,}/).map(x=>x.trim());
 const first=split(lines[0]);const headers=first.length>1?first:['code','status'];
 const hasHeader=headers.filter(h=>COMPLETED_FIELDS.some(f=>SYNONYMS[f].some(s=>norm(s)===norm(h)))).length>=2;
 const useHeaders=hasHeader?headers:['code','name','physicalQty','status','location','remarks'];
 const data=(hasHeader?lines.slice(1):lines).map(l=>{const cells=split(l);const o:Record<string,unknown>={};
  useHeaders.forEach((h,i)=>o[h]=cells[i]??'');return o;});
 const mapping=hasHeader?autoMapCompleted(useHeaders):Object.fromEntries(useHeaders.map(h=>[h,h]));
 return rowsFromSheet(useHeaders,data,mapping,records,true);}
export interface OcrResult{text:string;confidence?:number}
/** OCR hook: set VITE_OCR_ENDPOINT to a firm-controlled OCR service that
 *  accepts multipart file upload and returns {text,confidence}. Without it,
 *  paper/PDF batches stay queued for manual entry / pasted OCR text. */
export async function runOcrHook(file:File):Promise<OcrResult|null>{
 const endpoint=(import.meta as unknown as {env?:Record<string,string>}).env?.VITE_OCR_ENDPOINT;
 if(!endpoint)return null;
 const body=new FormData();body.append('file',file);
 const res=await fetch(endpoint,{method:'POST',body});
 if(!res.ok)throw new Error('OCR service failed ('+res.status+')');
 const data=await res.json() as {text?:string;confidence?:number};
 return{text:String(data.text||''),confidence:data.confidence};}
export function applyCompletedImport(state:AppState,batchId:string,actor:string,note=''):AppState{
 const batch=(state.completedImports||[]).find(b=>b.id===batchId);
 if(!batch||batch.status==='applied')return state;
 const accepted=batch.rows.filter(r=>r.decision==='accepted'&&r.matchedRecordId);
 const now=new Date().toISOString();
 const records=state.records.map(rec=>{
  const row=accepted.find(r=>r.matchedRecordId===rec.id);if(!row)return rec;
  const counted=rec.physicalQty!=null||['found','verified','counted'].includes(rec.status);
  return{...rec,physicalQty:row.physicalQty??rec.physicalQty,status:row.status||rec.status,
   location:row.location||rec.location,warehouse:row.warehouse||rec.warehouse,
   remarks:row.remarks||rec.remarks,tagging:row.tagging??rec.tagging,
   assigned:row.verifier||rec.assigned,
   history:[...rec.history,{at:now,actor,detail:`Completed-verification import applied (${batch.fileName}, source row ${row.sourceRow}, confidence ${row.confidence}%)`,
    reason:counted?'Imported completed verification superseded earlier entry — reviewer confirmed':undefined}]};});
 return{...state,records,
  completedImports:state.completedImports.map(b=>b.id===batchId?{...b,status:'applied' as const,appliedAt:now,appliedBy:actor,applyNote:note}:b),
  audit:[{id:uid(),at:now,actor,action:'completed_import_applied',
   detail:`${batch.fileName}: ${accepted.length} accepted row(s) applied, ${batch.rows.filter(r=>r.decision==='rejected').length} rejected, source retained`,engagementId:batch.engagementId},...state.audit]};}
export function newCompletedBatch(eng:Engagement,partial:Partial<CompletedImportBatch>&Pick<CompletedImportBatch,'sourceKind'|'fileName'>,actor:string):CompletedImportBatch{
 return{id:uid(),engagementId:eng.id,fileType:'',fileSize:0,status:'review',ocrStatus:'not_required',mapping:{},rows:[],
  createdAt:new Date().toISOString(),createdBy:actor,...partial};}
