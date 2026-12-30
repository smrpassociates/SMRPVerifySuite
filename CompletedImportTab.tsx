import {useState} from 'react';import * as XLSX from 'xlsx';
import type {AppState,CompletedImportBatch,Engagement,Rec} from './types';
import {COMPLETED_FIELDS,applyCompletedImport,autoMapCompleted,newCompletedBatch,rowsFromOcrText,rowsFromSheet,runOcrHook} from './lib/completedImport';
import {detectHeaderRow} from './lib/importer';

const readDataUrl=(f:File)=>f.size<=8000000?new Promise<string>((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result));r.onerror=()=>rej(r.error);r.readAsDataURL(f);}):Promise.resolve(undefined);

export function CompletedImportTab({state,eng,records,update,setMsg,audit,user,canReview}:any){
 const batches=(state.completedImports||[]).filter((b:CompletedImportBatch)=>b.engagementId===eng.id);
 const [batchId,setBatchId]=useState('');const [ocrText,setOcrText]=useState('');
 const batch=batches.find((b:CompletedImportBatch)=>b.id===batchId)||batches[0];
 const saveBatch=(b:CompletedImportBatch)=>{update((s:AppState)=>({...s,completedImports:[b,...(s.completedImports||[])]}));setBatchId(b.id);};
 const patchBatch=(id:string,p:Partial<CompletedImportBatch>)=>update((s:AppState)=>({...s,
  completedImports:(s.completedImports||[]).map(b=>b.id===id?{...b,...p}:b)}));
 const patchRow=(rowId:string,p:any)=>{if(!batch)return;patchBatch(batch.id,{rows:batch.rows.map((r:any)=>r.id===rowId?{...r,...p,corrected:true}:r)});};

 const onFile=async(f:File)=>{
  if(!canReview){setMsg('Import Completed Verification is reviewer/partner/admin only.');return;}
  const actor=user?.name||'user';const lower=f.name.toLowerCase();
  try{
   if(/\.(xlsx|xls|csv)$/.test(lower)){
    const wb=XLSX.read(await f.arrayBuffer());const ws=wb.Sheets[wb.SheetNames[0]];
    const aoa=XLSX.utils.sheet_to_json<any[]>(ws,{header:1,defval:''});
    const hi=detectHeaderRow(aoa as string[][]);const headers=(aoa[hi]||[]).map(String);
    const data=aoa.slice(hi+1).map(row=>Object.fromEntries(headers.map((h,i)=>[h,row[i]??''])));
    const mapping=autoMapCompleted(headers);
    const rows=rowsFromSheet(headers,data,mapping,records);
    saveBatch(newCompletedBatch(eng,{sourceKind:lower.endsWith('.csv')?'csv':'excel',fileName:f.name,fileType:f.type,fileSize:f.size,
     sourceData:await readDataUrl(f),mapping,rows},actor));
    audit('completed_import_staged',`${f.name}: ${rows.length} completed-verification row(s) staged for review`);
    setMsg(`Staged ${rows.length} row(s) from ${f.name}. Review mapping, matches and uncertain rows — nothing is applied yet.`);
   }else if(/\.(png|jpe?g|webp|pdf)$/.test(lower)){
    const isPdf=lower.endsWith('.pdf');
    const b=newCompletedBatch(eng,{sourceKind:isPdf?'pdf':'paper_photo',fileName:f.name,fileType:f.type,fileSize:f.size,
     sourceData:await readDataUrl(f),status:'ocr_queued',ocrStatus:'queued'},actor);
    saveBatch(b);audit('completed_import_ocr_queued',`${f.name} queued for OCR/manual review; source retained`);
    setMsg('Paper/PDF source retained and queued. Trying OCR hook if configured…');
    try{const ocr=await runOcrHook(f);
     if(ocr&&ocr.text){const rows=rowsFromOcrText(ocr.text,records);
      patchBatch(b.id,{status:'review',ocrStatus:'done',ocrText:ocr.text,rows});
      setMsg(`OCR read ${rows.length} row(s). Every OCR row is uncertain — check handwriting, correct, then accept/reject.`);}
     else setMsg('No OCR service configured (VITE_OCR_ENDPOINT). Batch is queued: paste OCR text below or enter rows manually. Source file is retained.');
    }catch(e){patchBatch(b.id,{ocrStatus:'failed'});setMsg('OCR failed: '+(e as Error).message+'. Batch remains queued for manual entry; source retained.');}
   }else setMsg('Upload a completed Excel/CSV sheet, or a paper-sheet photo/PDF.');
  }catch(e){setMsg('Completed-verification import failed: '+(e as Error).message);}};

 const apply=()=>{
  if(!batch)return;const accepted=batch.rows.filter((r:any)=>r.decision==='accepted');
  if(!accepted.length){setMsg('Accept at least one matched row before applying.');return;}
  if(accepted.some((r:any)=>!r.matchedRecordId)){setMsg('An accepted row has no register match — choose the exact record or reject it.');return;}
  if(batch.rows.some((r:any)=>r.decision==='pending')&&!confirm('Some rows are still pending. Apply accepted rows only and keep the rest unapplied?'))return;
  const note=prompt('Apply note (optional, stored in audit)')||'';
  update((s:AppState)=>applyCompletedImport(s,batch.id,user?.name||'user',note));
  setMsg(`Applied ${accepted.length} accepted row(s). Source file, decisions and audit are retained. Generate the concise report from the Report tab.`);};

 return <section className="card"><h3>Import Completed Verification</h3>
  <p className="small">Verification already done on Excel or paper? Upload the completed sheet, or a photo/PDF of the paper sheet.
  The app maps columns, matches rows to this register and stages everything for review. <b>Nothing changes until you accept rows and confirm Apply.</b>
  OCR handwriting can be wrong, so uncertain rows are highlighted for correction.</p>
  <div className="row"><label className="filebtn">Upload completed Excel / CSV / paper photo / PDF
   <input type="file" accept=".xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp,.pdf" hidden onChange={e=>{const f=e.target.files?.[0];if(f)onFile(f);}}/></label></div>
  {batches.length>0&&<label>Staged batches<select value={batch?.id||''} onChange={e=>setBatchId(e.target.value)}>
   {batches.map((b:CompletedImportBatch)=><option key={b.id} value={b.id}>{b.fileName} — {b.status} — {b.rows.length} row(s) — {b.createdAt.slice(0,10)}</option>)}</select></label>}
  {batch&&<div>
   <p className="small">Source: <b>{batch.fileName}</b> ({batch.sourceKind}) · Status: <b>{batch.status}</b> · OCR: {batch.ocrStatus}
    {batch.sourceData?' · source retained in app/backup':' · source too large for demo storage — retain original file'}
    {batch.appliedAt?` · Applied ${batch.appliedAt.slice(0,10)} by ${batch.appliedBy}`:''}</p>
   {Object.keys(batch.mapping).length>0&&<p className="small">Column mapping: {Object.entries(batch.mapping).map(([h,f])=>`${h} → ${f}`).join(' · ')}</p>}
   {(batch.status==='ocr_queued'||batch.ocrStatus==='failed'||batch.ocrStatus==='queued')&&<div className="card">
    <h4>OCR queue / manual entry</h4>
    <p className="small">Paste OCR text (one record per line: code, name, physical qty, status, location, remarks), or type rows from the paper sheet.</p>
    <textarea rows={6} style={{width:'100%'}} value={ocrText} onChange={e=>setOcrText(e.target.value)} placeholder={'FA-001\tLaptop\t1\tfound\tPlant 1\tTag seen'}/>
    <div className="row"><button className="primary" onClick={()=>{const rows=rowsFromOcrText(ocrText,records);
     patchBatch(batch.id,{status:'review',ocrStatus:'manual',ocrText,rows});setMsg(`Staged ${rows.length} manual/OCR row(s) for review.`);}}>Stage pasted rows for review</button></div></div>}
   {batch.rows.length>0&&<div style={{overflowX:'auto'}}><table><thead><tr>
    <th>Row</th><th>Code / Name</th><th>Physical</th><th>Status</th><th>Location</th><th>Register match</th><th>Confidence</th><th>Decision</th></tr></thead>
    <tbody>{batch.rows.map((r:any)=>{const matched=records.find((x:Rec)=>x.id===r.matchedRecordId);
     return <tr key={r.id} style={r.uncertain?{background:'#fff4e5'}:undefined}>
      <td>{r.sourceRow}</td>
      <td><input value={r.code} aria-label="Code" onChange={e=>patchRow(r.id,{code:e.target.value})}/><br/>
       <input value={r.name} aria-label="Name" onChange={e=>patchRow(r.id,{name:e.target.value})}/></td>
      <td><input type="number" step="any" value={r.physicalQty??''} aria-label="Physical quantity"
       onChange={e=>patchRow(r.id,{physicalQty:e.target.value===''?null:Number(e.target.value)})}/></td>
      <td><input value={r.status} aria-label="Status" onChange={e=>patchRow(r.id,{status:e.target.value})}/></td>
      <td><input value={r.location||r.warehouse} aria-label="Location"
       onChange={e=>patchRow(r.id,eng.module==='fixed'?{location:e.target.value}:{warehouse:e.target.value})}/></td>
      <td>{r.matchCandidates.length>1
        ?<select value={r.matchedRecordId} onChange={e=>patchRow(r.id,{matchedRecordId:e.target.value,uncertain:false})}>
          <option value="">Choose exact record…</option>
          {r.matchCandidates.map((id:string)=>{const x=records.find((y:Rec)=>y.id===id);return <option key={id} value={id}>{x?`${x.code} — ${x.name} (${x.location||x.warehouse})`:id}</option>;})}</select>
        :matched?`${matched.code} — ${matched.name}`:'No match'}
       {r.uncertaintyReasons.length>0&&<div className="small">{r.uncertaintyReasons.join('; ')}</div>}</td>
      <td>{r.confidence}%{r.uncertain?' ⚠':''}</td>
      <td><select value={r.decision} disabled={batch.status==='applied'} onChange={e=>patchRow(r.id,{decision:e.target.value})}>
       <option value="pending">Pending</option><option value="accepted">Accept</option><option value="rejected">Reject</option></select></td></tr>;})}
    </tbody></table></div>}
   {batch.rows.length>0&&batch.status!=='applied'&&<div className="row">
    <button onClick={()=>patchBatch(batch.id,{rows:batch.rows.map((r:any)=>({...r,decision:r.matchedRecordId&&!r.uncertain?'accepted' as const:r.decision}))})}>Accept all certain matched rows</button>
    <button className="primary" onClick={apply}>Confirm & apply accepted rows</button>
    <button onClick={()=>{patchBatch(batch.id,{status:'discarded'});audit('completed_import_discarded',batch.fileName);}}>Discard batch</button></div>}
   <p className="small">Fields recognised: {COMPLETED_FIELDS.join(', ')}. Applying writes physical qty/status/location/remarks/tagging to matched records,
   adds history (reason recorded if a record was already verified) and an audit entry. The source file and row decisions are retained.</p>
  </div>}
 </section>;}
