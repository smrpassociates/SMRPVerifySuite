# SMRP VerifySuite — Fixed Asset & Inventory Physical Verification

*Created by SMRP & Associates LLP*

A mobile-first, installable phone web app (PWA) for physical verification of
fixed assets and inventory at client companies. It is **independent of any AI
assistant**: the firm hosts the frontend, owns the Supabase database and photo
storage, and the team uses it on their own phones at client sites.

- **Demo mode** (no environment variables): clearly labelled, dummy data only,
  stored in the browser. Use it for training and for finalising the app.
  Actual client data is loaded only after going live.
- **Production mode** (Supabase env vars set): firm-owned Supabase project
  with Google OAuth / email sign-in restricted to the firm email domain,
  five roles enforced by Postgres Row Level Security, private storage
  buckets, partner-only report signing with PIN + UDIN, and a full audit log.

> **No real client data, signatures, PINs or UDINs are seeded in this
> package.** Import each client's register after deployment. The mandatory
> feature-parity list for the live app is in
> [`LIVE_APP_PARITY_CHECKLIST.md`](LIVE_APP_PARITY_CHECKLIST.md); the handover
> prompt for Claude/Lovable is in
> [`HANDOFF_FOR_CLAUDE_OR_LOVABLE.md`](HANDOFF_FOR_CLAUDE_OR_LOVABLE.md).

## What it does

- **Two modules, separate engagements/reports:** Fixed Assets and Inventory.
- **Report date selector (both modules):** each engagement is either
  **As on** (single date) or **Period** (from–to, optional label such as
  FY 2025-26). New-engagement defaults: Fixed Assets = Period, Inventory =
  As on; either can be switched in Setup, in Report, or at creation. Wording
  is identical everywhere (headings, PDF, Excel, Word, WhatsApp/email text,
  subject and summary): “as on 31 March 2026”, “for the period 1 April 2025
  to 31 March 2026”, or “for the period FY 2025-26” (a label never duplicates
  “for the period”). Changing date type/dates/label after partner signing
  invalidates the signing (frontend snapshot + SQL trigger/hash).
- **Management action tracker:** per-engagement actions with owner/responsible,
  due date, status Open / In progress / Closed (**Overdue is derived** from
  the due date), source reference, and closure evidence note plus photo/file
  attachment (name + data in demo/backup; storage path in Supabase).
  Dashboard counts including overdue; annexure in PDF/Excel/Word; included
  in backup/restore JSON.
- **Engagement control:** client contact, site contact, visit dates, team
  attendance entries (date/member/role/location/check-in/out), report due
  date, billing/fees status (+ amount/remarks) and site access notes.
  Contacts/visits/attendance/due date/access notes appear in the report
  summary; billing/fees is on the dashboard and the Excel Engagement Control
  sheet. Included in backup/restore.
- **Sampling / materiality:** 100% verification or sample — materiality
  threshold, top-value coverage %, random with reproducible seed, stratified
  by category/location, risk-based, or manual specific codes. Selected flag
  + reason on each record, “Selected for verification only” filter in Verify,
  coverage by line count and book value overall and by category/location,
  methodology + limitation statement in PDF/Excel/Word/dashboard. Regenerating
  or changing the selection after verification has started requires a reason
  (audit-logged). Import applies the current selection automatically.
- **Third-party confirmations:** holder type (job worker, warehouse keeper,
  transporter, customer, supplier, bank, other), holder name/location/contact,
  items/qty/UOM/value, requested/received dates, status (not requested /
  requested / partially received / received / not received / waived),
  evidence note + attachment, follow-up date/note with pending and
  overdue-follow-up tracking. Dashboard counts, annexure in PDF/Excel/Word,
  backup/restore JSON.
- **Explicitly excluded — do not add:** document checklist, previous-year
  comparison, fixed-asset movement reconciliation, and inventory
  roll-forward/roll-back. None of these exist in the app, reports or schema.
- **Flexible import for any client format:** Excel/CSV, sheet selection,
  heading-row detection under title rows, column auto-matching + manual
  mapping, TOTAL/subtotal skipping, repeated codes kept separate, unlimited
  unmapped/custom columns preserved (never dropped), free/custom UOM,
  reusable mapping templates, report-column selector, reconciliation preview
  (count / book vs physical / cost / WDV) before committing.
