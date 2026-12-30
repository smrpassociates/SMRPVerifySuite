import type {ModuleKind,Rec} from '../types';import {uid} from '../types';
export const FIELDS=['code','name','category','location','warehouse','uom','batch','serial','expiry','bookQty','physicalQty','rate','bookValue','status','tagging','custom','ignore'] as const;
export type Field=typeof FIELDS[number];
export const FIELD_LABELS:Record<Field,string>={code:'Asset/Item Code',name:'Asset/Item Name',category:'Block/Category',location:'Location',warehouse:'Warehouse/Rack/Bin',uom:'Unit of Measurement (any)',batch:'Batch/Lot',serial:'Serial No.',expiry:'Expiry Date',bookQty:'Book Qty/Count',physicalQty:'Physical Qty/Count',rate:'Rate',bookValue:'Book Value/WDV/Cost',status:'Verified/Status',tagging:'Tagging Done',custom:'Keep as client/custom column',ignore:'Ignore'};
const SYN:Record<string,string[]>={code:['asset code','item code','code','asset id','item id','tag no','sku'],name:['name of asset','asset name','item name','description','particulars','item','asset'],category:['block of asset','block','category','asset class','class','group'],location:['location','site','branch','plant','place'],warehouse:['warehouse','rack','bin','godown','store location'],uom:['uom','unit of measurement','unit','units','measure'],batch:['batch','lot','batch no','lot no'],serial:['serial','serial no','serial number'],expiry:['expiry','expiry date','exp date'],bookQty:['book qty','qty as per books','book quantity','quantity','qty','book count','count as per books','closing qty','stock qty'],physicalQty:['physical qty','physical quantity','physical count','count as per physical','verified qty'],rate:['rate','price','unit rate'],bookValue:['wdv','book value','cost of asset','cost','gross block','value','amount','closing value'],status:['physically verified','verified','status','verification status'],tagging:['tagging done','tagged','tagging']};
export const norm=(s:unknown)=>String(s??'').toLowerCase().replace(/\(.*?\)/g,' ').replace(/[^a-z0-9]+/g,' ').trim();
function score(cell:unknown){const n=norm(cell);let b=0;for(const syns of Object.values(SYN))for(const s of syns){if(n===s)b=Math.max(b,10);else if(n.startsWith(s)||s.startsWith(n))b=Math.max(b,7);else if(n.includes(s))b=Math.max(b,5);}return b;}
export function detectHeaderRow(m:unknown[][]){let bi=0,bs=-1;for(let i=0;i<Math.min(m.length,30);i++){const row=m[i]||[];const cells=row.filter(c=>String(c??'').trim());if(cells.length<2)continue;const s=row.reduce<number>((a,c)=>a+score(c),0)+Math.min(cells.length,12);if(s>bs){bs=s;bi=i;}}return bi;}
export function autoMap(headers:string[]):Field[]{const used=new Set<Field>();return headers.map(h=>{const n=norm(h);let best:Field='custom',bs=0;(Object.entries(SYN) as [Field,string[]][]).forEach(([f,syns])=>{if(used.has(f))return;for(const s of syns){let sc=n===s?10:n.startsWith(s)?8:n.includes(s)?6:0;if(sc>bs){bs=sc;best=f;}}});if(bs>=6){used.add(best);return best;}return'custom';});}
export const parseNumber=(v:unknown):number|null=>{if(v==null||v==='')return null;if(typeof v==='number')return Number.isFinite(v)?v:null;const n=Number(String(v).replace(/[₹,\s]/g,'').replace(/^\((.*)\)$/,'-$1'));return Number.isFinite(n)?n:null;};
export const isTotalRow=(row:unknown[])=>row.some(c=>/^(grand\s*)?(total|subtotal|sub total)\b/i.test(String(c??'').trim()));
export function rowsToRecords(matrix:unknown[][],headerIdx:number,mapping:Field[],engagementId:string,_module:ModuleKind):Rec[]{const headers=(matrix[headerIdx]||[]).map((h,i)=>String(h??'').trim()||`Column ${i+1}`);const out:Rec[]=[];
 for(let r=headerIdx+1;r<matrix.length;r++){const row=matrix[r]||[];if(row.every(c=>String(c??'').trim()==='')||isTotalRow(row))continue;
  const rec:Rec={id:uid(),engagementId,code:'',name:'',category:'',location:'',warehouse:'',uom:_module==='inventory'?'':'Nos',batch:'',serial:'',expiry:'',bookQty:1,physicalQty:null,rate:null,bookValue:null,status:'pending',tagging:false,assigned:'',remarks:'',managementResponse:'',clientBarcode:'',qrId:'SMRP-'+uid().slice(0,8).toUpperCase(),custom:{},photos:[],history:[],selectedForVerification:true,selectionReason:'100% verification'};
  let identity=false;mapping.forEach((f,i)=>{const v=row[i];if(v==null||String(v).trim()==='')return;if(f==='ignore')return;if(f==='custom'){rec.custom[headers[i]]=String(v);return;}
   if(f==='bookQty')rec.bookQty=parseNumber(v)??1;else if(f==='physicalQty')rec.physicalQty=parseNumber(v);else if(f==='rate')rec.rate=parseNumber(v);else if(f==='bookValue')rec.bookValue=parseNumber(v);
   else if(f==='tagging')rec.tagging=/^(y|yes|true|done|1)$/i.test(String(v).trim());
   else if(f==='status'){const s=norm(v);rec.status=/not found|missing/.test(s)?'not_found':/damag/.test(s)?'damaged':/short/.test(s)?'shortage':/excess/.test(s)?'excess':/expir/.test(s)?'expired':/^(y|yes|found|verified|true|1)$/.test(s)?'found':'pending';if(rec.status==='found'&&rec.physicalQty==null)rec.physicalQty=rec.bookQty;}
   else (rec as unknown as Record<string,unknown>)[f]=String(v).trim();
   if(f==='code'||f==='name')identity=true;});
  if(!identity&&rec.bookValue==null)continue;if(rec.bookValue==null&&rec.rate!=null)rec.bookValue=rec.rate*rec.bookQty;out.push(rec);}return out;}
