// Report graphical dashboard — ONE chart-spec builder shared by on-screen
// (SVG), PDF, Word and Excel (PNG chart images + chart-data sheet).
//
// Draft vs final is determined ONLY by partner signing status:
//   * Draft (unsigned): EXACTLY 3 graphs — status donut, book vs physical by
//     category, exceptions. No partner signature anywhere in a draft.
//   * Final (partner-signed): only the 4 important graphs — verification
//     status, category book-vs-physical, location/warehouse book-vs-physical
//     and exceptions by type. Everything else is shown as analysis tables.
import type {AppState,Engagement,Rec} from '../types';
import {groupBy,isException,totals} from './core';
import {samplingCoverage} from './features';

export interface ChartSeries{name:string;values:number[];color:string}
export interface ChartSpec{id:string;title:string;kind:'donut'|'groupedBar'|'bar'|'progress';
 labels:string[];series:ChartSeries[];unit?:string;note?:string}
export const DRAFT_CHART_IDS=['status','category_book_physical','exceptions'];
export const FINAL_CHART_IDS=['status','category_book_physical','location_book_physical','exceptions'];
export const isFinalReport=(eng:Engagement)=>eng.signing.status==='signed';
const PALETTE=['#434242','#E00320','#FF6600','#5B5B5B','#137333','#1A73E8','#7B1FA2','#00838F','#AD1457','#6D4C00'];
const MAX_LABELS=8;
/** Cap a label list at MAX_LABELS, aggregating the tail into "Other". */
function capLabels(labels:string[],seriesValues:number[][]):{labels:string[];values:number[][]}{
 if(labels.length<=MAX_LABELS)return{labels,values:seriesValues};
 const keep=MAX_LABELS-1;
 return{labels:[...labels.slice(0,keep),'Other'],
  values:seriesValues.map(vs=>[...vs.slice(0,keep),vs.slice(keep).reduce((s,v)=>s+v,0)])};}
const STATUS_LABELS:Record<string,string>={pending:'Pending',found:'Found / verified',verified:'Found / verified',
 counted:'Counted',not_found:'Not found',shortage:'Shortage',excess:'Excess',damaged:'Damaged',
 expired:'Expired',obsolete:'Obsolete',location_mismatch:'Location mismatch',mismatch:'Mismatch',recount_required:'Recount required'};
function exceptionKind(r:Rec):string{
 if(r.status&&STATUS_LABELS[r.status]&&r.status!=='pending'&&r.status!=='found'&&r.status!=='verified'&&r.status!=='counted')return STATUS_LABELS[r.status];
 if(r.physicalQty!=null&&r.physicalQty<r.bookQty)return'Shortage';
 if(r.physicalQty!=null&&r.physicalQty>r.bookQty)return'Excess';
 return'Other exception';}