- **Verification/counting on phone:** search/filter, location + warehouse
  (rack/bin, batch/expiry for inventory), book count vs physical count and
  variance, statuses and exceptions (not found, shortage, excess, damaged,
  expired, obsolete, mismatch, location mismatch), decimal and multiple
  counts, recount, blind count, cut-off reference, tagging, remarks,
  assignee, timestamp. **A reason is mandatory for changes after
  verification/counting** (enforced by a database trigger), with history in
  the audit log.
- **Photo evidence (optional by default):** camera/gallery, multiple photos
  per record, resize/compression, thumbnails; photo policy per engagement
  can be optional / required-for-verified / required-for-exceptions.
  Verified-but-no-photo is flagged, never silently accepted.
- **Barcode/QR:** stable VerifySuite QR tag IDs with printable SMRP labels,
  client barcode recording, camera scanning where supported, manual lookup.
- **Client Confirmation & Signature:** daily, location-wise and final
  confirmations with representative details, mandatory declaration and
  signature, optional stamp/GPS, frozen snapshot totals; later changes flag
  *reconfirmation required*. Confirmations are immutable in the database.
- **Review controls:** Draft → In progress → Submitted for review →
  Reviewed → Partner approved → Locked-final, with an exception queue and
  mandatory reasons for return/unlock. Locked-final engagements reject
  record writes except by admin/partner (RLS).
- **Partner signatures, strict partner-only signing:** multiple active
  partners in a dropdown (default/inactive handling), upload/draw signature,
  designation + membership number. Selecting a partner only creates an
  **Awaiting partner signature** draft — draft PDF/Excel/Word is unsigned and
  watermarked, with no signature image. Only the selected partner, signed in
  as themself, can sign by entering their **private PIN** and confirming the
  **18-character UDIN** (shown below the membership number on the final
  report). Wrong/other-partner PINs fail; 5 failures lock signing for
  15 minutes; forgot-PIN reset works only via the partner's registered
  email. Any later data/partner/place/date/UDIN change, or revocation,
  invalidates the signing and the partner must sign again.
- **Reports:** SMRP-branded graphical dashboard report (left-aligned logo,
  Roboto Slab, charcoal/grey/red/orange theme), client-named A4 PDF
  (summary, charts, book-vs-physical/category/location tables, annexures,
  photo evidence, client confirmations, sign-off with signature + UDIN,
  page footers) and a branded Excel variance report. Permanent
  “Created by SMRP & Associates LLP” attribution. Office address footer (first page only — not in the header and not repeated
    on later pages/sheets): SMRP & ASSOCIATES LLP, Chartered Accountants,
    401, 402, 413-416, Vihav Supremus II, Near Ward No. 11, Diwalipura,
    Vadodara – 390007 GJ IN | www.smrp.in | connect@smrp.in —
    VADODARA | HALOL | MUMBAI. In PDF it is centred in the first-page
    footer; in Excel it is the Summary sheet's different-first-page print
    footer; on screen it is shown once in the Report tab. Later PDF pages
    and other Excel sheets keep only the normal Created-by/page footer.
- **Draft vs final graphical reports (both modules):** draft/final is
  determined **only by partner signing status**. A **draft (unsigned)**
  report contains **exactly 3 graphs** — verification-status donut, book vs
  physical by category, and exceptions by type — with DRAFT — UNSIGNED
  marking and **no partner signature** anywhere. A **final partner-signed**
  report is the **v8 approved format, 3–5 pages, table-based clear
  analysis** (Client Details on page 1, KPI tiles, Variance Summary qty
  & amount with Pending Qty separate, Key Findings, Conclusion, no
  "Partner Signed" or review-status banner on page 1) with **4
  important graphs distributed within their sections, table below
  each**: verification
  status donut, category book-vs-physical, location/warehouse
  book-vs-physical, and exceptions by type. KPI cards and management-action / third-party summaries are tables, not extra graphs. The same chart specs render on screen (SVG),
  in PDF, in Word, and in Excel (Graphical Dashboard sheet, graph +
  table per section, plus a Chart Data sheet), so graph counts/data
  match across formats. Category/location labels are capped at 8 with the
  tail aggregated as “Other”.
