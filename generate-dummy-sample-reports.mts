// Regenerate Dummy-Report-Example.pdf / Dummy-Variance-Report-Example.xlsx
// using the app's own concise final report generators (makePdf/makeExcel)
// on enriched, clearly-labelled dummy data. Run with vite-node.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {demoState} from '../src/lib/demo';
import {makePdf, makeExcel} from '../src/lib/reports';
import {totals, trySign, varianceTotals} from '../src/lib/core';
import {buildReportCharts} from '../src/lib/charts';

// logoDataUrl() fetches /brand/smrp-logo.png + FileReader (browser APIs):
// stub them in Node so the real logo is embedded exactly as in the app.
const logoBuf = readFileSync(new URL('../public/brand/smrp-logo.png', import.meta.url));
(globalThis as any).fetch = async () => ({ok: true, blob: async () => new Blob([logoBuf], {type: 'image/png'}), arrayBuffer: async () => logoBuf.buffer.slice(logoBuf.byteOffset, logoBuf.byteOffset + logoBuf.byteLength)});
(globalThis as any).FileReader = class {
  result: any; onload: any;
  async readAsDataURL(blob: Blob) {
    const b = Buffer.from(await blob.arrayBuffer());
    this.result = 'data:image/png;base64,' + b.toString('base64');
    this.onload?.();
  }
};
const sig = (n: string) => 'data:image/png;base64,' + readFileSync(`/tmp/dummy-sigs/${n}.png`).toString('base64');
const dummyPhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const state: any = await demoState();
const eng = state.engagements[0]; // Dummy Client Ltd (Demo data), fixed assets
const base = state.records.find((r: any) => r.engagementId === eng.id);
let seq = 0;
const rec = (p: any) => ({...structuredClone(base), id: 'dummy-rec-' + (++seq), engagementId: eng.id,
  warehouse: '', batch: '', serial: '', expiry: '', rate: null, assigned: 'Demo Verifier 1',
  remarks: '', managementResponse: '', clientBarcode: '', photos: [], history: [],
  qrId: 'SMRP-DUMMY-' + String(seq).padStart(3, '0'), custom: {'Client Cost Centre': 'CC-DUMMY'},
  uom: 'Nos', selectedForVerification: (p.bookValue ?? 0) >= 200000,
  selectionReason: (p.bookValue ?? 0) >= 200000 ? 'Book value ≥ materiality threshold 200000' : '',
  ...p});
const rows = [
  rec({code:'FA-001',name:'CNC Machine (Dummy)',category:'Plant and Equipment',location:'Plant 1',bookQty:2,physicalQty:2,status:'found',tagging:true,bookValue:1500000,photos:[dummyPhoto]}),
  rec({code:'FA-002',name:'Laptop (Dummy)',category:'Computers',location:'Office',bookQty:10,physicalQty:9,status:'shortage',bookValue:550000,remarks:'1 laptop not traced at verification (dummy).',managementResponse:'Dummy: IT to trace custodian and confirm (demo).',history:[{at:'2026-04-06T11:20:00.000Z',actor:'Demo Verifier 1',detail:'Physical qty changed 10 → 9 after recount',reason:'Dummy: recount with client representative present (demo)'}]}),
  rec({code:'FA-003',name:'Office Chair (Dummy)',category:'Furniture',location:'Office',bookQty:20,physicalQty:20,status:'found',tagging:true,bookValue:120000}),
  rec({code:'FA-004',name:'Air Compressor (Dummy)',category:'Plant and Equipment',location:'Plant 2',bookQty:3,physicalQty:3,status:'found',tagging:true,bookValue:900000,photos:[dummyPhoto]}),
  rec({code:'FA-005',name:'Desktop Computer (Dummy)',category:'Computers',location:'Admin Block',bookQty:15,physicalQty:15,status:'found',tagging:true,bookValue:675000}),
  rec({code:'FA-006',name:'Printer (Dummy)',category:'Office Equipment',location:'Office',bookQty:6,physicalQty:5,status:'shortage',bookValue:180000,remarks:'1 printer sent for repair, gate pass shown (dummy).',managementResponse:'Dummy: repair gate pass to be filed (demo).'}),
  rec({code:'FA-007',name:'Workstation Table (Dummy)',category:'Furniture',location:'Admin Block',bookQty:12,physicalQty:12,status:'found',bookValue:240000}),
  rec({code:'FA-008',name:'Generator Set (Dummy)',category:'Electrical Installation',location:'Plant 2',bookQty:1,physicalQty:1,status:'damaged',bookValue:1100000,photos:[dummyPhoto],remarks:'Visible damage / not in working condition at verification (dummy).',managementResponse:'Dummy: maintenance review agreed (demo).'}),
  rec({code:'FA-009',name:'Forklift (Dummy)',category:'Vehicles',location:'Warehouse',bookQty:2,physicalQty:2,status:'found',tagging:true,bookValue:1400000,photos:[dummyPhoto]}),
  rec({code:'FA-010',name:'Server Rack (Dummy)',category:'Computers',location:'Admin Block',bookQty:4,physicalQty:4,status:'found',tagging:true,bookValue:800000}),
  rec({code:'FA-011',name:'Storage Rack (Dummy)',category:'Furniture',location:'Warehouse',bookQty:8,physicalQty:9,status:'excess',bookValue:160000,remarks:'1 excess rack found on floor, not in register (dummy).',managementResponse:'Dummy: register to be updated after approval (demo).'}),
  rec({code:'FA-012',name:'CCTV Camera (Dummy)',category:'Office Equipment',location:'Plant 1',bookQty:16,physicalQty:16,status:'found',bookValue:320000}),
  rec({code:'FA-013',name:'Transformer (Dummy)',category:'Electrical Installation',location:'Plant 1',bookQty:2,physicalQty:2,status:'found',tagging:true,bookValue:2000000,photos:[dummyPhoto]}),
  rec({code:'FA-014',name:'Old Lathe Machine (Dummy)',category:'Plant and Equipment',location:'Plant 2',bookQty:1,physicalQty:0,status:'not_found',bookValue:450000,remarks:'Asset not found at recorded location (dummy).',managementResponse:'Dummy: management to confirm disposal/transfer records (demo).'}),
  rec({code:'FA-015',name:'Conference Table (Dummy)',category:'Furniture',location:'Office',bookQty:2,physicalQty:2,status:'location_mismatch',bookValue:210000,remarks:'Found in Admin Block instead of Office (dummy).',managementResponse:'Dummy: location in register to be corrected (demo).'}),
  rec({code:'FA-016',name:'UPS System (Dummy)',category:'Electrical Installation',location:'Admin Block',bookQty:3,physicalQty:3,status:'found',tagging:true,bookValue:390000}),
  rec({code:'FA-017',name:'Delivery Van (Dummy)',category:'Vehicles',location:'Warehouse',bookQty:1,physicalQty:null,status:'pending',bookValue:950000,remarks:'Vehicle on route during visit; verification pending (dummy).'}),
  rec({code:'FA-018',name:'Photocopier (Dummy)',category:'Office Equipment',location:'Office',bookQty:2,physicalQty:null,status:'pending',bookValue:260000,remarks:'Locked cabin; verification pending (dummy).'}),
];
state.records = [...state.records.filter((r: any) => r.engagementId !== eng.id), ...rows];
eng.reviewStatus = 'Partner approved';
eng.signing = {...eng.signing, place: 'Vadodara (Dummy)', date: '2026-04-10', udin: 'DUMMYUDIN000000001', status: 'awaiting'};
state.partners[0].signature = sig('partner');

