import {describe,it,expect,vi} from 'vitest';import {demoState} from './demo';import {BRAND,emailBody,periodText,shareSubject,shareText,summaryOnlyText,trySign,validUdin,invalidateIfChanged} from './core';import {makeWord} from './reports';import JSZip from 'jszip';import {autoMap,detectHeaderRow,rowsToRecords,reconcile} from './importer';
describe('partner-only signing + UDIN',()=>{
 it('validates UDIN',()=>{expect(validUdin('DUMMYUDIN000000001')).toBe(true);expect(validUdin('SHORT')).toBe(false);});
 it('wrong PIN rejected, correct PIN signs, change invalidates',async()=>{const s=await demoState();const eng=s.engagements[0];
  const bad=await trySign(s,eng.id,'000000','DUMMYUDIN000000001');expect(bad.ok).toBe(false);
  const blank=await trySign(s,eng.id,'246810','');expect(blank.ok).toBe(false);
  const good=await trySign(s,eng.id,'246810','DUMMYUDIN000000001');expect(good.ok).toBe(true);
  expect(good.state.engagements[0].signing.status).toBe('signed');
  const changed={...good.state,records:good.state.records.map((r,i)=>i===0?{...r,physicalQty:99}:r)};
  expect(invalidateIfChanged(changed,eng.id).engagements[0].signing.status).toBe('changed_after_signing');});
});
describe('flexible import',()=>{
 it('detects header under title rows, preserves custom columns and custom UOM, skips TOTAL',()=>{
  const m=[['Client Register'],['As at 31 Mar'],['Item Code','Item Name','Warehouse','Unit of Measurement','Book Qty','My Custom Col'],['A1','Rod','WH-A','Bundle','10','X1'],['A1','Rod 2','WH-A','Bundle','5','X2'],['TOTAL','','','','15','']];
  const h=detectHeaderRow(m);expect(h).toBe(2);const map=autoMap(m[h] as string[]);const recs=rowsToRecords(m,h,map,'e1','inventory');
  expect(recs).toHaveLength(2);expect(recs[0].uom).toBe('Bundle');expect(recs[0].custom['My Custom Col']).toBe('X1');expect(reconcile(recs).duplicateCodes).toHaveLength(1);});
});
describe('report office footer',()=>{it('has exact first-page footer text with HALOL',()=>{expect(BRAND.officeFooterLines).toEqual(['S M R P & ASSOCIATES LLP','Chartered Accountants','401, 402, 413-416, Vihav Supremus II, Near Ward No. 11,','Diwalipura, Vadodara – 390007 GJ IN | www.smrp.in | connect@smrp.in','VADODARA | HALOL | MUMBAI']);});});
import {canShareFiles,formatBytes} from './offline';
describe('WhatsApp file sharing',()=>{it('detects file-share support and formats size',()=>{
 const f=new File(['x'],'r.pdf',{type:'application/pdf'});
 vi.stubGlobal('navigator',{share:async()=>{},canShare:(d:any)=>!!d.files});
 expect(canShareFiles(f)).toBe(true);
 vi.stubGlobal('navigator',{});
 expect(canShareFiles(f)).toBe(false);
 expect(formatBytes(2048)).toBe('2.0 KB');});});