function countBy(records:Rec[],key:(r:Rec)=>string):{labels:string[];values:number[]}{
 const m=new Map<string,number>();
 records.forEach(r=>{const k=key(r)||'—';m.set(k,(m.get(k)||0)+1);});
 const entries=[...m.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 const capped=capLabels(entries.map(e=>e[0]),[entries.map(e=>e[1])]);
 return{labels:capped.labels,values:capped.values[0]};}

export function buildReportCharts(state:AppState,eng:Engagement,records:Rec[]):ChartSpec[]{
 const signed=isFinalReport(eng);
 const locLabel=eng.module==='fixed'?'Location':'Warehouse';
 const locKey=(r:Rec)=>eng.module==='fixed'?r.location:r.warehouse;
 const t=totals(records);
 // --- the 3 draft graphs (also part of the final dashboard) ---
 const status=countBy(records,r=>STATUS_LABELS[r.status]||r.status||'Pending');
 const statusChart:ChartSpec={id:'status',title:'Verification Status',kind:'donut',
  labels:status.labels.length?status.labels:['No records'],
  series:[{name:'Lines',values:status.values.length?status.values:[0],color:PALETTE[0]}],
  note:`${t.verified} of ${t.lines} line(s) verified/counted.`};
 const catGroups=groupBy(records,r=>r.category).sort((a,b)=>b.book-a.book);
 const catCapped=capLabels(catGroups.map(g=>g.key),[catGroups.map(g=>g.book),catGroups.map(g=>g.physical)]);
 const categoryChart:ChartSpec={id:'category_book_physical',title:'Book vs Physical by Category',kind:'groupedBar',
  labels:catCapped.labels.length?catCapped.labels:['No records'],
  series:[{name:'Book',values:catCapped.values[0].length?catCapped.values[0]:[0],color:'#434242'},
          {name:'Physical',values:catCapped.values[1].length?catCapped.values[1]:[0],color:'#FF6600'}],
  note:'Physical = counted lines only; pending book qty '+t.pendingBook+'.'};
 const excRecords=records.filter(isException);
 const exc=countBy(excRecords,exceptionKind);
 const exceptionsChart:ChartSpec={id:'exceptions',title:'Exceptions by Type',kind:'bar',
  labels:exc.labels.length?exc.labels:['No exceptions'],
  series:[{name:'Exception lines',values:exc.values.length?exc.values:[0],color:'#E00320'}],
  note:excRecords.length?`${excRecords.length} exception line(s).`:'No exceptions recorded.'};
 if(!signed)return[statusChart,categoryChart,exceptionsChart];
 // --- final-only graphical dashboard ---
 const pendingLines=records.filter(r=>r.physicalQty==null).length;
 const locGroups=groupBy(records,locKey).sort((a,b)=>b.book-a.book);
 const locCapped=capLabels(locGroups.map(g=>g.key),[locGroups.map(g=>g.book),locGroups.map(g=>g.physical)]);
 const locationChart:ChartSpec={id:'location_book_physical',title:`Book vs Physical by ${locLabel}`,kind:'groupedBar',
  labels:locCapped.labels.length?locCapped.labels:['No records'],
  series:[{name:'Book',values:locCapped.values[0].length?locCapped.values[0]:[0],color:'#434242'},
          {name:'Physical',values:locCapped.values[1].length?locCapped.values[1]:[0],color:'#FF6600'}]};
 let shortageQty=0,excessQty=0,shortageLines=0,excessLines=0;
 records.forEach(r=>{if(r.physicalQty==null)return;const d=r.physicalQty-r.bookQty;
  if(d<0){shortageQty+=-d;shortageLines++;}else if(d>0){excessQty+=d;excessLines++;}});
 const shortageChart:ChartSpec={id:'shortage_excess',title:'Shortage & Excess',kind:'bar',
  labels:['Shortage qty','Excess qty','Shortage lines','Excess lines'],
  series:[{name:'Qty / lines',values:[round2(shortageQty),round2(excessQty),shortageLines,excessLines],color:'#E00320'}],
  note:'Quantities are as recorded per line/UOM; see variance annexure for UOM-wise detail.'};
 const cov=samplingCoverage(records);
 const samplingChart:ChartSpec={id:'sampling_coverage',title:'Sampling Coverage',kind:'bar',unit:'%',
  labels:['Selected lines %','Selected value %'],
  series:[{name:'Coverage %',values:[round2(cov.linePercent),round2(cov.valuePercent)],color:'#137333'}],
  note:`${eng.sampling?.mode==='sample'?'Sample':'100% verification'} — selected ${cov.selectedLines} of ${cov.totalLines} line(s).`};
 const progressGroups=locGroups.map(g=>({key:g.key,pct:g.lines?round2(g.verified/g.lines*100):0,verified:g.verified,lines:g.lines}))
  .sort((a,b)=>a.pct-b.pct);
 const progCapped=progressGroups.slice(0,MAX_LABELS);
 const progressChart:ChartSpec={id:'location_progress',title:`${locLabel} Progress (% verified)`,kind:'progress',unit:'%',
  labels:progCapped.length?progCapped.map(g=>g.key):['No records'],
  series:[{name:'% verified',values:progCapped.length?progCapped.map(g=>g.pct):[0],color:'#1A73E8'}],
  note:progCapped.map(g=>`${g.key}: ${g.verified}/${g.lines}`).join(' · ')};
 const withPhoto=records.filter(r=>(r.photos||[]).length>0).length;
 const excWithPhoto=excRecords.filter(r=>(r.photos||[]).length>0).length;
 const photoChart:ChartSpec={id:'photo_coverage',title:'Photo Coverage',kind:'bar',
  labels:['Lines with photo','Lines without photo','Exceptions with photo','Exceptions without photo'],
  series:[{name:'Lines',values:[withPhoto,records.length-withPhoto,excWithPhoto,excRecords.length-excWithPhoto],color:'#00838F'}],
  note:`Photo policy: ${eng.photoPolicy.replace(/_/g,' ')} (photos optional unless policy requires).`};
 void shortageChart;void samplingChart;void progressChart;void photoChart;
 return[statusChart,categoryChart,locationChart,exceptionsChart];}
const round2=(n:number)=>Math.round(n*100)/100;
/** Flat rows for Excel chart-data sheet / Word data tables / validation. */
export function chartDataRows(charts:ChartSpec[]):(string|number)[][]{
 const rows:(string|number)[][]=[['Graph','Category / label','Series','Value']];
 charts.forEach(c=>c.labels.forEach((label,i)=>c.series.forEach(s=>rows.push([c.title,label,s.name,s.values[i]??0]))));
 return rows;}

/* ---------------- SVG rendering (on-screen) ---------------- */
const esc=(s:unknown)=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const fmtVal=(v:number,unit?:string)=>`${Number.isInteger(v)?v:v.toFixed(2)}${unit||''}`;
export function renderChartSvg(c:ChartSpec,width=640,height=300):string{
 const W=width,H=height,padL=54,padR=16,padT=34,padB=58;
 const plotW=W-padL-padR,plotH=H-padT-padB;
 let inner=`<text x="${padL}" y="20" font-size="15" font-weight="700" fill="#434242" font-family="Georgia,serif">${esc(c.title)}</text>`;
 const legend=c.series.length>1||c.kind==='donut'
  ?(c.kind==='donut'?c.labels.map((l,i)=>({name:l,color:PALETTE[i%PALETTE.length]})):c.series.map(s=>({name:s.name,color:s.color})))
   .map((s,i)=>`<rect x="${padL+i*150}" y="${H-18}" width="12" height="12" fill="${s.color}"/><text x="${padL+i*150+16}" y="${H-7}" font-size="11" fill="#434242">${esc(trunc(s.name,18))}</text>`).join('')
  :'';
 if(c.kind==='donut'){
  const vals=c.series[0].values;const total=vals.reduce((s,v)=>s+Math.max(0,v),0);
  const cx=padL+plotW/2,cy=padT+plotH/2,R=Math.min(plotW,plotH)/2-8,r=R*0.55;
  if(total<=0){inner+=`<circle cx="${cx}" cy="${cy}" r="${R}" fill="#E8E6E4"/><text x="${cx}" y="${cy}" text-anchor="middle" font-size="13" fill="#5B5B5B">No data</text>`;}
  else{let a0=-Math.PI/2;
   vals.forEach((v,i)=>{const frac=Math.max(0,v)/total;const a1=a0+frac*Math.PI*2;
    if(frac>0){const large=frac>0.5?1:0;
     const p=(rad:number,a:number)=>`${(cx+rad*Math.cos(a)).toFixed(1)},${(cy+rad*Math.sin(a)).toFixed(1)}`;
     inner+=frac>=0.9999
      ?`<circle cx="${cx}" cy="${cy}" r="${R}" fill="${PALETTE[i%PALETTE.length]}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFFFFF"/>`
      :`<path d="M${p(R,a0)} A${R},${R} 0 ${large} 1 ${p(R,a1)} L${p(r,a1)} A${r},${r} 0 ${large} 0 ${p(r,a0)} Z" fill="${PALETTE[i%PALETTE.length]}"/>`;
     const mid=(a0+a1)/2;const lx=cx+(R+2)*Math.cos(mid),ly=cy+(R+2)*Math.sin(mid);
     if(frac>0.04)inner+=`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#434242">${esc(fmtVal(v))}</text>`;}
    a0=a1;});
   inner+=`<text x="${cx}" y="${cy+4}" text-anchor="middle" font-size="14" font-weight="700" fill="#434242">${esc(fmtVal(total))}</text>`;}
 }else if(c.kind==='progress'){
  const vals=c.series[0].values;const rowH=plotH/Math.max(1,c.labels.length);
  c.labels.forEach((label,i)=>{const y=padT+i*rowH+4;const bh=Math.min(22,rowH-10);
   const w=Math.max(0,Math.min(100,vals[i]||0))/100*(plotW-150);
   inner+=`<text x="${padL}" y="${y+bh-4}" font-size="11" fill="#434242">${esc(trunc(label,20))}</text>`
    +`<rect x="${padL+150}" y="${y}" width="${plotW-150}" height="${bh}" fill="#E8E6E4"/>`
    +`<rect x="${padL+150}" y="${y}" width="${w.toFixed(1)}" height="${bh}" fill="${c.series[0].color}"/>`
    +`<text x="${padL+154+w}" y="${y+bh-4}" font-size="11" font-weight="700" fill="#434242">${esc(fmtVal(vals[i]||0,c.unit))}</text>`;});
 }else{
  const maxV=Math.max(1,...c.series.flatMap(s=>s.values.map(v=>Math.abs(v))));
  const groupW=plotW/Math.max(1,c.labels.length);
  const barW=Math.min(46,(groupW*0.72)/c.series.length);
  inner+=`<line x1="${padL}" y1="${padT+plotH}" x2="${padL+plotW}" y2="${padT+plotH}" stroke="#BFBFBF"/>`
   +`<text x="${padL-6}" y="${padT+4}" text-anchor="end" font-size="10" fill="#5B5B5B">${esc(fmtVal(maxV,c.unit))}</text>`
   +`<text x="${padL-6}" y="${padT+plotH}" text-anchor="end" font-size="10" fill="#5B5B5B">0</text>`;
  c.labels.forEach((label,i)=>{const gx=padL+i*groupW+(groupW-barW*c.series.length)/2;
   c.series.forEach((s,j)=>{const v=s.values[i]||0;const h=Math.abs(v)/maxV*plotH;
    inner+=`<rect x="${(gx+j*barW).toFixed(1)}" y="${(padT+plotH-h).toFixed(1)}" width="${Math.max(2,barW-2).toFixed(1)}" height="${h.toFixed(1)}" fill="${s.color}"/>`
     +`<text x="${(gx+j*barW+barW/2).toFixed(1)}" y="${(padT+plotH-h-4).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#434242">${esc(fmtVal(v,c.unit))}</text>`;});
   inner+=`<text x="${(padL+i*groupW+groupW/2).toFixed(1)}" y="${padT+plotH+16}" text-anchor="middle" font-size="10.5" fill="#434242">${esc(trunc(label,16))}</text>`;});
 }
 return`<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(c.title)}" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="${H}" fill="#FFFFFF"/>${inner}${legend}</svg>`;}
const trunc=(s:string,n:number)=>s.length>n?s.slice(0,n-1)+'…':s;

/* DEFLATE (RFC 1951) fixed-Huffman compressor with LZ77 hash chains.
   Chart rasters are mostly flat colour, so this keeps PNG chart images
   small (tens of KB) with no native/canvas dependency, identically in
   browser and Node. Exported for round-trip validation in tests. */
export function deflateFixed(data:Uint8Array):Uint8Array{
 const out:number[]=[];let bitBuf=0,bitLen=0;
 const putBits=(code:number,len:number)=>{ // Huffman codes are packed MSB-first
  for(let i=len-1;i>=0;i--){bitBuf|=(code>>i&1)<<bitLen;bitLen++;
   if(bitLen===8){out.push(bitBuf);bitBuf=0;bitLen=0;}}};
 const putBitsLsb=(val:number,len:number)=>{ // extra-bits fields are LSB-first
  bitBuf|=val<<bitLen;bitLen+=len;
  while(bitLen>=8){out.push(bitBuf&0xFF);bitBuf>>=8;bitLen-=8;}};
 const litCode=(sym:number):[number,number]=>
  sym<144?[0x30+sym,8]:sym<256?[0x190+(sym-144),9]:sym<280?[sym-256,7]:[0xC0+(sym-280),8];
 const LEN_BASE=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
 const LEN_EXTRA=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
 const DIST_BASE=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
 const DIST_EXTRA=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
 putBitsLsb(1,1);putBitsLsb(1,2); // BFINAL=1, BTYPE=01 (fixed Huffman)
 const HASH_BITS=15,HASH_SIZE=1<<HASH_BITS;
 const head=new Int32Array(HASH_SIZE).fill(-1);
 const prev=new Int32Array(data.length).fill(-1);
 const hashAt=(i:number)=>(((data[i]<<10)^(data[i+1]<<5)^data[i+2])&(HASH_SIZE-1));
 let i=0;
 while(i<data.length){
  let bestLen=0,bestDist=0;
  if(i+2<data.length){
   let cand=head[hashAt(i)];let chain=0;
   while(cand>=0&&i-cand<=32768&&chain<32){
    if(bestLen>0&&data[cand+bestLen]!==data[i+bestLen]){cand=prev[cand];chain++;continue;}
    let len=0;const maxLen=Math.min(258,data.length-i);
    while(len<maxLen&&data[cand+len]===data[i+len])len++;
    if(len>=3&&len>bestLen){bestLen=len;bestDist=i-cand;if(len>=258)break;}
    cand=prev[cand];chain++;}
  }
  if(bestLen>=3){
   let li=LEN_BASE.length-1;while(LEN_BASE[li]>bestLen)li--;
   const[code,len]=litCode(257+li);putBits(code,len);
   if(LEN_EXTRA[li])putBitsLsb(bestLen-LEN_BASE[li],LEN_EXTRA[li]);
   let di=DIST_BASE.length-1;while(DIST_BASE[di]>bestDist)di--;
   putBits(di,5);
   if(DIST_EXTRA[di])putBitsLsb(bestDist-DIST_BASE[di],DIST_EXTRA[di]);
   const end=i+bestLen;
   // Anchor hashes at match start/end only — flat chart rasters compress
   // just as well and this avoids hashing every covered byte.
   for(const pos of[i,end-2])if(pos>=0&&pos+2<data.length){const h=hashAt(pos);prev[pos]=head[h];head[h]=pos;}
   i=end;
  }else{
   const[code,len]=litCode(data[i]);putBits(code,len);
   if(i+2<data.length){const h=hashAt(i);prev[i]=head[h];head[h]=i;}
   i++;
  }
 }
 const[endCode,endLen]=litCode(256);putBits(endCode,endLen);
 if(bitLen>0)out.push(bitBuf&0xFF);
 return new Uint8Array(out);}

/* ---------------- PNG rendering (PDF / Word / Excel chart images) ----------------
   Pure-TS rasteriser + PNG encoder (stored DEFLATE blocks) so chart images
   render identically in browser and in Node tests, with no canvas/native
   dependency. A tiny 5x7 bitmap font draws labels/values. */
const FONT:Record<string,string[]>={A:['01110','10001','10001','11111','10001','10001','10001'],B:['11110','10001','10001','11110','10001','10001','11110'],C:['01110','10001','10000','10000','10000','10001','01110'],D:['11100','10010','10001','10001','10001','10010','11100'],E:['11111','10000','10000','11110','10000','10000','11111'],F:['11111','10000','10000','11110','10000','10000','10000'],G:['01110','10001','10000','10111','10001','10001','01111'],H:['10001','10001','10001','11111','10001','10001','10001'],I:['01110','00100','00100','00100','00100','00100','01110'],J:['00111','00010','00010','00010','00010','10010','01100'],K:['10001','10010','10100','11000','10100','10010','10001'],L:['10000','10000','10000','10000','10000','10000','11111'],M:['10001','11011','10101','10101','10001','10001','10001'],N:['10001','11001','10101','10011','10001','10001','10001'],O:['01110','10001','10001','10001','10001','10001','01110'],P:['11110','10001','10001','11110','10000','10000','10000'],Q:['01110','10001','10001','10001','10101','10010','01101'],R:['11110','10001','10001','11110','10100','10010','10001'],S:['01111','10000','10000','01110','00001','00001','11110'],T:['11111','00100','00100','00100','00100','00100','00100'],U:['10001','10001','10001','10001','10001','10001','01110'],V:['10001','10001','10001','10001','10001','01010','00100'],W:['10001','10001','10001','10101','10101','11011','10001'],X:['10001','01010','00100','00100','00100','01010','10001'],Y:['10001','01010','00100','00100','00100','00100','00100'],Z:['11111','00001','00010','00100','01000','10000','11111'],
'0':['01110','10001','10011','10101','11001','10001','01110'],'1':['00100','01100','00100','00100','00100','00100','01110'],'2':['01110','10001','00001','00110','01000','10000','11111'],'3':['11111','00010','00100','00010','00001','10001','01110'],'4':['00010','00110','01010','10010','11111','00010','00010'],'5':['11111','10000','11110','00001','00001','10001','01110'],'6':['00110','01000','10000','11110','10001','10001','01110'],'7':['11111','00001','00010','00100','01000','01000','01000'],'8':['01110','10001','10001','01110','10001','10001','01110'],'9':['01110','10001','10001','01111','00001','00010','01100'],
' ':['00000','00000','00000','00000','00000','00000','00000'],'-':['00000','00000','00000','01110','00000','00000','00000'],'/':['00001','00010','00010','00100','01000','01000','10000'],'.':['00000','00000','00000','00000','00000','01100','01100'],',':['00000','00000','00000','00000','01100','00100','01000'],':':['00000','01100','01100','00000','01100','01100','00000'],'%':['11001','11010','00010','00100','01000','01011','10011'],'(':['00010','00100','01000','01000','01000','00100','00010'],')':['01000','00100','00010','00010','00010','00100','01000'],'+':['00000','00100','00100','01110','00100','00100','00000'],'&':['01100','10010','10100','01000','10101','10010','01101'],"'":['00100','00100','01000','00000','00000','00000','00000'],'_':['00000','00000','00000','00000','00000','00000','11111']};
const hexRgb=(h:string):[number,number,number]=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
class Raster{
 px:Uint8Array;
 constructor(public w:number,public h:number){this.px=new Uint8Array(w*h*3).fill(255);}
 set(x:number,y:number,c:[number,number,number]){x=Math.round(x);y=Math.round(y);
  if(x<0||y<0||x>=this.w||y>=this.h)return;const i=(y*this.w+x)*3;
  this.px[i]=c[0];this.px[i+1]=c[1];this.px[i+2]=c[2];}
 rect(x:number,y:number,w:number,h:number,color:string){const c=hexRgb(color);
  for(let yy=Math.round(y);yy<Math.round(y+h);yy++)for(let xx=Math.round(x);xx<Math.round(x+w);xx++)this.set(xx,yy,c);}
 text(s:string,x:number,y:number,scale=2,color='#434242'){const c=hexRgb(color);let cx=x;
  for(const chRaw of String(s).toUpperCase()){const glyph=FONT[chRaw]||FONT[' '];
   glyph.forEach((row,ry)=>{for(let rx=0;rx<5;rx++)if(row[rx]==='1')this.rect(cx+rx*scale,y+ry*scale,scale,scale,color);});
   cx+=6*scale;}
  return cx-x;}
 textWidth(s:string,scale=2){return String(s).length*6*scale;}
 donut(cx:number,cy:number,R:number,vals:number[]){const total=vals.reduce((s,v)=>s+Math.max(0,v),0);
  const bounds:number[]=[];let acc=0;
  vals.forEach(v=>{acc+=total>0?Math.max(0,v)/total:0;bounds.push(acc*Math.PI*2);});
  for(let y=Math.floor(cy-R);y<=cy+R;y++)for(let x=Math.floor(cx-R);x<=cx+R;x++){
   const dx=x-cx,dy=y-cy;const d=Math.hypot(dx,dy);
   if(d>R||d<R*0.55)continue;
   if(total<=0){this.set(x,y,hexRgb('#E8E6E4'));continue;}
   let a=Math.atan2(dy,dx)+Math.PI/2;if(a<0)a+=Math.PI*2;
   let idx=bounds.findIndex(b=>a<=b);if(idx<0)idx=vals.length-1;
   this.set(x,y,hexRgb(PALETTE[idx%PALETTE.length]));}}
}
const CRC_TABLE=(()=>{const t=new Uint32Array(256);
 for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(bytes:Uint8Array){let c=0xFFFFFFFF;
 for(const b of bytes)c=CRC_TABLE[(c^b)&0xFF]^(c>>>8);return(c^0xFFFFFFFF)>>>0;}
function adler32(bytes:Uint8Array){let a=1,b=0;
 for(const x of bytes){a=(a+x)%65521;b=(b+a)%65521;}return((b<<16)|a)>>>0;}
function pngChunk(type:string,data:Uint8Array):Uint8Array{
 const out=new Uint8Array(12+data.length);const dv=new DataView(out.buffer);
 dv.setUint32(0,data.length);
 for(let i=0;i<4;i++)out[4+i]=type.charCodeAt(i);
 out.set(data,8);
 dv.setUint32(8+data.length,crc32(out.subarray(4,8+data.length)));
 return out;}
function encodePng(img:Raster):Uint8Array{
 const raw=new Uint8Array(img.h*(1+img.w*3));
 for(let y=0;y<img.h;y++){raw[y*(1+img.w*3)]=0;
  raw.set(img.px.subarray(y*img.w*3,(y+1)*img.w*3),y*(1+img.w*3)+1);}
 const deflated=deflateFixed(raw);
 const zlib=new Uint8Array(2+deflated.length+4);zlib[0]=0x78;zlib[1]=0x9C;
 zlib.set(deflated,2);
 new DataView(zlib.buffer).setUint32(2+deflated.length,adler32(raw));
 const ihdr=new Uint8Array(13);const dv=new DataView(ihdr.buffer);
 dv.setUint32(0,img.w);dv.setUint32(4,img.h);ihdr[8]=8;ihdr[9]=2; // 8-bit RGB
 const parts=[new Uint8Array([137,80,78,71,13,10,26,10]),pngChunk('IHDR',ihdr),
  pngChunk('IDAT',zlib),pngChunk('IEND',new Uint8Array(0))];
 const out=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));let p=0;
 parts.forEach(part=>{out.set(part,p);p+=part.length;});
 return out;}
const B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToBase64(bytes:Uint8Array):string{let out='';
 for(let i=0;i<bytes.length;i+=3){const a=bytes[i],b=bytes[i+1],c=bytes[i+2];
  out+=B64[a>>2]+B64[((a&3)<<4)|((b??0)>>4)]+(b===undefined?'=':B64[((b&15)<<2)|((c??0)>>6)])+(c===undefined?'=':B64[c&63]);}
 return out;}
export function renderChartPng(c:ChartSpec,width=960,height=450):Uint8Array{
 const img=new Raster(width,height);
 const padL=80,padR=24,padT=36,padB=104;const plotW=width-padL-padR,plotH=height-padT-padB;
 const legendItems=c.kind==='donut'
  ?c.labels.map((l,i)=>({name:l,color:PALETTE[i%PALETTE.length]}))
  :c.series.map(s=>({name:s.name,color:s.color}));
 if(legendItems.length>1||c.kind==='donut'){
  let lx=padL;let ly=height-58;
  legendItems.slice(0,8).forEach(s=>{const label=trunc(s.name,20);
   const w=22+img.textWidth(label,2)+26;
   if(lx+w>width-padR){lx=padL;ly+=26;}
   img.rect(lx,ly,16,16,s.color);img.text(label,lx+22,ly+1,2);lx+=w;});}
 if(c.kind==='donut'){
  const vals=c.series[0].values;const total=vals.reduce((s,v)=>s+Math.max(0,v),0);
  const cx=padL+plotW/2,cy=padT+plotH/2,R=Math.min(plotW,plotH)/2-10;
  img.donut(cx,cy,R,vals);
  const totalText=fmtVal(total);
  img.text(totalText,cx-img.textWidth(totalText,3)/2,cy-10,3);
  if(total<=0)img.text('NO DATA',cx-img.textWidth('NO DATA',2)/2,cy+22,2,'#5B5B5B');
  let a0=-Math.PI/2;
  vals.forEach(v=>{const frac=total>0?Math.max(0,v)/total:0;const mid=a0+frac*Math.PI;
   if(frac>0.04){const lx=cx+(R+16)*Math.cos(mid),ly=cy+(R+16)*Math.sin(mid);
    img.text(fmtVal(v),lx-img.textWidth(fmtVal(v),2)/2,ly-7,2);}
   a0+=frac*Math.PI*2;});
 }else if(c.kind==='progress'){
  const vals=c.series[0].values;const rowH=plotH/Math.max(1,c.labels.length);
  c.labels.forEach((label,i)=>{const y=padT+i*rowH+6;const bh=Math.min(30,rowH-14);
   const barX=padL+240,barW=plotW-240-90;
   img.text(trunc(label,18),padL,y+4,2);
   img.rect(barX,y,barW,bh,'#E8E6E4');
   const w=Math.max(0,Math.min(100,vals[i]||0))/100*barW;
   img.rect(barX,y,w,bh,c.series[0].color);
   img.text(fmtVal(vals[i]||0,c.unit),barX+w+8,y+4,2);});
 }else{
  const maxV=Math.max(1,...c.series.flatMap(s=>s.values.map(v=>Math.abs(v))));
  img.rect(padL,padT+plotH,plotW,2,'#BFBFBF');
  img.text(fmtVal(maxV,c.unit),padL-img.textWidth(fmtVal(maxV,c.unit),2)-8,padT,2,'#5B5B5B');
  img.text('0',padL-20,padT+plotH-14,2,'#5B5B5B');
  const groupW=plotW/Math.max(1,c.labels.length);
  const barW=Math.min(64,(groupW*0.72)/c.series.length);
  c.labels.forEach((label,i)=>{const gx=padL+i*groupW+(groupW-barW*c.series.length)/2;
   c.series.forEach((s,j)=>{const v=s.values[i]||0;const h=Math.abs(v)/maxV*plotH;
    img.rect(gx+j*barW,padT+plotH-h,Math.max(3,barW-3),h,s.color);
    const vt=fmtVal(v,c.unit);
    img.text(vt,gx+j*barW+barW/2-img.textWidth(vt,2)/2,padT+plotH-h-20,2);});
   let lt=label;while(lt.length>3&&img.textWidth(lt,2)>groupW-6)lt=lt.slice(0,-2);
   if(lt!==label)lt=lt.slice(0,-1)+'…';
   img.text(lt,padL+i*groupW+groupW/2-img.textWidth(lt,2)/2,padT+plotH+12,2);});
 }
 return encodePng(img);}
export const chartPngDataUrl=(c:ChartSpec)=>'data:image/png;base64,'+bytesToBase64(renderChartPng(c));
