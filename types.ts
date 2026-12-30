export type ModuleKind='fixed'|'inventory';
export type ReviewStatus='Draft'|'In progress'|'Submitted for review'|'Reviewed'|'Partner approved'|'Locked-final';
export type PhotoPolicy='optional'|'required_verified'|'required_exceptions';
/** Report date selector, available in BOTH modules. New-engagement defaults:
 *  fixed assets = 'period', inventory = 'as_on'; either can be switched. */
export type DateType='as_on'|'period';
export const defaultDateType=(module:ModuleKind):DateType=>module==='fixed'?'period':'as_on';

export interface Rec{id:string;engagementId:string;code:string;name:string;category:string;location:string;warehouse:string;uom:string;batch:string;serial:string;expiry:string;bookQty:number;physicalQty:number|null;rate:number|null;bookValue:number|null;status:string;tagging:boolean;assigned:string;remarks:string;managementResponse:string;clientBarcode:string;qrId:string;custom:Record<string,string>;photos:string[];history:{at:string;actor:string;detail:string;reason?:string}[];isExcess?:boolean;
 /** Sampling: true when this record is selected for verification (all records in 100% mode). */
 selectedForVerification?:boolean;selectionReason?:string}
export interface Confirmation{id:string;engagementId:string;scope:string;location:string;date:string;status:string;repName:string;designation:string;department:string;employeeId:string;mobile:string;email:string;remarks:string;signature:string;stamp?:string;snapshot:Record<string,number|string>;createdAt:string;changedAfter?:boolean}
export interface Signing{partnerId:string;place:string;date:string;udin:string;status:'none'|'awaiting'|'signed'|'changed_after_signing'|'revoked';signedAt?:string;snapshotHash?:string}

/** Point 6 — engagement control (per engagement). */
export interface AttendanceEntry{id:string;date:string;memberName:string;role:string;location:string;checkIn:string;checkOut:string;remarks:string}
export type BillingStatus='not_billed'|'billed'|'part_paid'|'paid'|'waived'|'not_applicable';
export interface EngagementControl{
 clientContactName:string;clientContactDesignation:string;clientContactEmail:string;clientContactMobile:string;
 siteContactName:string;siteContactDesignation:string;siteContactEmail:string;siteContactMobile:string;
 visitDates:string[];attendance:AttendanceEntry[];reportDueDate:string;
 billingStatus:BillingStatus;feesAmount:number|null;feesRemarks:string;siteAccessNotes:string}
export const emptyControl=():EngagementControl=>({clientContactName:'',clientContactDesignation:'',clientContactEmail:'',clientContactMobile:'',siteContactName:'',siteContactDesignation:'',siteContactEmail:'',siteContactMobile:'',visitDates:[],attendance:[],reportDueDate:'',billingStatus:'not_billed',feesAmount:null,feesRemarks:'',siteAccessNotes:''});

/** Point 7 — sampling / materiality configuration (per engagement). */
export type SamplingMode='full'|'sample';
export type SamplingMethod='materiality'|'top_value'|'random'|'stratified'|'risk_based'|'manual';
export interface SamplingConfig{
 mode:SamplingMode;method:SamplingMethod;
 materialityThreshold:number|null;
 coveragePercent:number;
 samplePercent:number;
 sampleSize:number|null;
 seed:string;
 manualCodes:string[];
 riskNote:string;
 generatedAt?:string;generatedBy?:string;changeReason?:string}
export const defaultSampling=():SamplingConfig=>({mode:'full',method:'materiality',materialityThreshold:null,coveragePercent:80,samplePercent:25,sampleSize:null,seed:'SMRP-2026',manualCodes:[],riskNote:''});

export interface Engagement{id:string;module:ModuleKind;clientName:string;site:string;asAt:string;
 dateType:DateType;periodFrom?:string;periodTo?:string;periodLabel?:string;
 reviewStatus:ReviewStatus;photoPolicy:PhotoPolicy;blindCount:boolean;tolerance:number;cutoff:Record<string,string>;signing:Signing;createdAt:string;isDummy?:boolean;
 control:EngagementControl;sampling:SamplingConfig;
 includeDetailedAnnexures?:boolean;
 /** Firm-level lifecycle (administrative; NOT part of the signed snapshot). */
 archived?:boolean;archivedAt?:string;archivedBy?:string;archiveReason?:string;
 retentionUntil?:string;retentionNote?:string;
 lastBackupAt?:string;lastBackupBy?:string;lastBackupFileName?:string}

/** Roles & assigned access. Admin/partner have broad (all-engagement) access;
 *  reviewer/verifier/viewer see ONLY engagements they are assigned to via
 *  engagementMembers. Mirrored in Supabase (profiles.role + engagement_members
 *  + RLS) — see supabase/migrations. */
export type Role='admin'|'partner'|'reviewer'|'verifier'|'viewer';
export const ROLES:Role[]=['admin','partner','reviewer','verifier','viewer'];
export interface TeamMember{id:string;name:string;email:string;role:Role;active?:boolean}
export interface EngagementMember{id:string;engagementId:string;memberId:string;role:Role;assignedBy?:string;assignedAt?:string}

/** Editable report template wording (per module). Partner/admin only.
 *  Included in every report and in the signing snapshot: editing wording
 *  after partner signing invalidates the signature. */
