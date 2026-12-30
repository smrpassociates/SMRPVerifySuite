# Handoff: SMRP VerifySuite — build, deploy and push to private GitHub

## How to use this file (owner)

1. Upload the ZIP/folder containing this file to Claude or Lovable, or unzip
   it into a **private** GitHub repository first and connect the tool to that
   repository. If the tool cannot accept a ZIP, create the private repo,
   upload the unzipped files, then connect it.
2. Copy everything inside the prompt block below and paste it as your first
   message. Fill in the bracketed items only if you already know them —
   otherwise the builder must ask you; it must not guess the firm domain,
   team emails, or hosting account.
3. **Never** paste a Supabase service-role key, GitHub token, password,
   partner PIN, real UDIN, real signature, or a real client register into a
   chat or repository. Secrets go only into the provider's secure
   environment-variable/secret settings. Client registers are imported by an
   admin after deployment — they are intentionally not in this package.
4. Do not accept handover until the acceptance checklist at the end of the
   prompt passes, including the strict partner-signing tests.

---

## Copy-paste prompt for Claude / Lovable

```text
I am giving you the complete source code of an existing app in this
ZIP/folder/repository: "SMRP VerifySuite — Fixed Asset & Inventory Physical
Verification", created by SMRP & Associates LLP. Please do not rebuild it
from scratch or discard working features. Review the code first, run it, fix
any build/runtime issues, complete it to the specification below, deploy it
as a standalone phone web app (PWA) for my team, and push the final code to
a PRIVATE GitHub repository under my account/organisation.

FIRST, READ THESE FILES IN THE PACKAGE AND TREAT THEM AS THE SPEC:
- LIVE_APP_PARITY_CHECKLIST.md  (mandatory parity + acceptance tests)
- README.md                     (deployment guide, roles, schema contract)
- supabase/migrations/001_schema.sql + 002_firm_analytics_roles.sql
  (database, RLS, signing RPCs, buckets; 002 = section 15 of 001 for
  databases that already applied an earlier 001; both idempotent)
- ACCEPTANCE_CHECKLIST.md       (acceptance tests; also in-app Firm tab)
- .env.example                  (environment variables)

WHAT THE APP IS
A mobile-first PWA my CA firm's team uses on phones at client sites,
independently of any AI assistant, for physical verification of (1) fixed
assets and (2) inventory, as separate modules/engagements/reports. It must
import any client's Excel/CSV register format without losing columns, and
produce a professional SMRP-branded graphical PDF report plus a branded
Excel book-vs-physical variance report. Permanent "Created by SMRP &
Associates LLP" attribution in the app, reports and QR labels (not in
WhatsApp/email share text) with no editable setting to remove it. SMRP branding: logo
left-aligned (smaller in generated reports), Roboto Slab font,
charcoal/grey/red/orange theme (#434242, #5B5B5B, #E00320, #FF6600).
Office address must print in the footer ONLY on the first page of the
report (both modules; never in header/every page): SMRP & ASSOCIATES LLP /
Chartered Accountants / 401, 402, 413-416, Vihav Supremus II, Near Ward
No. 11, / Diwalipura, Vadodara – 390007 GJ IN | www.smrp.in |
connect@smrp.in / VADODARA | HALOL | MUMBAI. PDF page-1 footer only;
Excel Summary different-first-page print footer only; on-screen Report
shown once; later pages/sheets normal Created-by/page footer only.
Partner QR images from any brand pack are NOT to be used unless I ask.

EXISTING STACK IN THE PACKAGE
- Vite + React + TypeScript; Supabase JS (Auth, Postgres, private Storage)
- SheetJS (xlsx) for register parsing in the browser
- PWA manifest + service worker; Vitest tests
- supabase/migrations/001_schema.sql: profiles with roles
  admin/partner/reviewer/verifier/viewer, allowed-domain gate
  (app_allowed_domains()), engagements (module fixed|inventory), records
  (custom jsonb for unlimited client columns, free/custom UOM,
  location/warehouse/rack/bin, book_qty/physical_qty/variance, status,
  photos), record_photos, client_confirmations, partner_signatories,
  report_signing, pin_reset_tokens, import_templates, audit_log
  (append-only), engagement_members (assigned access), report_templates,
  acceptance_checklist, engagement archive/retention/backup columns,
  engagement_summary analytics view (security_invoker), private
  storage buckets asset-photos and signatures, full RLS, and RPCs
  create_report_signing_draft / sign_report / revoke_report_signing /
  set_partner_pin / reset_partner_pin_with_token / admin_set_profile_role /
  log_audit_event / app_snapshot_hash / delete_engagement_retention.
- Demo mode with clearly labelled DUMMY data when Supabase env vars are
  absent. Actual client data is loaded only after going live.

NON-NEGOTIABLE RULES
1. Repository PRIVATE. No client data, credentials, API secrets,
   service-role keys, real signatures, real PINs or real UDINs in code,
   commits, seeds, tests, screenshots or chat. Dummy data only in the
   package; dummy training credentials, if any, must work only on dummy
   engagements and be clearly labelled.
2. Production data lives in a firm-owned Supabase project. Buckets
   asset-photos and signatures stay PRIVATE; files are served only via
   short-lived signed URLs. Paths: asset-photos/<engagement_id>/<record_id>/
   <file>; signatures/partner/<profile_id>/<file>;
   signatures/client/<engagement_id>/<file>.
3. Sign-in: Google OAuth and/or email magic link/OTP, restricted to my firm
   email domain in BOTH the SQL app_allowed_domains() and
   VITE_ALLOWED_EMAIL_DOMAIN. I will provide the domain; do not guess it.
   Roles admin/partner/reviewer/verifier/viewer enforced in RLS, not only UI.
   ASSIGNED ACCESS: admin/partner broad (all engagements);
   reviewer/verifier/viewer ONLY engagements assigned in engagement_members
   (effective role = lesser of global and assigned; assignment never
   elevates). Viewer read-only; verifier cannot import/setup/sampling/
   control/review/signing-draft/archive/delete/template-edit; reviewer
   (assigned) manages engagement/import/review; archive/lock/retention/
   delete, member assignment and report-template wording are admin/partner
   only. Analytics/reminders/audit/storage follow the same access. Do not
   weaken these RLS/storage policies.
4. PARTNER SIGNING IS STRICT AND SERVER-SIDE — do not weaken it:
   - Selecting a partner in the dropdown only creates an "Awaiting partner
     signature" draft via create_report_signing_draft(). Draft PDF/Excel/Word is
     unsigned and watermarked, with NO signature image and no UDIN.
   - Only the selected partner, signed in as themself with role 'partner',
     can sign, via sign_report() with their own private PIN (6-10 digits)
     and an 18-character UDIN confirmed at signing. UDIN prints below the
     membership number on the final PDF/Excel/Word. Blank/invalid UDIN blocks
     final signing.
   - PINs are bcrypt-hashed server-side (pgcrypto crypt/gen_salt) in
     pin_hash/pin_salt, which are never granted to API roles. NEVER read,
     compare, log or store a PIN in the frontend. partner_signatories
     "select *" fails by design: select explicit safe columns or use the
     partner_signatories_safe view.
   - All signing/PIN RPCs return jsonb {ok, error, ...}; check ok and show
     the error (wrong_pin with attempts_remaining, pin_locked after 5
     failures for 15 minutes, partner_only, invalid_udin,
     data_changed_since_draft, pin_not_set). Wrong PIN and another
     partner's PIN must fail. Admin/team cannot view or reset a PIN.
   - Forgot PIN only via registered email: an Edge Function (service role)
     verifies an email OTP to the partner's registered email, calls
     request_partner_pin_reset() (service-role only), and emails the
     single-use 30-minute token; the partner redeems it with
     reset_partner_pin_with_token(). Build this Edge Function; keep the
     service-role key only in Supabase/host secrets.
   - Partner signature images are readable only by that partner (storage
     RLS). The signed final report for the team is generated in the signing
     partner's session, or by an Edge Function that first verifies
     report_signing.status='signed' and the snapshot hash. Never make the
     signatures bucket public or copy signature images into team storage.
   - Any later change to records/engagement (including report date
     type/dates/label, engagement control, sampling config/selection),
     confirmations, management actions, team attendance, third-party
     confirmations or report template wording, or revocation
     (partner + PIN + reason via revoke_report_signing()), invalidates the
     signing in the database and blocks final export until re-signed.
     Audit-log signing requests, failed attempts (without PIN), signing,
     revocation, re-signing, report generation and sharing.
5. Preserve/complete these workflows (see parity checklist for detail):
   - Engagements per client/module; team members + individual/bulk
     allocation; review workflow Draft -> In progress -> Submitted for
     review -> Reviewed -> Partner approved -> Locked-final, exception
     queue, mandatory return/unlock reasons.
   - Import any format: sheet selection, heading-row detection under title
     rows, auto + manual column mapping, TOTAL/subtotal skipping, repeated
     codes kept separate, unlimited custom columns preserved, custom UOM
     grouped without cross-unit totalling, UOM master/conversion, mapping
     templates, report-column selector, reconciliation preview, append vs
     replace with warning.
   - Verify/count: location/warehouse, book vs physical counts/quantities/
     variances, decimal + multiple counts, recount, blind count, cut-off,
     shortage/excess/damaged/expired/obsolete/mismatch/location-mismatch,
     tagging, remarks, verifier, timestamp; mandatory reason for changes
     after verification/counting with history/change log.
   - Photos optional by default for both modules (policy: optional /
     required-for-verified / required-for-exceptions), camera/gallery,
     resize/compress, thumbnails, enlarge, replace/delete, no-photo flags.
   - Barcode/QR: stable QR tag IDs, printable SMRP labels, client barcode
     recording, camera scanning where supported + manual lookup.
   - Client Confirmation & Signature: daily/location-wise/final, frozen
     snapshot, representative details, mandatory declaration + signature,
     optional stamp/GPS, locked history, reconfirmation-required after
     later changes, PDF annexure + Excel confirmation sheet.
   - Report date selector in BOTH modules: dateType 'as_on' | 'period',
     new-engagement defaults fixed='period', inventory='as_on', switchable
     in Setup + Report + creation. Exact wording everywhere (headings, PDF,
     Excel, Word, WhatsApp/email text, subject, summary): "as on 31 March
     2026" or "for the period 1 April 2025 to 31 March 2026" / label
     "for the period FY 2025-26" (never duplicate "for the period"). Share
     text stays short with no counts/Powered-by/UDIN. Date type/dates/label
     change after partner signing invalidates signing (frontend snapshot +
     SQL engagements.report_date_type trigger/hash; upgrade backfill infers
     period when a label/from-date was stored, else as_on, and must not by
     itself invalidate a signed report).
   - Management action tracker: CRUD per engagement (action, owner/
     responsible, due date, Open/In progress/Closed with Overdue derived,
     source ref, closure evidence note + photo/file attachment), dashboard
     counts incl. overdue, PDF/Excel/Word annexure, backup/restore JSON.
     Supabase: management_actions (+ evidence storage path in private
     asset-photos bucket), RLS read=firm roles/write=writers/delete=reviewers.
   - Engagement control: client contact, site contact, visit dates, team
     attendance entries, report due date, billing/fees status (+amount/
     remarks), site access notes; UI + dashboard + report summary (billing/
     fees on dashboard + Excel Engagement Control sheet) + backup/restore.
     Supabase: control/sampling columns on engagements + team_attendance.
   - Sampling/materiality: mode 100% or sample; methods materiality
     threshold, top-value coverage %, random reproducible (seed), stratified
     category/location, risk-based, manual specific codes. Selected flag +
     reason on records (records.selected_for_verification/selection_reason),
     Verify selected-only filter, coverage count/value overall + by
     category/location, regenerate/change after verification started needs
     a reason (audit), methodology + limitation in PDF/Excel/Word/dashboard.
     Dummy examples only in demo data.
   - Third-party confirmations: CRUD holder type/name/location/contact,
     items/qty/UOM/value, requested/received dates/status, evidence note/
     attachment, follow-up/pending + overdue follow-ups; dashboard + report
     annexure PDF/Excel/Word + backup/restore. Supabase:
     third_party_confirmations with same RLS model.
   - Draft vs final graphical reports (both modules): draft/final ONLY by
     partner signing status. Draft (unsigned) = EXACTLY 3 graphs (status
     donut, book vs physical by category, exceptions) on-screen/PDF/Word/
     Excel, DRAFT — UNSIGNED, no partner signature/name/UDIN. Final
     (partner-signed) = v8 approved format, 3–5 pages (Client Details
     page 1, KPI tiles, Variance Summary qty & amount, Pending Qty
     separate — Book = Physical + Shortage − Excess + Pending,
     valuation basis WDV/unit or book rate/unit, excess-not-in-books
     estimated or “value to be ascertained”, Key Findings, Conclusion,
     no Partner-Signed/review-status banner on page 1) with
     4 important graphs distributed within sections, table below each
     (Verification Progress, Category, Location/Warehouse, Exceptions)
     on-screen/PDF/Word/Excel (structured Excel: Summary first,
     Variance Summary, Detailed Variance formulas + cached values,
     Graphical Dashboard graph+table, Chart Data). Same data everywhere.
   - Firm tab: cross-engagement analytics (clients/years/modules/review/
     signing filters + grouping + CSV/Excel/PDF export), reminders centre
     (due reports/actions/third-party/review/backup/retention/
     reconfirmation/changed-after-signing), archive/lock, retention/delete
     controls, backup status, merged audit view, team-role + assignment
     management, editable report template wording (scope/methodology/
     limitations/remarks per module, partner/admin only, in all reports,
     edit after signing invalidates), acceptance checklist UI. Dummy
     multi-year engagements only in demo.
   - Duplicate warnings on import (code/serial/barcode/exact/existing/blank;
     acknowledgement required; lines kept separate) and large-register
     safeguards (warn >2,000 rows, block >10,000, Verify pagination
     50/page, PDF/Word annexure cap 1,000 rows, QR labels cap 1,000).
   - EXCLUDED — do NOT add: document checklist, previous-year comparison,
     fixed-asset movement reconciliation, inventory roll-forward/roll-back.
   - Dashboard + reports: branded graphical dashboard, Save-as-PDF
     client-named A4 report (summary, charts, book-vs-physical/category/
     location tables, annexures/photo evidence, sign-off, first-page-only
office-address footer) and
     branded Excel variance report; export ready-to-save panel with
     filename/size and Save/Share, Download, Open actions (iPhone: tap
     Save/Share file, then Save to Files).
   - Offline: Prepare-for-offline with verified cached copy, write-ahead
     queue for changes/photos/signatures, "Saved offline — pending sync"
     status, bounded save attempts (do not trust navigator.onLine alone),
     retry/manual sync, conflict surfacing. Engagement must load online
     first; document limits honestly.
   - Backup/share: dated backup ZIP (PDF/Excel/Word/CSV/JSON/photos/signatures)
     via share sheet for Google Drive, history/reminders/restore; Share
     PDF/Excel/Word. Primary WhatsApp PDF / WhatsApp Excel / WhatsApp Word actions MUST generate
     the file first, then open the native share sheet with file + summary
     (user chooses WhatsApp there; wa.me/mailto links cannot attach files).
     Text-only actions must be labelled "WhatsApp summary only (no
     attachment)" / "Email summary only (no attachment)". If file sharing is
     unsupported, show a ready panel (filename/size, Download/Open, attach via
     WhatsApp Attach -> Document instructions) and send nothing silently.
     Share text must be short/basic only, with the exact report-date wording:
     PDF "Please find attached the physical verification report for
     [Company] as on 31 March 2026." / "...for [Company] for the period
     1 April 2025 to 31 March 2026."; Excel/Word equivalents.
     Email subject short; body only greeting + attached line + "Regards,
     SMRP & Associates LLP". No counts, UDIN, Powered-by or Created-by in
     WhatsApp/email text (attribution stays inside app/PDF/Excel/Word).
     Summary-only is one line: "Physical verification report for [Company]
     as on 31 March 2026." (or the period wording).
     All share actions audit-logged.
6. Mobile-first and installable on Android/iPhone home screens; test camera
   capture, QR scanning, offline save and share sheet on a phone-sized
   viewport, and tell me what still needs my live iPhone test.

BUILD, TEST, GITHUB, DEPLOY
- Run: npm install, npm test, npm run build. Fix failures; report exact
  results. Add/extend tests with SYNTHETIC data only (title rows, repeated
  codes, TOTAL row, custom columns/UOM, blank verification fields, signing
  state machine against a test Supabase project if available).
- Create/use a PRIVATE GitHub repo under my account/organisation [owner/name
  if I provide it; otherwise ask]. Commit source, README, parity checklist,
  tests, .env.example, .gitignore, Supabase migration and Edge Functions.
  Do NOT commit node_modules, dist, .env*, logs, backups, exports or secrets.
  Push and give me the repo URL + latest commit hash.
- Deploy the frontend to Vercel, Netlify or Cloudflare Pages [my choice if
  given; otherwise recommend one]. Build: npm run build. Output: dist.
  SPA fallback to /index.html. Set env vars in the host, not in code:
  VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_ALLOWED_EMAIL_DOMAIN,
  VITE_APP_NAME=SMRP VerifySuite. Service-role/email keys only as
  server/Edge Function secrets, never VITE_*.
- Apply supabase/migrations/001_schema.sql (fresh) or
  002_firm_analytics_roles.sql (existing database) to my firm Supabase project
  (after replacing yourfirm.example with my domain), configure Auth
  providers + Site URL/redirect URLs for the deployed domain and localhost,
  and verify both buckets are private.
- Give me: live app URL, private repo URL, deployment provider, and a short
  checklist for first admin (sign in once, then promote in SQL), team
  roles, and partner signatories (admin creates roster + links profile,
  role='partner', partner uploads own signature and sets own PIN).
- Ask me for anything only I can provide, and do not guess: firm email
  domain, first admin email, team emails/roles, partner names/designations/
  membership numbers/registered emails, Supabase project access, hosting
  account, GitHub owner/repo name, custom domain, Google OAuth credentials.

ACCEPTANCE CHECK BEFORE HANDOVER (report pass/fail for each)
- [ ] npm test and npm run build pass; private GitHub repo pushed; no
      secrets/client data committed (show a secret-scan/grep result)
- [ ] Live URL opens on a phone, installs to home screen, camera works
- [ ] Admin/partner/reviewer/verifier/viewer + outside-domain access tested
      against the real Supabase project (assigned access only for
      reviewer/verifier/viewer incl. analytics/reminders/audit/storage/API;
      viewer cannot write; outsider sees nothing; verifier restrictions;
      archive/retention/delete/template/assignment admin/partner only;
      audit append-only via API)
- [ ] Synthetic import reconciles and preserves custom columns/UOM for both
      Fixed and Inventory modules; mapping template reuse works
- [ ] Verification/counting, exceptions, change-reason rule, photos, QR
      labels/scan/manual lookup, client confirmation, review/lock flow
- [ ] STRICT SIGNING: team selection yields only unsigned watermarked draft;
      wrong PIN and another partner's PIN rejected + lockout after 5;
      blank/invalid UDIN blocks; correct partner + PIN + UDIN yields signed
      final PDF/Excel/Word (signature, membership no., UDIN below it);
      post-signing change invalidates and blocks final export until
      re-signed; revoke needs partner + PIN + reason; admin cannot view/
      reset PIN; forgot-PIN email token flow works and is single-use
- [ ] Offline prepare/save/queue/sync/conflict, backup ZIP + restore,
      Email/WhatsApp/share-sheet exports with short basic share text including exact report-date wording; editable Word (.docx) report beside PDF/Excel (WhatsApp Word, backup includes Word, real editable text/tables, logo left, date-wording heading, summary/engagement control/sampling methodology+coverage/book-physical/category/location/exceptions/record annexure/management-action annexure/third-party annexure/client confirmation/sign-off draft-unsigned-no-signature vs signed UDIN, first-page-only office footer + page numbers, attribution inside doc); report date selector both modules (defaults fixed=period, inventory=as_on; Setup/Report/new engagement; schema report_date_type + report_period_*) in all report headings and share text/subject/summary with no duplicated "for the period" and no counts/Powered-by/UDIN in share text; date change after signing invalidates
- [ ] Management actions CRUD + derived overdue + dashboard counts + PDF/
      Excel/Word annexure + closure evidence + backup/restore; engagement
      control (contacts, visit dates, attendance, report due date, billing/
      fees, site access notes) in UI/dashboard/report + backup/restore;
      sampling 100% + materiality/top-value/random-seed/stratified/
      risk-based/manual selection, selected-only Verify filter, coverage
      count/value by category/location, regenerate-after-verification
      reason + audit, methodology/limitation in reports; third-party
      confirmations CRUD + pending/overdue follow-ups + dashboard +
      PDF/Excel/Word annexure + backup/restore; old localStorage/backup
      migration defaults; exclusions absent (no document checklist,
      previous-year comparison, fixed-asset movement reconciliation,
      inventory roll-forward/roll-back)
      (no counts/UDIN/Powered-by/Created-by in message), audit log entries
- [ ] Draft = exactly 3 graphs and final = concise 4-graph dashboard counted in
      generated dummy PDF/Word/Excel for BOTH modules (draft no signature/
      name/UDIN; final signature+membership+UDIN; Excel Chart Data
      reconciles); Firm analytics filters/grouping/CSV/Excel/PDF,
      reminders centre, archive read-only + retention delete gating,
      backup status, template wording invalidation, duplicate warnings and
      large-register warn/block/pagination/caps verified
- [ ] Branded PDF + Excel variance report checked (left-aligned smaller
      logo, charts, annexures, confirmations, sign-off, office address only
      in first-page footer (VADODARA | HALOL | MUMBAI),
      Created by SMRP & Associates LLP attribution)
- [ ] README updated with actual repo URL, live URL and deployment steps;
      LIVE_APP_PARITY_CHECKLIST.md items each marked done or explicitly
      listed as pending with the reason
```