- **Editable report template wording:** scope, methodology, limitations and
  remarks per module (Firm tab; **partner/admin only**), printed in
  on-screen/PDF/Word/Excel reports (Excel: Report Wording sheet). Wording is
  part of the signing snapshot — editing it after partner signing
  invalidates signed reports of that module (frontend + SQL trigger/hash)
  and the partner must sign again.
- **Firm tab / cross-engagement dashboard:** advanced analytics across
  clients, years (FY label derived from report date), modules, review and
  signing status, with filters, search and grouping (client/year/module/
  review/signing), exported to **CSV, Excel and PDF**. A **reminders
  centre** lists due/overdue reports, overdue/due management actions,
  third-party follow-ups (including not-requested), review-pending,
  stale/missing backups, retention-due, reconfirmation-required and
  changed-after-signing items. Also: archive/lock, retention date + delete
  controls, backup status per engagement, merged audit view, team-role and
  engagement-assignment management, template wording, and the acceptance
  checklist. Demo mode seeds dummy multi-year engagements (including a
  signed prior year and an archived retention example) — dummy data only.
- **Assigned access (roles):** admin/partner have broad access to all
  engagements; reviewer/verifier/viewer see **only engagements assigned to
  them** (`engagement_members`), with effective role the lesser of global
  and assigned role. Viewer is read-only; verifier verifies/counts but
  cannot change setup/sampling/control/review/signing draft or import;
  reviewer (assigned) manages engagement/import/review; archive, lock,
  retention, delete, member assignment and template wording are
  admin/partner only. Analytics, reminders and merged audit only ever cover
  accessible engagements. Enforced in the frontend model **and** in
  Supabase RLS/storage policies (migration section 15 /
  `002_firm_analytics_roles.sql`); audit log is append-only.
- **Archive / lock / retention / backup status:** archiving makes an
  engagement read-only (admin/partner can unarchive); Locked-final rejects
  writes except admin/partner unlock with reason; delete is allowed only
  for admin/partner on an archived engagement whose retention date has
  passed, with typed client-name confirmation + reason and an audit
  tombstone. Backup ZIP generation records last-backup date/by/file;
  never-backed-up or >7-day-old backups surface in reminders/analytics.
- **Duplicate warnings + large-register safeguards:** import preview warns
  on duplicate codes, serial numbers, client barcodes, exact duplicate
  lines, codes already in the engagement and blank codes — duplicates are
  kept as separate lines and must be acknowledged before import. Imports
  over 2,000 rows warn; over **10,000 rows are blocked** (split by
  location/warehouse). Verify list is paginated at 50/page; PDF/Word
  annexures print at most 1,000 rows with a note (Excel contains all rows);
  QR label printing is capped at 1,000 labels per run.
- **Offline + sharing:** Prepare-for-offline caching, write-ahead queue for
  changes/photos/signatures with sync on reconnect and conflict surfacing;
  dated backup ZIP (PDF/Excel/Word/CSV/JSON/photos/signatures) for saving to
  Google Drive via the share sheet, with restore; Share PDF/Excel/Word, Primary **WhatsApp PDF**, **WhatsApp Excel** and **WhatsApp Word** actions generate the file
  first, then open the native share sheet with file + summary (choose WhatsApp
  there so the file is attached — a wa.me link cannot attach files). Text-only
  actions are clearly labelled “WhatsApp summary only (no attachment)” and
  “Email summary only (no attachment)”. If file sharing is unsupported, a
  ready panel shows filename/size with Download/Open and instructions to attach
  via WhatsApp Attach → Document; nothing is sent silently. All audit-logged. Share messages must stay short/basic and include the exact report-date wording: PDF “Please find attached the physical verification report for [Company] as on 31 March 2026.” or “…for [Company] for the period 1 April 2025 to 31 March 2026.”; Excel variance and editable Word equivalents. Email subject is short (“Physical verification report — [Company] — as on 31 March 2026” / “— for the period …”) and body only greeting, attached line, “Regards, SMRP & Associates LLP”. Do not include counts, UDIN, “Powered by” or “Created by” in WhatsApp/email share text; attribution remains inside the app/PDF/Excel/Word. Summary-only text is one short line with the same date wording. Report date type/dates/label are saved per engagement in Setup/Report and at new-engagement creation (defaults: fixed = period, inventory = as on), appear in PDF/Excel/Word headings, and changing them after partner signing requires re-signing. Editable **Word (.docx)** report beside PDF/Excel/Word: real editable text/tables, SMRP logo left, date-wording heading, summary/engagement control/sampling methodology + coverage/book-vs-physical/category/location/exceptions/record annexure/management-action annexure/third-party-confirmation annexure/client confirmation/partner sign-off (draft unsigned with no signature image vs signed with UDIN), office-address footer on first page only (Word title-page footer), normal footer/page numbers after, attribution inside the document; included in backup ZIP.

