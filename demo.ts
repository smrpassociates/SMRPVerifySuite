import type {AppState,Engagement,Rec} from '../types';
import {defaultReportTemplates,defaultSampling,emptyControl,emptySigning,uid} from '../types';
import {snapshotExtrasFor,snapshotHash} from './features';
import {hashPin} from './core';
// Dummy signature image (text-based SVG) — no real signature.
const dummySig='data:image/svg+xml;base64,'+btoa('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="90"><text x="10" y="55" font-family="cursive" font-size="34" fill="#222">Dummy Partner</text></svg>');
function rec(engagementId:string,p:Partial<Rec>):Rec{return{id:uid(),engagementId,code:'',name:'',category:'',location:'',warehouse:'',uom:'Nos',batch:'',serial:'',expiry:'',bookQty:1,physicalQty:null,rate:null,bookValue:null,status:'pending',tagging:false,assigned:'',remarks:'',managementResponse:'',clientBarcode:'',qrId:'SMRP-'+uid().slice(0,8).toUpperCase(),custom:{},photos:[],history:[],selectedForVerification:true,selectionReason:'100% verification',...p};}
export async function demoState():Promise<AppState>{
 const fa=uid(),inv=uid(),faPrev=uid(),invPrev=uid(),other=uid(),archivedEng=uid(),partnerId=uid();
 const adminId=uid(),partnerUserId=uid(),reviewerId=uid(),verifierId=uid(),viewerId=uid();
 const dummyPhoto='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';const salt='dummy-salt-only';const now=new Date().toISOString();
 // Dummy examples only. Fixed defaults to a period report with a materiality
 // sample; inventory defaults to an as-on report with 100% verification.
 const engagements:Engagement[]=[
  {id:fa,module:'fixed',clientName:'Dummy Client Ltd (Demo data)',site:'Demo Plant & Warehouse',asAt:'2026-03-31',
   dateType:'period',periodFrom:'2025-04-01',periodTo:'2026-03-31',periodLabel:'',
   reviewStatus:'In progress',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{},
   signing:{...emptySigning(),partnerId,place:'Vadodara (Dummy)',udin:'DUMMYUDIN000000001',status:'awaiting'},createdAt:now,isDummy:true,
   control:{...emptyControl(),clientContactName:'Dummy Finance Head',clientContactDesignation:'CFO (Dummy)',clientContactEmail:'dummy.client@example.invalid',
    siteContactName:'Dummy Plant Manager',siteContactDesignation:'Plant Manager (Dummy)',siteContactEmail:'dummy.site@example.invalid',
    visitDates:['2026-04-06','2026-04-07'],reportDueDate:'2026-04-30',billingStatus:'billed',feesAmount:50000,feesRemarks:'Dummy fees — demo only',
    siteAccessNotes:'Dummy: report to demo security gate; PPE required in Plant 1.',
    attendance:[{id:uid(),date:'2026-04-06',memberName:'Demo Verifier 1',role:'verifier',location:'Demo Plant',checkIn:'09:30',checkOut:'17:30',remarks:'Dummy attendance'},
                {id:uid(),date:'2026-04-07',memberName:'Demo Reviewer',role:'reviewer',location:'Demo Plant',checkIn:'10:00',checkOut:'16:00',remarks:'Dummy attendance'}]},
   sampling:{...defaultSampling(),mode:'sample',method:'materiality',materialityThreshold:200000,seed:'DUMMY-SEED-1',generatedAt:now,generatedBy:'Demo Reviewer'}},
  {id:inv,module:'inventory',clientName:'Dummy Client Ltd — Inventory (Demo data)',site:'Demo Warehouse',asAt:'2026-03-31',
   dateType:'as_on',periodFrom:'',periodTo:'2026-03-31',periodLabel:'',
   reviewStatus:'Submitted for review',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{lastGrn:'GRN-DUMMY-001',lastIssue:'ISS-DUMMY-001'},
   signing:{...emptySigning(),partnerId,place:'Vadodara (Dummy)',udin:'DUMMYUDIN000000001',status:'awaiting'},createdAt:now,isDummy:true,
   control:{...emptyControl(),clientContactName:'Dummy Stores Head',clientContactDesignation:'Stores Manager (Dummy)',
    siteContactName:'Dummy Warehouse In-charge',visitDates:['2026-03-31'],reportDueDate:'2026-04-15',billingStatus:'not_billed',
    siteAccessNotes:'Dummy: warehouse entry register at demo gate.',
    attendance:[{id:uid(),date:'2026-03-31',memberName:'Demo Verifier 1',role:'verifier',location:'Demo Warehouse',checkIn:'09:00',checkOut:'18:00',remarks:'Dummy attendance'}]},
   sampling:defaultSampling()},
  // Dummy multi-year history for the Firm dashboard / analytics (demo only).
  {id:faPrev,module:'fixed',clientName:'Dummy Client Ltd (Demo data)',site:'Demo Plant & Warehouse',asAt:'2025-03-31',
   dateType:'period',periodFrom:'2024-04-01',periodTo:'2025-03-31',periodLabel:'',
   reviewStatus:'Partner approved',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{},
   signing:{...emptySigning(),partnerId,place:'Vadodara (Dummy)',date:'2025-04-20',udin:'DUMMYUDIN000000001',status:'signed',signedAt:'2025-04-20T10:00:00.000Z'},createdAt:now,isDummy:true,
   lastBackupAt:now,lastBackupBy:'Demo Admin',lastBackupFileName:'dummy-backup-fy2024-25.zip',
   control:{...emptyControl(),reportDueDate:'2025-04-30',billingStatus:'paid',visitDates:['2025-04-08']},
   sampling:defaultSampling()},
  {id:invPrev,module:'inventory',clientName:'Dummy Client Ltd — Inventory (Demo data)',site:'Demo Warehouse',asAt:'2025-03-31',
   dateType:'as_on',periodFrom:'',periodTo:'2025-03-31',periodLabel:'',
   reviewStatus:'Reviewed',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{},
   signing:{...emptySigning(),partnerId,place:'Vadodara (Dummy)',udin:'DUMMYUDIN000000001',status:'awaiting'},createdAt:now,isDummy:true,
   control:{...emptyControl(),reportDueDate:'2025-04-15',billingStatus:'paid',visitDates:['2025-03-31']},
   sampling:defaultSampling()},
  {id:other,module:'inventory',clientName:'Dummy Retail Ltd (Demo data)',site:'Dummy Retail Warehouse',asAt:'2026-03-31',
   dateType:'as_on',periodFrom:'',periodTo:'2026-03-31',periodLabel:'',
   reviewStatus:'Submitted for review',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{},
   signing:{...emptySigning(),partnerId,place:'Vadodara (Dummy)',udin:'',status:'none'},createdAt:now,isDummy:true,
   control:{...emptyControl(),reportDueDate:'2026-04-20',billingStatus:'not_billed',visitDates:['2026-03-31']},
   sampling:defaultSampling()},
  {id:archivedEng,module:'fixed',clientName:'Dummy Legacy Ltd (Demo data)',site:'Dummy Legacy Plant',asAt:'2024-03-31',
   dateType:'period',periodFrom:'2023-04-01',periodTo:'2024-03-31',periodLabel:'',
   reviewStatus:'Locked-final',photoPolicy:'optional',blindCount:false,tolerance:0,cutoff:{},
   signing:{...emptySigning(),partnerId,place:'Vadodara (Dummy)',date:'2024-04-18',udin:'DUMMYUDIN000000001',status:'signed',signedAt:'2024-04-18T10:00:00.000Z'},createdAt:now,isDummy:true,
   archived:true,archivedAt:'2024-05-01T10:00:00.000Z',archivedBy:'Demo Admin',archiveReason:'Dummy: engagement completed and archived (demo)',
   retentionUntil:'2026-01-01',retentionNote:'Dummy retention example (demo only)',
   lastBackupAt:'2024-05-01T10:00:00.000Z',lastBackupBy:'Demo Admin',lastBackupFileName:'dummy-backup-legacy.zip',
   control:{...emptyControl(),reportDueDate:'2024-04-30',billingStatus:'paid'},
   sampling:defaultSampling()}];
 const records=[
  rec(fa,{code:'FA-001',name:'CNC Machine (Dummy)',category:'Plant and Equipment',location:'Plant 1',bookQty:2,physicalQty:2,status:'found',tagging:true,bookValue:1500000,photos:[dummyPhoto],custom:{'Client Cost Centre':'CC-100'},selectionReason:'Book value ≥ materiality threshold 200000'}),
  rec(fa,{code:'FA-002',name:'Laptop (Dummy)',category:'Computers',location:'Office',bookQty:10,physicalQty:9,status:'shortage',bookValue:550000,selectionReason:'Book value ≥ materiality threshold 200000'}),
  rec(fa,{code:'FA-003',name:'Office Chair (Dummy)',category:'Furniture',location:'Office',bookQty:20,physicalQty:null,bookValue:120000,selectedForVerification:false,selectionReason:''}),
  rec(inv,{code:'RM-001',name:'Steel Rod (Dummy)',category:'Raw Material',warehouse:'WH-A / Rack 1',uom:'Kg',batch:'B-DUMMY-1',bookQty:500.5,physicalQty:498,status:'shortage',rate:62,bookValue:31031,photos:[dummyPhoto],custom:{'Client Bin Code':'BIN-77'}}),
  rec(inv,{code:'FG-001',name:'Finished Goods Carton (Dummy)',category:'Finished Goods',warehouse:'WH-B',uom:'Carton',bookQty:100,physicalQty:102,status:'excess',rate:900,bookValue:90000}),
  rec(inv,{code:'SP-001',name:'Bearing (Dummy)',category:'Stores & Spares',warehouse:'WH-A',uom:'Pcs',bookQty:40,physicalQty:null,rate:450,bookValue:18000}),
  rec(faPrev,{code:'FA-001',name:'CNC Machine (Dummy, prior year)',category:'Plant and Equipment',location:'Plant 1',bookQty:2,physicalQty:2,status:'found',tagging:true,bookValue:1400000,photos:[dummyPhoto]}),
  rec(faPrev,{code:'FA-002',name:'Laptop (Dummy, prior year)',category:'Computers',location:'Office',bookQty:10,physicalQty:10,status:'found',bookValue:600000}),
  rec(invPrev,{code:'RM-001',name:'Steel Rod (Dummy, prior year)',category:'Raw Material',warehouse:'WH-A / Rack 1',uom:'Kg',bookQty:420,physicalQty:420,status:'found',rate:60,bookValue:25200}),
  rec(other,{code:'RT-001',name:'Dummy Retail Carton',category:'Finished Goods',warehouse:'Retail WH-1',uom:'Carton',bookQty:250,physicalQty:247,status:'shortage',rate:500,bookValue:125000}),
  rec(other,{code:'RT-002',name:'Dummy Retail Pallet',category:'Packing Material',warehouse:'Retail WH-1',uom:'Pallet',bookQty:30,physicalQty:30,status:'found',rate:800,bookValue:24000,photos:[dummyPhoto]}),
  rec(archivedEng,{code:'LG-001',name:'Dummy Legacy Machine',category:'Plant and Equipment',location:'Legacy Plant',bookQty:1,physicalQty:1,status:'found',tagging:true,bookValue:900000})];
 const state:AppState={engagements,records,
 partners:[{id:partnerId,name:'DUMMY — Dummy Partner',designation:'Partner',membership:'DUMMY-000000',email:'dummy@example.invalid',signature:dummySig,active:true,isDefault:true,size:180,pinSalt:salt,pinHash:await hashPin('246810',salt),failed:0,isDummy:true}],
 confirmations:[{id:uid(),engagementId:fa,scope:'Final',location:'Demo Plant',date:'2026-03-31',status:'Confirmed',repName:'Dummy Client Representative',designation:'Manager',department:'Finance',employeeId:'DUMMY',mobile:'',email:'',remarks:'Dummy confirmation for training',signature:dummySig,snapshot:{lines:3,verified:2,bookQty:32,physicalQty:11,netVariance:-1,netVarianceAmount:-55000,shortageAmount:55000,excessAmount:0,grossVarianceAmount:55000,pendingBookQty:20,exceptions:1,bookValue:2170000},createdAt:now}],
 audit:[{id:uid(),at:now,actor:'system',action:'demo',detail:'Dummy demo data loaded. Dummy PIN 246810 / UDIN DUMMYUDIN000000001 work only here.'}],
 templates:[],team:[
  {id:adminId,name:'Demo Admin',email:'dummy.admin@example.invalid',role:'admin',active:true},
  {id:partnerUserId,name:'Demo Partner User',email:'dummy.partner@example.invalid',role:'partner',active:true},
  {id:reviewerId,name:'Demo Reviewer',email:'dummy.reviewer@example.invalid',role:'reviewer',active:true},
  {id:verifierId,name:'Demo Verifier 1',email:'dummy.verifier@example.invalid',role:'verifier',active:true},
  {id:viewerId,name:'Demo Viewer',email:'dummy.viewer@example.invalid',role:'viewer',active:true}],
 engagementMembers:[
  // Reviewer/verifier/viewer see ONLY these assigned engagements (demo).
  ...[fa,inv].flatMap(engagementId=>[
   {id:uid(),engagementId,memberId:reviewerId,role:'reviewer' as const,assignedBy:'Demo Admin',assignedAt:now},
   {id:uid(),engagementId,memberId:verifierId,role:'verifier' as const,assignedBy:'Demo Admin',assignedAt:now},
   {id:uid(),engagementId,memberId:viewerId,role:'viewer' as const,assignedBy:'Demo Admin',assignedAt:now}]),
  {id:uid(),engagementId:faPrev,memberId:reviewerId,role:'reviewer',assignedBy:'Demo Admin',assignedAt:now},
  {id:uid(),engagementId:other,memberId:reviewerId,role:'reviewer',assignedBy:'Demo Admin',assignedAt:now}],
 reportTemplates:defaultReportTemplates(),currentUserId:adminId,acceptanceChecklist:[],completedImports:[],
 managementActions:[
  {id:uid(),engagementId:fa,action:'Dummy: trace 1 missing laptop (FA-002) and update custodian register',owner:'Dummy IT Head',dueDate:'2026-04-15',status:'open',closureEvidenceNote:'',closureEvidenceFileName:'',sourceRef:'FA-002 shortage',createdAt:now,updatedAt:now},
  {id:uid(),engagementId:fa,action:'Dummy: affix QR tags on Plant 1 equipment',owner:'Dummy Plant Manager',dueDate:'2027-01-31',status:'in_progress',closureEvidenceNote:'',closureEvidenceFileName:'',sourceRef:'Tagging review',createdAt:now,updatedAt:now},
  {id:uid(),engagementId:inv,action:'Dummy: reconcile excess finished-goods cartons (FG-001)',owner:'Dummy Stores Head',dueDate:'2026-04-10',status:'closed',closureEvidenceNote:'Dummy closure: recount sheet signed by stores (demo evidence)',closureEvidenceFileName:'dummy-recount-evidence.pdf',closedDate:'2026-04-09',sourceRef:'FG-001 excess',createdAt:now,updatedAt:now},
  {id:uid(),engagementId:other,action:'Dummy: investigate 3 missing retail cartons (RT-001)',owner:'Dummy Retail Manager',dueDate:'2026-04-12',status:'open',closureEvidenceNote:'',closureEvidenceFileName:'',sourceRef:'RT-001 shortage',createdAt:now,updatedAt:now}],
 thirdPartyConfirmations:[
  {id:uid(),engagementId:inv,holderType:'job_worker',holderName:'Dummy Job Worker (Demo)',location:'Demo Industrial Estate',contactName:'Dummy Proprietor',contactEmail:'dummy.jobworker@example.invalid',contactMobile:'',itemsDescription:'Dummy steel rods sent for processing',qty:120,uom:'Kg',value:7440,requestedDate:'2026-04-01',receivedDate:'2026-04-05',status:'received',evidenceNote:'Dummy signed confirmation received (demo)',evidenceFileName:'dummy-third-party-confirmation.pdf',followUpDate:'',followUpNote:'',createdAt:now,updatedAt:now},
  {id:uid(),engagementId:fa,holderType:'warehouse_keeper',holderName:'Dummy External Warehouse (Demo)',location:'Demo Godown',contactName:'Dummy Godown Keeper',contactEmail:'',contactMobile:'',itemsDescription:'Dummy office furniture stored off-site',qty:20,uom:'Nos',value:120000,requestedDate:'2026-04-02',receivedDate:'',status:'requested',evidenceNote:'',evidenceFileName:'',followUpDate:'2026-04-09',followUpNote:'Dummy follow-up: reminder sent (demo)',createdAt:now,updatedAt:now},
  {id:uid(),engagementId:other,holderType:'transporter',holderName:'Dummy Transporter (Demo)',location:'Dummy Transit Hub',contactName:'Dummy Dispatcher',contactEmail:'',contactMobile:'',itemsDescription:'Dummy retail cartons in transit',qty:25,uom:'Carton',value:12500,requestedDate:'2026-04-02',receivedDate:'',status:'requested',evidenceNote:'',evidenceFileName:'',followUpDate:'2026-04-08',followUpNote:'Dummy follow-up (demo)',createdAt:now,updatedAt:now}]};
 // Bind dummy signed engagements to the real snapshot hash (incl. template
 // wording) so they behave exactly like partner-signed finals in demo.
 state.engagements=state.engagements.map(e=>e.signing.status==='signed'
  ?{...e,signing:{...e.signing,snapshotHash:snapshotHash(e,state.records.filter(r=>r.engagementId===e.id),snapshotExtrasFor(state,e.id))}}:e);
 return state;}