---

## Notes for the owner (not part of the prompt)

- The earlier standalone ZIP is superseded; hand over only this fresh
  package, which must match the final approved app per
  `LIVE_APP_PARITY_CHECKLIST.md`.
- First real engagements are imported by an admin **after** deployment and
  acceptance tests — never by sending the client register to the builder.
- If the builder cannot access your Supabase/hosting/GitHub accounts, ask it
  to finish everything possible in code, push to the private repo, and give
  you the exact click-by-click steps + SQL to run yourself.
- Keep the repository private and retain source-code ownership, especially
  if VerifySuite may later be sold as hosted access to clients; licence
  terms should prohibit removing the SMRP attribution.

## Concise final report + Import Completed Verification

- **v8 approved report format (both modules; PDF/Word/Excel/on-screen):**
  Client Details on page 1 (client, site/locations, period covered or
  as-on date, register as-at, verification dates, report date, prepared
  by); Executive Summary KPI tiles (lines, verified %, book qty, physical
  qty, **net variance, Pending Qty, exceptions, book value (WDV for fixed
  assets)**); **Variance Summary — Quantity & Amount** (total shortage,
  total excess, net variance = excess − shortage, gross variance =
  shortage + excess; qty, amount and % of book value); valuation basis
  stated (Fixed Assets: variance qty × **WDV per unit** = register WDV ÷
  book qty; Inventory: variance qty × **book rate per unit**; excess not
  in books at management-estimated unit value where recorded, otherwise
  qty only with **“value to be ascertained”**, excluded from amount
  totals); **Pending Qty separate — pending is not shortage**, with the
  identity **Book = Physical + Shortage − Excess + Pending** shown in
  summary and category/location tables; Key Findings (coverage, variance
  in amount, exceptions, follow-up); **graphs distributed within their
  respective sections, each followed by its table** — Verification
  Progress (status graph + status/lines/%/remarks table), Analysis by
  Category — Qty & Amount, Analysis by Location/Warehouse — Qty &
  Amount (lines/book/physical/shortage/excess/pending qty + shortage/
  excess/net amounts + total), Sampling (when sample), Exceptions
  (graph + serious exceptions with variance Rs.; full list in Excel);
  Management Actions; Third-Party Confirmations; **Conclusion**
  (coverage, variance, significance/concentration, controls, overall,
  next steps, scope limitation); Client Confirmation (declaration,
  frozen snapshot incl. net/shortage/excess/gross variance amounts and
  Pending Qty, representative signature); partner-only Sign-off with
  UDIN. **3–5 page PDF/Word**, no “Partner Signed”/review-status banner
  on page 1, LLP office footer on page 1 only, short share text with no
  Powered-by line, photos optional, both As-on and For-the-period
  options in both modules. Draft (unsigned) = 3 graphs in sections
  (location/warehouse graph added in final); final (partner-signed) =
  4 important graphs. Excluded features stay excluded: document
  checklist, previous-year comparison, fixed-asset movement
  reconciliation, inventory roll-forward/roll-back.