## Architecture

```
Phone browser (PWA) ──HTTPS──> Static frontend (Vercel / Netlify / Cloudflare Pages)
        │                              │
        └──────── Supabase JS ─────────┘
                       │
        Supabase (firm-owned project)
        ├─ Auth (Google OAuth / email) — firm domain only
        ├─ Postgres + RLS
        │    profiles · engagements (module fixed|inventory) · team_members
        │    records (custom jsonb, UOM, location/warehouse, book/physical,
        │             selected_for_verification,
        │             status, photos cache) · record_photos
        │    client_confirmations · management_actions · team_attendance
        │    third_party_confirmations · partner_signatories (PIN hash server-only)
        │    report_signing (UDIN, status, snapshot hash) · pin_reset_tokens
        │    import_templates · audit_log (append-only)
        │    engagement_members (assigned access) · report_templates
        │    acceptance_checklist · engagements archive/retention/backup cols
        │    engagement_summary view (security_invoker firm analytics)
        │    RPCs: create_report_signing_draft · sign_report ·
        │          revoke_report_signing · set_partner_pin ·
        │          reset_partner_pin_with_token · admin_set_profile_role ·
        │          log_audit_event · app_snapshot_hash ·
        │          delete_engagement_retention
        ├─ Storage (private): asset-photos · signatures (signed URLs only)
        └─ Edge Function (optional, service role): forgot-PIN email flow,
           signed-report generation for the team
```

Stack: Vite + React + TypeScript, Supabase JS, SheetJS (`xlsx`) for register
parsing in the browser. Key schema contract points for developers:

- `records` is the canonical table for both modules (`engagements.module`
  is `'fixed'` or `'inventory'`; `records.module` is trigger-synced).
  Legacy `assets` / `asset_photos` / `verification_events` tables remain
  only so an earlier deployment keeps working during migration.
- `partner_signatories.pin_hash` / `pin_salt` are **never granted** to the
  API roles. `select *` on that table fails by design — select explicit safe
  columns or use the `partner_signatories_safe` view. Never compare PINs in
  the frontend; call the RPCs.
- Signing/PIN RPCs **return jsonb** (`{ok:true,...}` / `{ok:false,error:...}`)
  instead of raising for expected failures, so lockout counters commit.
  The frontend must check `ok` and show `error`/`attempts_remaining`.
- Partner signature images live at `signatures/partner/<profile_id>/...`
  and are readable **only by that partner**. A signed final PDF/Excel/Word for
  the team is generated either in the signing partner's session or by an
  Edge Function that first checks `report_signing.status = 'signed'`.
  Client-representative signatures/stamps live at
  `signatures/client/<engagement_id>/...`; record photos at
  `asset-photos/<engagement_id>/<record_id>/<file>`.
- Blind count hides book quantities in the UI; a verifier with API access
  could still query them. If a client engagement needs hard blind counting,
  serve counts through an Edge Function/view that omits book quantities.

## Run locally (demo mode)

```bash
npm install
npm run dev        # open the printed URL (same Wi-Fi for phone testing)
npm test           # importer/unit tests
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build locally
```

With no `.env.local`, the app runs in **DEMO MODE** with dummy data only.

## Production setup — Supabase (firm-owned)

1. Create a Supabase project under a **firm-owned** account/organisation.
   Check current pricing/free-tier limits on supabase.com before committing —
   limits change; photo storage is usually the first thing to watch.
