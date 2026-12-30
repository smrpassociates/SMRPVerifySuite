import {describe,it,expect} from 'vitest';
import {demoState} from './demo';
import {applyCompletedImport,autoMapCompleted,newCompletedBatch,rowsFromOcrText,rowsFromSheet} from './completedImport';
import {makeWord,seriousExceptions} from './reports';
import JSZip from 'jszip';
describe('Import Completed Verification',()=>{
 it('maps completed sheet, matches register, stages uncertain, applies accepted only',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const records=s.records.filter(r=>r.engagementId===eng.id);
  const headers=['Asset Code','Asset Name','Physical Qty','Physically Verified','Location','Remarks'];
  const mapping=autoMapCompleted(headers);
  expect(mapping['Physical Qty']).toBe('physicalQty');
  const rows=rowsFromSheet(headers,[
   {'Asset Code':records[0].code,'Asset Name':records[0].name,'Physical Qty':records[0].bookQty,'Physically Verified':'Yes','Location':'Plant 9','Remarks':'Tag seen'},
   {'Asset Code':'UNKNOWN-1','Asset Name':'Mystery','Physical Qty':'','Physically Verified':'','Location':'','Remarks':''}],mapping,records);
  expect(rows[0].matchedRecordId).toBe(records[0].id);expect(rows[0].uncertain).toBe(false);
  expect(rows[1].uncertain).toBe(true);expect(rows[1].matchedRecordId).toBe('');
  rows[0].decision='accepted';rows[1].decision='rejected';
  const batch=newCompletedBatch(eng,{sourceKind:'excel',fileName:'completed.xlsx',mapping,rows},'Demo Reviewer');
  const next=applyCompletedImport({...s,completedImports:[batch]},batch.id,'Demo Reviewer','checked');
  const rec=next.records.find(r=>r.id===records[0].id)!;
  expect(rec.location).toBe('Plant 9');expect(rec.history.at(-1)?.detail).toContain('completed.xlsx');
  expect(next.completedImports[0].status).toBe('applied');
  expect(next.audit[0].action).toBe('completed_import_applied');});
 it('OCR text rows are always uncertain for handwriting review',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const records=s.records.filter(r=>r.engagementId===eng.id);
  const rows=rowsFromOcrText(`${records[0].code}\t${records[0].name}\t${records[0].bookQty}\tfound\tPlant 1\tok`,records);
  expect(rows).toHaveLength(1);expect(rows[0].uncertain).toBe(true);
  expect(rows[0].uncertaintyReasons.join(' ')).toContain('OCR');});
 it('concise Word excludes detailed annexures by default, toggle includes',async()=>{
  const s=await demoState();const eng=s.engagements[0];
  const records=s.records.filter(r=>r.engagementId===eng.id);
  const doc=async(f:File)=>{const z=await JSZip.loadAsync(await f.arrayBuffer());return z.file('word/document.xml')!.async('string');};
  const concise=await doc(await makeWord(s,eng,records,s.partners[0]));
  expect(concise).toContain('Executive Summary');expect(concise).toContain('Serious Exceptions');
  expect(concise).not.toContain('Record-wise Verification');
  const detailed=await doc(await makeWord(s,eng,records,s.partners[0],{includeDetailedAnnexures:true}));
  expect(detailed).toContain('Detailed Annexures (selected)');expect(detailed).toContain('Record-wise Verification');
  expect(Array.isArray(seriousExceptions(records))).toBe(true);});
});