export function reconcile(records:Rec[]){return{count:records.length,bookQty:records.reduce((s,r)=>s+r.bookQty,0),bookValue:records.reduce((s,r)=>s+(r.bookValue||0),0),customColumns:[...new Set(records.flatMap(r=>Object.keys(r.custom)))],uoms:[...new Set(records.map(r=>r.uom).filter(Boolean))],duplicateCodes:Object.entries(records.reduce<Record<string,number>>((m,r)=>{if(r.code)m[r.code]=(m[r.code]||0)+1;return m;},{})).filter(([,n])=>n>1)};}

/* ---- Duplicate warnings + large-register safeguards ---- */
export const IMPORT_WARN_ROWS=2000;   // warn + confirm above this
export const IMPORT_MAX_ROWS=10000;   // hard cap per import (split the register)
export const VERIFY_PAGE_SIZE=50;     // Verify tab pagination
export const REPORT_ANNEXURE_CAP=1000; // rows printed in PDF/Word annexures (full data in Excel)
export function importSizeAssessment(count:number):{level:'ok'|'warn'|'block';message:string}{
 if(count>IMPORT_MAX_ROWS)return{level:'block',message:`${count.toLocaleString('en-IN')} rows exceeds the ${IMPORT_MAX_ROWS.toLocaleString('en-IN')}-row import cap. Split the register (e.g. by location/warehouse) and import in parts, or contact the firm admin.`};
 if(count>IMPORT_WARN_ROWS)return{level:'warn',message:`Large register: ${count.toLocaleString('en-IN')} rows. Import, reports and offline storage may be slow on phones. Verify list is paginated (${VERIFY_PAGE_SIZE}/page); PDF/Word annexures print at most ${REPORT_ANNEXURE_CAP.toLocaleString('en-IN')} rows (Excel contains all rows).`};
 return{level:'ok',message:''};}
export interface DuplicateWarning{kind:string;key:string;count:number;message:string;severity:'warn'|'info'}
/** Duplicate warnings shown BEFORE import: duplicate codes, serials, client
 *  barcodes, exact duplicate lines, and codes already in the engagement.
 *  Duplicates are kept as separate lines (never silently merged). */
export function analyzeDuplicates(records:Rec[],existing:Rec[]=[]):DuplicateWarning[]{
 const warnings:DuplicateWarning[]=[];
 const dup=(kind:string,label:string,keyOf:(r:Rec)=>string)=>{
  const m=new Map<string,number>();
  records.forEach(r=>{const k=keyOf(r).trim().toLowerCase();if(k)m.set(k,(m.get(k)||0)+1);});
  [...m.entries()].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,20)
   .forEach(([k,n])=>warnings.push({kind,key:k,count:n,severity:'warn',
    message:`Duplicate ${label} “${k}” appears ${n} times — lines will be kept separate; confirm this is intended (e.g. same code at different locations).`}));};
 dup('code','code',r=>r.code);
 dup('serial','serial number',r=>r.serial);
 dup('barcode','client barcode',r=>r.clientBarcode);
 dup('exact','exact line (code+name+location/warehouse+book qty)',
  r=>[r.code,r.name,r.location||r.warehouse,r.bookQty].join('|'));
 const existingCodes=new Set(existing.map(r=>r.code.trim().toLowerCase()).filter(Boolean));
 const overlap=[...new Set(records.map(r=>r.code.trim().toLowerCase()).filter(c=>c&&existingCodes.has(c)))];
 if(overlap.length)warnings.push({kind:'existing_code',key:overlap.slice(0,10).join(', '),
  count:overlap.length,severity:'info',
  message:`${overlap.length} imported code(s) already exist in this engagement (${overlap.slice(0,10).join(', ')}${overlap.length>10?'…':''}). Import replaces the engagement records.`});
 const blankCodes=records.filter(r=>!r.code.trim()).length;
 if(blankCodes)warnings.push({kind:'blank_code',key:'',count:blankCodes,severity:'info',
  message:`${blankCodes} line(s) have no code — QR/barcode lookup will rely on name/serial.`});
 return warnings;}