2. Edit `supabase/migrations/001_schema.sql`: replace `yourfirm.example` in
   `app_allowed_domains()` with the firm's email domain (add more domains to
   the array if needed). This is the real access gate — the frontend env var
   is only a client-side guard.
3. In Supabase Dashboard → **SQL Editor**, run the whole `001_schema.sql`
   (or apply with the Supabase CLI: `supabase link` then `supabase db push`).
   It creates all tables, RLS policies, triggers, RPCs, column-level PIN
   protection, and the private `asset-photos` + `signatures` buckets. It is
   idempotent and upgrades the earlier fixed-asset-only schema in place.
4. **Authentication → Providers:** enable **Google** (create OAuth
   credentials in Google Cloud under the firm account, following Supabase's
   Google setup) and/or **Email** (magic link / OTP). Disable public
   sign-ups if your plan/settings allow, or rely on the domain gate.
5. **Authentication → URL Configuration:** set Site URL to the deployed app
   URL and add redirect URLs for production and local dev, e.g.
   `https://verify.yourfirm.example`, `http://localhost:5173`.
6. **First admin:** sign in once with the firm Google/email account (this
   auto-creates a `viewer` profile), then in SQL Editor run:
   ```sql
   update public.profiles set role = 'admin'
    where email = 'you@yourfirm.example';
   ```
   After that, manage everyone else from the app (admin role management
   calls the `admin_set_profile_role` RPC; roles cannot be self-edited).
7. **Partner signatories:** as admin, add each signing partner (name,
   designation, membership number, registered firm email, default flag) and
   link their profile after their first sign-in. Set each partner's profile
   role to **`partner`** — signing requires the partner role *and* an exact
   profile/email match with the selected signatory, so an admin cannot sign
   for a partner. Each partner then uploads/draws their own signature and
   creates their own private PIN (6–10 digits) in the app. Nobody — admin
   included — can view or reset a partner's PIN.
8. **Forgot-PIN email flow (Edge Function):** deploy a small Edge Function
   with the service-role key that (a) verifies an email OTP sent to the
   partner's registered email, then (b) calls
   `request_partner_pin_reset(signatory_id)` (service-role only) and emails
   the returned single-use token (30-minute expiry) to that same address.
   The partner redeems it in-app via `reset_partner_pin_with_token`.
   Until this function exists, a forgotten PIN means the partner cannot sign
   — there is deliberately no admin backdoor.
9. **Project Settings → API:** copy the Project URL and anon/public key into
   the frontend env vars below. **Never** put the service-role key in the
   frontend, in Git, or in a `VITE_*` variable.

## Environment variables

See [`.env.example`](.env.example). Frontend (safe to expose; RLS is the gate):

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://YOUR-PROJECT-REF.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon/public key |
| `VITE_ALLOWED_EMAIL_DOMAIN` | Same domain as `app_allowed_domains()` in SQL |
| `VITE_APP_NAME` | `SMRP VerifySuite` |

Server-only (Edge Function / host secrets, **never** `VITE_*`, never in Git):
`SUPABASE_SERVICE_ROLE_KEY`, plus any email-provider key for the PIN-reset
flow. Leaving the two Supabase frontend values blank runs demo mode.

## Deploy the frontend

Build command everywhere: `npm run build` · Output directory: `dist` ·
Set the four `VITE_*` variables in the host, then add the deployed URL to
Supabase Auth Site URL/redirect URLs. This is a single-page app: rewrite all
routes to `/index.html` if the host needs an SPA fallback. Check current
pricing/free-tier limits for the host before choosing.

### Vercel (primary path)
1. Push this folder to a **private** firm-owned GitHub repository.
2. Vercel → **Add New Project** → import the repo. Framework preset: **Vite**.
3. Add the env vars (Production + Preview), deploy.
4. Optional custom domain in Vercel → Settings → Domains; update Supabase
   Auth URLs afterwards.

### Netlify
1. Netlify → **Add new site → Import an existing project** (private repo).
2. Build command `npm run build`, publish directory `dist`.
3. Site settings → Environment variables: add the `VITE_*` vars; deploy.
4. SPA fallback: add a `_redirects` file or Netlify redirect rule
   `/*  /index.html  200` if deep links 404.