- **Structured client-ready Excel (v8):** sheet order **Summary first**,
  Variance Summary, Detailed Variance, Exceptions, Graphical Dashboard
  (each graph followed by its table), Chart Data, Client Confirmation,
  Management Actions, Third-Party Confirmations, Sampling & Coverage,
  Engagement Control, Change Log, Report Wording, Sign-off. Summary has
  Client Details, formula-linked Variance Summary, book/physical/
  pending/exceptions/book value, basis + identity note, Conclusion
  summary and contents hyperlinks. Variance Summary category +
  location/warehouse tables are COUNTIF/SUMIF formula-linked to
  Detailed Variance. Detailed Variance columns: code, asset/item,
  category, location/warehouse, book qty, physical qty (blank =
  pending), shortage/excess/**pending**/net qty, WDV-or-book-rate per
  unit, shortage/excess/net amounts, status, remarks/management
  response, then book value/rate/UOM/batch/serial/tagging/assigned/QR/
  barcode/selection/custom columns. **Every formula cell carries a
  cached result** (`{formula, result}` via ExcelJS) computed in the
  browser, so phone/viewer previews that do not recalculate still show
  values; Excel/Sheets recalculate the same formulas on edit. Indian
  ₹/qty grouping (`#,##,##0`), header styling, borders/alignment/wrap,
  freeze panes, filters, print titles, fit-to-width page setup and
  footers (LLP footer only as Summary different-first-page print
  footer) on all sheets.
- **Import Completed Verification tab:** upload a completed Excel/CSV
  verification sheet (column mapping preview, register matching by
  code/name/serial/batch, duplicate candidates, confidence + uncertain
  highlighting), or a paper-sheet photo/PDF. Paper/PDF goes to an OCR queue:
  set `VITE_OCR_ENDPOINT` to a firm-controlled OCR service (multipart file
  → JSON `{text, confidence}`); without it the batch stays queued for pasted
  OCR text/manual entry. **OCR/handwriting is imperfect — every OCR row is
  uncertain and must be checked/corrected.** Rows are accept/reject/correct
  in review; nothing applies until “Confirm & apply accepted rows”.
  Applying writes physical qty/status/location/remarks/tagging, record
  history (change reason when superseding a verified entry) and audit;
  source file/OCR text/decisions are retained (backup ZIP + private Supabase
  bucket `completed-import-sources`). Schema/RLS/RPC:
  `supabase/migrations/003_concise_report_completed_import.sql`
  (`completed_import_batches`, `completed_import_rows`,
  `apply_completed_import`). Reviewer/partner/admin only.