describe('short share text with period',()=>{it('uses basic lines with period, without counts or attribution',()=>{
 const period='for the period 1 April 2025 to 31 March 2026';
 expect(shareText('pdf','ABC Ltd',period)).toBe('Please find attached the physical verification report for ABC Ltd for the period 1 April 2025 to 31 March 2026.');
 expect(shareText('excel','ABC Ltd',period)).toBe('Please find attached the physical verification variance report for ABC Ltd for the period 1 April 2025 to 31 March 2026.');
 expect(shareText('word','ABC Ltd',period)).toContain('editable Word physical verification report for ABC Ltd for the period');
 expect(shareSubject('pdf','ABC Ltd',period)).toBe('Physical verification report — ABC Ltd — for the period 1 April 2025 to 31 March 2026');
 expect(emailBody('pdf','ABC Ltd',period)).toContain('for the period 1 April 2025 to 31 March 2026.');
 expect(summaryOnlyText('ABC Ltd',period)).toBe('Physical verification report for ABC Ltd for the period 1 April 2025 to 31 March 2026.');
 for(const t of [shareText('pdf','ABC Ltd',period),shareText('word','ABC Ltd',period),summaryOnlyText('ABC Ltd',period)]){expect(t).not.toMatch(/Powered by|Created by|UDIN/i);}
 expect(periodText({asAt:'2026-03-31',dateType:'as_on'})).toBe('as on 31 March 2026');
 expect(periodText({asAt:'2026-03-31',dateType:'period',periodFrom:'2025-04-01',periodTo:'2026-03-31'})).toBe(period);
 expect(periodText({asAt:'2026-03-31',dateType:'period',periodLabel:'FY 2025-26'})).toBe('for the period FY 2025-26');
 // label that already carries the wording must not duplicate it
 expect(periodText({asAt:'2026-03-31',dateType:'period',periodLabel:'for the period FY 2025-26'})).toBe('for the period FY 2025-26');
 // legacy bare range/label passed to share helpers gains wording exactly once
 expect(shareText('pdf','ABC Ltd','1 April 2025 to 31 March 2026')).toBe('Please find attached the physical verification report for ABC Ltd for the period 1 April 2025 to 31 March 2026.');
 expect(shareText('pdf','ABC Ltd','as on 31 March 2026')).toBe('Please find attached the physical verification report for ABC Ltd as on 31 March 2026.');
 expect(summaryOnlyText('ABC Ltd','FY 2025-26')).toBe('Physical verification report for ABC Ltd for the period FY 2025-26.');
});});
describe('editable Word report',()=>{it('produces valid docx with period, tables, first-page footer, draft unsigned no partner signature',async()=>{
 const s=await demoState();const eng=s.engagements[0];const records=s.records.filter(r=>r.engagementId===eng.id);
 const partner=s.partners.find(p=>p.id===eng.signing.partnerId);
 const f=await makeWord(s,eng,records,partner);
 expect(f.name).toMatch(/DRAFT-UNSIGNED\.docx$/);
 const zip=await JSZip.loadAsync(await f.arrayBuffer());
 const doc=await zip.file('word/document.xml')!.async('string');
 const foot1=await zip.file('word/footer1.xml')!.async('string');
 const foot2=await zip.file('word/footer2.xml')!.async('string');
 expect(doc).toContain('For the period 1 April 2025 to 31 March 2026');
 expect(doc).not.toContain('for the period for the period');
 expect(doc).not.toContain('Engagement Control');expect(doc).toContain('sample-based physical verification');
 expect(doc).toContain('Serious Exceptions');expect(doc).toContain('Management Actions');expect(doc).toContain('Conclusion');expect(doc).toContain('Variance Summary');expect(doc).toContain('Pending Qty');expect(doc).not.toContain('Record-wise Verification');
 expect(doc).toContain('Limitation: verification was restricted to the selected sample');
 expect(doc).toContain('DRAFT — UNSIGNED');expect(doc).toContain('<w:tbl>');
 expect(doc).toContain('Executive Summary');expect(doc).toContain('Client Confirmation');
 expect(doc).toContain('Created by SMRP');expect(doc).toContain('<w:titlePg/>');
 expect(foot1).toContain('VADODARA | HALOL | MUMBAI');expect(foot1).toContain('401, 402, 413-416');
 expect(foot2).not.toContain('VADODARA');expect(foot2).toContain('PAGE');
 // draft must not embed partner signature image (only client confirmation sig may exist)
 expect(doc).not.toContain('UDIN: DUMMYUDIN000000001</w:t>\n');
});});