### Cloudflare Pages
1. Cloudflare → Workers & Pages → **Create → Pages → Connect to Git**
   (private repo).
2. Framework preset **Vite** (or build `npm run build`, output `dist`).
3. Settings → Environment variables: add the `VITE_*` vars for Production
   (and Preview if used); deploy.

## Roles

| Role | Can do |
|---|---|
| `admin` | **All engagements.** Everything except sign reports / touch partner PINs: users & roles, assignment, signatory roster, archive/lock/retention/delete, template wording, settings |
| `partner` | **All engagements.** Review/approve/lock, archive/retention/delete, template wording, verify/count, and **sign/revoke reports as themself** with PIN + UDIN; own signature + PIN |
| `reviewer` | **Assigned engagements only.** Manage engagement setup, import, sampling/control, review workflow, signing draft, delete records, verify/count. Cannot archive/delete, assign members, or edit template wording |
| `verifier` | **Assigned engagements only.** Verify/count, photos, QR/barcode, client confirmations, actions/third-party updates, exports. Cannot import, change setup/sampling/control/review, or create signing drafts |
| `viewer` | **Assigned engagements only, read-only** (dashboards, reports, analytics/reminders/audit for accessible engagements) |

Assignment is managed in the Firm tab (admin/partner) and stored in
`engagement_members`; an assignment can restrict but never elevate a user's
global role. Archived engagements are read-only for everyone except
admin/partner unarchive. Anyone outside the allowed domain, or with an
inactive profile, is blocked by RLS even if they manage to sign in. A person who must both administer
and sign needs the `partner` role for signing; keep a separate admin account
for administration rather than weakening the signing gate.

## Install on phones (Add to Home Screen)

- **Android (Chrome):** open the app URL → menu (⋮) → **Install app** /
  **Add to Home screen**.
- **iPhone (Safari):** open the app URL → Share → **Add to Home Screen**
  (use Safari for install; camera capture works from the installed app).
- Each team member signs in with their firm account. Before a site visit:
  install, sign in, grant camera permission, verify one practice record
  with a photo, and tap **Prepare for offline** for the engagement.

## First live engagement

1. Admin/reviewer creates the engagement (module Fixed or Inventory, client,
   site/locations/warehouses, register as-at date, report due date, photo
   policy) and adds team members with allocation.
2. Import the client's Excel/CSV register; check sheet, heading row and
   column mapping (unmapped columns are preserved as custom columns; set
   UOM/location/warehouse mappings). Confirm the reconciliation preview
   against the client register before importing; save the mapping as a
   template for repeat clients.
3. Team verifies/counts on phones (offline queue syncs on reconnect),
   captures client confirmations daily/location-wise, reviewer moves the
   engagement through review to Partner approved.
4. Team selects the signing partner, place and date → **Awaiting partner
   signature** draft (unsigned/watermarked). The partner signs in, reviews,
   enters PIN + UDIN → signed final PDF/Excel/Word with signature, membership
   number and UDIN. Lock the engagement as Locked-final.

## Acceptance tests (all must pass before live handover)

Run against the real Supabase project with one account per role plus an
outside-domain account. Also see `LIVE_APP_PARITY_CHECKLIST.md`.

**Access & roles**
- [ ] Outside-domain account signs in but sees no data; inactive profile blocked.
- [ ] Viewer cannot write anywhere (UI and direct API); verifier cannot
      delete records, manage users, or edit engagements.
- [ ] Admin cannot read `pin_hash`/`pin_salt` (query fails), cannot sign for
      a partner, and cannot reset a partner PIN.
- [ ] `asset-photos` and `signatures` buckets are private; unsigned/public
      URLs do not work; team cannot download a partner signature image.

**Import & verification**
- [ ] Synthetic registers (title rows, repeated codes, TOTAL row, custom
      columns, custom UOM, blank verification fields) import and reconcile
      count/book-vs-physical/cost/WDV for both modules; no column is lost.
- [ ] Verify/count with location/warehouse, exceptions, recount, QR label
      print + camera scan + manual lookup, client barcode recording.