const t = totals(rows);
const vt = varianceTotals(rows, 'fixed');
const snapshot = {lines: vt.lines, verified: vt.verified, bookQty: vt.book, physicalQty: vt.physical,
  netVariance: vt.netQty, netVarianceAmount: vt.netAmount, shortageAmount: vt.shortageAmount,
  excessAmount: vt.excessAmount, grossVarianceAmount: vt.grossAmount,
  pendingBookQty: vt.pendingQty, exceptions: vt.exceptions, bookValue: vt.bookValue};
state.confirmations = [
  {id:'dummy-conf-daily', engagementId: eng.id, scope:'Daily / location-wise', location:'Plant 1',
   date:'2026-04-06', status:'Confirmed', repName:'Dummy Client Representative', designation:'Manager (Dummy)',
   department:'Finance (Dummy)', employeeId:'DUMMY-001', mobile:'', email:'', remarks:'Dummy daily confirmation for training (demo only).',
   signature: sig('client'), snapshot: {lines: 4, bookQty: 22, physicalQty: 22, varianceCounted: 0, exceptions: 1},
   createdAt:'2026-04-06T12:05:00.000Z'},
  {id:'dummy-conf-final', engagementId: eng.id, scope:'Final', location:'Demo Plant & Warehouse',
   date:'2026-04-07', status:'Confirmed with remarks', repName:'Dummy Client Representative', designation:'Manager (Dummy)',
   department:'Finance (Dummy)', employeeId:'DUMMY-001', mobile:'', email:'',
   remarks:'Dummy final confirmation after verification: exceptions and pending items as recorded in this report were discussed; management responses/actions as stated (demo only).',
   signature: sig('client'), snapshot, createdAt:'2026-04-07T11:42:00.000Z'},
];

// Sign exactly as the app does: only the dummy partner, PIN + dummy UDIN.
const signedRes = await trySign(state, eng.id, '246810', 'DUMMYUDIN000000001');
if (!signedRes.ok) throw new Error('dummy signing failed: ' + signedRes.error);
const s2 = signedRes.state;
const eng2 = s2.engagements.find((e: any) => e.id === eng.id);
const partner = s2.partners.find((p: any) => p.id === eng2.signing.partnerId);
const charts = buildReportCharts(s2, eng2, rows);
console.log('charts', charts.length, charts.map((c: any) => c.title).join(' | '));
console.log('totals', JSON.stringify(t));

const pdf = await makePdf(s2, eng2, rows, partner);
const xlsx = await makeExcel(s2, eng2, rows, partner);
const outDir = '/home/hatch/workspace/your_files/dummy-fixed-asset-reports';
mkdirSync(outDir, {recursive: true});
const suffix=process.env.PREVIEW_SUFFIX||'';
writeFileSync(`${outDir}/Dummy-Report-Example${suffix}.pdf`, Buffer.from(await pdf.arrayBuffer()));
writeFileSync(`${outDir}/Dummy-Variance-Report-Example${suffix}.xlsx`, Buffer.from(await xlsx.arrayBuffer()));
console.log('wrote', pdf.name, pdf.size, '|', xlsx.name, xlsx.size);
