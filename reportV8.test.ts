import {describe,it,expect} from 'vitest';
import JSZip from 'jszip';
import {demoState} from './demo';
import {trySign,varianceLine,varianceTotals} from './core';
import {conclusionRows,makeExcel,makePdf,makeWord,varianceSummaryRows} from './reports';
import type {Rec} from '../types';

const rec=(p:Partial<Rec>):Rec=>({id:Math.random().toString(36).slice(2),engagementId:'e',
 code:'X',name:'Item (Dummy)',category:'Cat',location:'Loc',warehouse:'WH',uom:'Nos',
 batch:'',serial:'',expiry:'',bookQty:1,physicalQty:1,rate:null,bookValue:null,
 status:'found',tagging:false,assigned:'',remarks:'',managementResponse:'',
 clientBarcode:'',qrId:'',custom:{},photos:[],history:[],selectedForVerification:true,
 selectionReason:'',...p});

describe('v8 variance qty & amount',()=>{
 it('matches approved preview totals (no pending)',()=>{
  // Dummy lines reproducing Preview-v8 totals: book 110, physical 108,
  // shortage 3 / Rs.5,35,000, excess 1 / Rs.20,000, book value Rs.1,22,05,000.
  const rows=[
   rec({code:'A',bookQty:100,physicalQty:100,bookValue:11000000}),
   rec({code:'B',bookQty:1,physicalQty:0,status:'not_found',bookValue:450000}),
   rec({code:'C',bookQty:2,physicalQty:0,status:'shortage',bookValue:85000}),
   rec({code:'D',bookQty:7,physicalQty:8,status:'excess',bookValue:140000}),
   rec({code:'E',bookQty:0,physicalQty:0,bookValue:530000})];
  const t=varianceTotals(rows,'fixed');
  expect([t.book,t.physical,t.shortageQty,t.excessQty,t.pendingQty]).toEqual([110,108,3,1,0]);
  expect([t.shortageAmount,t.excessAmount,t.netAmount,t.grossAmount,t.bookValue])
   .toEqual([535000,20000,-515000,555000,12205000]);
  expect(t.book).toBe(t.physical+t.shortageQty-t.excessQty+t.pendingQty);
  expect(varianceSummaryRows(t).map(r=>r[0])).toEqual([
   'Total shortage (book > physical)','Total excess (physical > book)',
   'Net variance (excess − shortage)','Gross variance (shortage + excess)']);});
 it('pending is separate, never shortage; identity holds',()=>{
  const rows=[rec({bookQty:10,physicalQty:9,status:'shortage',bookValue:550000}),
   rec({bookQty:20,physicalQty:null,status:'pending',bookValue:120000}),
   rec({bookQty:2,physicalQty:2,bookValue:1500000})];
  const t=varianceTotals(rows,'fixed');
  expect(t.pendingQty).toBe(20);expect(t.shortageQty).toBe(1);
  expect(t.shortageAmount).toBe(55000);expect(t.physical).toBe(11);
  expect(t.book).toBe(t.physical+t.shortageQty-t.excessQty+t.pendingQty);
  expect(varianceLine(rows[1],'fixed').netQty).toBeNull();});
 it('inventory uses book rate; excess not in books needs estimated value',()=>{
  const rows=[rec({bookQty:100,physicalQty:98,status:'shortage',rate:62,bookValue:6200}),
   rec({bookQty:0,physicalQty:5,status:'excess',isExcess:true}),
   rec({bookQty:0,physicalQty:2,status:'excess',isExcess:true,rate:500})];
  const t=varianceTotals(rows,'inventory');
  expect(t.shortageAmount).toBe(124);expect(t.excessAmount).toBe(1000);
  expect(t.unvaluedExcessQty).toBe(5);expect(t.unvaluedExcessLines).toBe(1);
  expect(varianceLine(rows[1],'inventory').valueToBeAscertained).toBe(true);});
 it('Excel: Summary first, formulas with cached values, structured sheets',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const records=s.records.filter(r=>r.engagementId===eng.id);
  const f=await makeExcel(s,eng,records,s.partners[0]);
  const zip=await JSZip.loadAsync(await f.arrayBuffer());
  const wb=await zip.file('xl/workbook.xml')!.async('string');
  const names=[...wb.matchAll(/<sheet[^>]*name="([^"]+)"/g)].map(m=>m[1]);
  expect(names.slice(0,4)).toEqual(['Summary','Variance Summary','Detailed Variance','Exceptions']);
  const det=await zip.file('xl/worksheets/sheet3.xml')!.async('string');
  expect(det).toContain('<f>IF(F6=');expect(det).toContain('MAX(E6-F6,0))</f>');
  expect(det).toContain('<v>55000</v>'); // cached shortage amount, viewer-visible
  expect(det).toContain('autoFilter');expect(det).toContain('<pane');
  const strings=await zip.file('xl/sharedStrings.xml')!.async('string');
  expect(strings).toContain('Pending Qty');expect(strings).toContain('Conclusion (summary)');
  expect(strings).toContain('value to be ascertained');
  const styles=await zip.file('xl/styles.xml')!.async('string');
  expect(styles).toContain('#,##,##0');}); // Indian grouping
 it('Word/PDF v8 section order, graphs in sections, Conclusion before confirmation',async()=>{
  const s=await demoState();
  for(const eng of s.engagements.slice(0,2)){
   const records=s.records.filter(r=>r.engagementId===eng.id);
   const signed=await trySign(s,eng.id,'246810','DUMMYUDIN000000001');
   const seng=signed.state.engagements.find(e=>e.id===eng.id)!;
   const word=await makeWord(signed.state,seng,records,s.partners[0]);
   const zip=await JSZip.loadAsync(await word.arrayBuffer());
   const doc=await zip.file('word/document.xml')!.async('string');
   const order=['Client Details','Executive Summary','Variance Summary — Quantity &amp; Amount',
    'Key Findings','Verification Progress','Graph: Verification Status',
    'Analysis by Category — Qty &amp; Amount','Graph: Book vs Physical by Category',
    eng.module==='fixed'?'Analysis by Location — Qty &amp; Amount':'Analysis by Warehouse — Qty &amp; Amount',
    'Exceptions','Graph: Exceptions by Type','Management Actions','Conclusion',
    'Client Confirmation','Sign-off'];
   const idx=order.map(x=>{const h=doc.indexOf('w:val="28"/></w:rPr><w:t xml:space="preserve">'+x+'</w:t>');
    return h>=0?h:doc.indexOf('w:val="24"/></w:rPr><w:t xml:space="preserve">'+x+'</w:t>');});
   expect(idx.every(i=>i>=0),order.filter((_,i)=>idx[i]<0).join(',')).toBe(true);
   expect(idx).toEqual([...idx].sort((a,b)=>a-b));
   expect(doc).toContain('Pending Qty');expect(doc).toContain('value to be ascertained');
   expect(doc).not.toContain('Graphical Dashboard');
   const rows=conclusionRows(signed.state,seng,records);
   expect(rows.map(r=>r[0])).toContain('Coverage');
   const pdf=await makePdf(signed.state,seng,records,s.partners[0]);
   const pdfText=Buffer.from(await pdf.arrayBuffer()).toString('latin1');
   const pages=(pdfText.match(/\/Type\s*\/Page[^s]/g)||[]).length;
   expect(pages).toBeGreaterThanOrEqual(3);expect(pages).toBeLessThanOrEqual(5);
  }},90000);});