- [ ] Change after verification without a reason is rejected (UI + DB);
      with a reason it saves and appears in the audit log/history.
- [ ] Photo optional by default; required-for-verified/exceptions policies
      flag correctly; photo upload/view/replace/delete on phone.

**Client confirmation & review**
- [ ] Daily/location/final confirmation with signature (+ stamp/GPS),
      locked snapshot; editing it is impossible; later record change flags
      reconfirmation required.
- [ ] Review flow Draft → Locked-final with exception queue; return/unlock
      require reasons; locked-final blocks verifier record writes.

**Partner signing (strict)**
- [ ] Team member selects partner → only an unsigned, watermarked
      Awaiting-signature draft; no signature image in draft PDF/Excel/Word.
- [ ] Wrong PIN and another partner's PIN are rejected and counted;
      5 failures lock for 15 minutes; correct PIN after lock expiry works.
- [ ] Blank/invalid UDIN (not 18 alphanumeric chars) blocks signing.
- [ ] Correct partner + PIN + valid UDIN → signed final PDF/Excel/Word with
      signature, membership number, UDIN below it, place/date.
- [ ] Any record/engagement change after signing invalidates it and blocks
      final export until re-signed; revocation needs partner + PIN + reason.
- [ ] Forgot PIN works only via registered-email token; token is single-use
      and expires; all attempts appear in the audit log (never the PIN).

**Report date, actions, control, sampling, third-party**
- [ ] New fixed engagement defaults to Period, new inventory to As on; both
      switchable in Setup/Report/creation. Headings, PDF, Excel, Word,
      WhatsApp/email text, subject and summary all read “as on 31 March 2026”
      or “for the period 1 April 2025 to 31 March 2026” / “for the period
      FY 2025-26” with no duplicated “for the period”, and share text has no
      counts/Powered-by/UDIN. Changing date type/dates/label after signing
      invalidates signing (UI snapshot and SQL trigger/hash).
- [ ] Management actions CRUD; overdue derived (open/in-progress past due,
      never when closed); dashboard counts; PDF/Excel/Word annexure;
      closure evidence note/photo/file; backup ZIP → restore round-trips.
- [ ] Engagement control saved (client/site contacts, visit dates, team
      attendance, report due date, billing/fees status, site access notes);
      dashboard + report summary/Excel sheet; backup/restore round-trips.
- [ ] Sampling: 100% and each method (materiality threshold, top-value
      coverage %, random reproducible seed, stratified category/location,
      risk-based, manual specific) select the expected records; Verify
      selected-only filter; coverage count/value by category/location;
      regenerate after verification started demands a reason (audit log);
      methodology + limitation in PDF/Excel/Word/dashboard.
- [ ] Third-party confirmations CRUD (holder type/name/location/contact,
      items/qty/value, requested/received dates/status, evidence,
      follow-up/pending + overdue follow-ups); dashboard + PDF/Excel/Word
      annexure; backup/restore round-trips.
- [ ] Old localStorage state and an old backup (no date type/actions/
      third-party/control/sampling) load with defaults and unchanged date
      wording; SQL upgrade backfills `report_date_type` without invalidating
      a signed report by itself.
- [ ] Exclusions absent: no document checklist, previous-year comparison,
      fixed-asset movement reconciliation, or inventory roll-forward/roll-back
      in UI, reports or schema.

**Offline, backup, sharing, reports**
- [ ] Prepare-for-offline, then airplane-mode edits/photos/signatures queue
      as “Saved offline — pending sync” and sync on reconnect; conflicts
      surface instead of silently overwriting.
- [ ] Backup ZIP saves via share sheet (Drive on iPhone: Save/Share file →
      Save to Files) and restores; WhatsApp PDF/Excel/Word attach the actual file
      via the native share sheet (not text-only), summary-only actions are
      labelled “no attachment”, unsupported browsers show the ready panel
      with Download/Open + Attach → Document instructions and send nothing;
      share text is short/basic with no counts/UDIN/Powered-by/Created-by
      (attribution stays inside app/PDF/Excel/Word); all audit-logged.
- [ ] Branded PDF (Save as PDF, left-aligned logo, charts, annexures,
      confirmations, sign-off, first-page-only office-address footer) and Excel variance report checked
      on phone and desktop; app installs to home screen on Android/iPhone.