export interface ReportTemplate{id:string;module:ModuleKind;scope:string;methodology:string;limitations:string;remarks:string;updatedBy?:string;updatedAt?:string}
export const defaultReportTemplate=(module:ModuleKind):ReportTemplate=>module==='fixed'
 ?{id:'template-fixed',module,scope:'Physical verification of fixed assets as per the register provided by the client, covering existence, location and tagging of assets at the site(s) stated in this report.',
   methodology:'Assets were physically sighted and agreed to the register; asset codes/tags, locations and quantities were recorded on site. Variances were discussed with client personnel present during verification.',
   limitations:'Verification was limited to assets made available and locations accessible during the visit. Ownership, valuation, impairment and condition beyond visible inspection were not examined. Assets held at third-party locations are covered only to the extent of confirmations received.',
   remarks:'Exceptions, if any, are listed in this report with management responses where provided. Management actions arising from this verification are tracked in the annexure.'}
 :{id:'template-inventory',module,scope:'Physical verification of inventory as per the stock records provided by the client, covering quantities on hand at the warehouse(s)/location(s) stated in this report.',
   methodology:'Inventory lines were physically counted/weighed/measured as applicable and agreed to book quantities. Cut-off documents and stock held by third parties were recorded as stated in this report.',
   limitations:'Verification was limited to stock made available and locations accessible during the count. Ownership, valuation, obsolescence provisioning and quality/condition beyond visible inspection were not examined. Stock held by third parties is covered only to the extent of confirmations received.',
   remarks:'Shortages, excesses and other exceptions, if any, are listed in this report with management responses where provided. Management actions arising from this verification are tracked in the annexure.'};
export const defaultReportTemplates=():ReportTemplate[]=>[defaultReportTemplate('fixed'),defaultReportTemplate('inventory')];

/** Acceptance checklist progress (firm-level; see ACCEPTANCE_CHECKLIST.md). */
export interface AcceptanceItemState{id:string;done:boolean;doneBy?:string;doneAt?:string;note?:string}
export interface Partner{id:string;name:string;designation:string;membership:string;email:string;signature:string;active:boolean;isDefault:boolean;size:number;pinSalt:string;pinHash:string;failed:number;lockedUntil?:string;isDummy?:boolean}
export interface Audit{id:string;at:string;actor:string;action:string;detail:string;engagementId?:string}
export interface Template{id:string;name:string;module:ModuleKind;mapping:Record<string,string>}

/** Point 5 — management action tracker. 'overdue' is derived, never stored. */
export type ActionStatus='open'|'in_progress'|'closed';
export interface ManagementAction{id:string;engagementId:string;action:string;owner:string;dueDate:string;status:ActionStatus;
 closureEvidenceNote:string;closureEvidenceFileName:string;closureEvidenceData?:string;closedDate?:string;
 sourceRef:string;createdAt:string;updatedAt:string}

/** Point 8 — third-party confirmations (stock/assets held by others). */
export type ThirdPartyHolderType='job_worker'|'warehouse_keeper'|'transporter'|'customer'|'supplier'|'bank'|'other';
export type ThirdPartyStatus='not_requested'|'requested'|'partially_received'|'received'|'not_received'|'waived';
export interface ThirdPartyConfirmation{id:string;engagementId:string;holderType:ThirdPartyHolderType;holderName:string;location:string;
 contactName:string;contactEmail:string;contactMobile:string;itemsDescription:string;qty:number|null;uom:string;value:number|null;
 requestedDate:string;receivedDate:string;status:ThirdPartyStatus;evidenceNote:string;evidenceFileName:string;evidenceData?:string;
 followUpDate:string;followUpNote:string;createdAt:string;updatedAt:string}

export type CompletedSourceKind='excel'|'csv'|'paper_photo'|'pdf'|'ocr_text'|'manual';
export type CompletedRowDecision='pending'|'accepted'|'rejected';
export interface CompletedImportRow{id:string;sourceRow:number;raw:Record<string,string>;code:string;name:string;serial:string;batch:string;
 physicalQty:number|null;status:string;location:string;warehouse:string;remarks:string;verifier:string;verifiedDate:string;tagging:boolean|null;
 matchedRecordId:string;matchCandidates:string[];confidence:number;uncertain:boolean;uncertaintyReasons:string[];decision:CompletedRowDecision;corrected?:boolean}
export interface CompletedImportBatch{id:string;engagementId:string;sourceKind:CompletedSourceKind;fileName:string;fileType:string;fileSize:number;
 sourceData?:string;sourceStoragePath?:string;status:'review'|'ocr_queued'|'applied'|'discarded';ocrStatus:'not_required'|'queued'|'processing'|'done'|'failed'|'manual';
 ocrText?:string;mapping:Record<string,string>;rows:CompletedImportRow[];createdAt:string;createdBy:string;appliedAt?:string;appliedBy?:string;applyNote?:string}
export interface AppState{engagements:Engagement[];records:Rec[];partners:Partner[];confirmations:Confirmation[];audit:Audit[];templates:Template[];team:TeamMember[];
 managementActions:ManagementAction[];thirdPartyConfirmations:ThirdPartyConfirmation[];
 engagementMembers:EngagementMember[];reportTemplates:ReportTemplate[];
 /** Demo-mode acting user (team member id). In live mode the Supabase Auth
  *  profile determines identity/role; this field is ignored there. */
 currentUserId:string;acceptanceChecklist:AcceptanceItemState[];completedImports:CompletedImportBatch[]}
export const uid=()=>crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now().toString(36);
export const emptySigning=():Signing=>({partnerId:'',place:'',date:new Date().toISOString().slice(0,10),udin:'',status:'none'});