## Backup, export, retention

- Export PDF/Excel/Word and a backup ZIP at the end of each site day; store per
  firm policy (e.g. Google Drive engagement folder).
- Use Supabase backups / `pg_dump` per firm policy and test a restore.
  Storage objects (photos/signatures) need their own backup — database
  backups do not include bucket files.
- Backup status is tracked per engagement (last backup date/by/file);
  stale (>7 days) or missing backups appear in the Firm reminders centre.
- After an assignment, archive the engagement (read-only) and set a
  retention date. Deletion is admin/partner only, only after the retention
  date has passed, with typed confirmation + reason (audit tombstone kept);
  database delete cascades — also confirm storage objects are removed.
- Remove access promptly when someone leaves: deactivate the profile
  (`is_active = false` via role management) and disable/delete the auth user.

## Security checklist

- [ ] Allowed domain set in **both** SQL (`app_allowed_domains()`) and
      `VITE_ALLOWED_EMAIL_DOMAIN`; placeholder `yourfirm.example` removed.
- [ ] RLS enabled on all tables; no anonymous policies; both buckets private.
- [ ] Only the anon key in frontend env; service-role key only in Edge
      Function/host secrets; no secrets or client data in Git (repo private).
- [ ] Roles reviewed; signing partners have role `partner`, linked profile,
      own signature and own PIN; default signatory set.
- [ ] Auth redirect URLs limited to the app domains; team devices have
      screen locks; client data handled per engagement letter/confidentiality.
- [ ] If selling/hosting VerifySuite for clients: retain source code, sell
      hosted access, and prohibit attribution removal in licence terms —
      the “Created by SMRP & Associates LLP” attribution is only reliably
      protected that way.

## Updating

Pull/replace the source, run `npm install && npm test && npm run build`,
redeploy the frontend, and apply any new SQL migrations in order.
`001_schema.sql` is idempotent and now includes section 15 (firm analytics /
assigned access / templates / archive-retention); databases that already
applied an earlier 001 should apply `002_firm_analytics_roles.sql` (the same
section 15, idempotent — running both is safe). Note: section 15 backfills
`engagement_members` from `team_members` rows that have a linked profile;
reviewer/verifier/viewer users without an assignment will see no
engagements until admin/partner assigns them. Bump the service-worker cache version (`public/sw.js`) when the
app shell changes materially; users may need one online reload.

## Troubleshooting

- **Stuck in DEMO MODE:** env vars missing/misnamed, or the app was built
  before they were set — rebuild/redeploy after setting them.
- **Sign-in works but no data / permission errors:** profile still `viewer`
  or inactive, email domain mismatch between SQL and env, or redirect URL
  not allow-listed in Supabase Auth.
- **`select *` on partner_signatories fails:** by design (PIN columns are
  not granted). Select explicit safe columns or `partner_signatories_safe`.
- **Signing returns `ok:false`:** read `error` — `partner_only` (wrong
  person/role), `wrong_pin` (check `attempts_remaining`), `pin_locked`,
  `pin_not_set`, `invalid_udin`, `data_changed_since_draft` (regenerate the
  draft), `already_signed` / `not_awaiting_signature`.
- **Photos/signatures not loading:** signed URLs expire — reload; check the
  bucket exists, is private, and the storage path prefix is correct
  (`partner/<profile_id>/`, `client/<engagement_id>/`,
  `<engagement_id>/<record_id>/`).
- **Import looks wrong:** adjust heading row/column mapping; check merged
  title cells and TOTAL rows; verify reconciliation totals; confirm custom
  columns/UOM were preserved rather than forced into standard fields.
- **Offline items not syncing:** reopen the app while online and watch the
  pending-sync count; queued items stay on-device until they succeed. Use
  Prepare for offline before losing connectivity.

## Tests

```bash
npm test        # Vitest (45): signing/import/sampling, v8 variance amounts/
                # pending identity/Excel cached formulas, draft-vs-final graphs
                # in PDF/Word/Excel, roles/analytics/reminders, templates,
                # duplicate warnings (dummy data only)
npm run build   # TypeScript + Vite production build
```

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
