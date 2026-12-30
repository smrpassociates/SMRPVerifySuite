# SMRP VerifySuite — Acceptance Checklist

*Created by SMRP & Associates LLP*

Complete every item before live handover with real client data. The same
checklist is available in the app (**Firm tab → Acceptance Checklist**) with
tick-off, who and date; this file is the printable/signable copy. Run role
tests against the real Supabase project with one account per role
(admin / partner / reviewer / verifier / viewer) plus an outside-domain
account. Use dummy engagements only for acceptance testing.

## Roles & assigned access

- [ ] Reviewer/verifier/viewer see **only assigned engagements** (selector,
      Firm analytics, reminders, merged audit); admin/partner see all.
- [ ] Viewer is read-only everywhere (UI and direct Supabase API).
- [ ] Verifier can verify/count on assigned engagements but cannot import,
      change setup/sampling/control/review status, create a signing draft,
      archive, delete, assign members or edit template wording.
- [ ] Reviewer (assigned) can import, configure sampling/control, move
      review status and create a signing draft; cannot archive/delete,
      assign members or edit template wording.
- [ ] Assignment cannot elevate a global role (e.g. viewer assigned as
      reviewer remains viewer).
- [ ] Outside-domain account signs in but sees no data; inactive profile
      blocked; storage objects for unassigned engagements are denied.
- [ ] Admin cannot read `pin_hash`/`pin_salt`, cannot sign for a partner,
      and cannot reset a partner PIN.

## Reports — v8 format, draft vs final graphs

- [ ] **Draft (unsigned)**, both modules, on-screen/PDF/Word/Excel: exactly
      **3 graphs within sections** (Verification Progress, Category,
      Exceptions), table below each, DRAFT — UNSIGNED marking, **no
      partner signature image/name/UDIN**.
- [ ] **Final (partner-signed) v8**, both modules, on-screen/PDF/Word/
      Excel: 3–5 pages — Client Details page 1, KPI tiles, Variance
      Summary qty & amount, Pending Qty separate (Book = Physical +
      Shortage − Excess + Pending), valuation basis (WDV/unit or book
      rate/unit; excess not in books estimated or “value to be
      ascertained”), Key Findings, 4 important graphs within sections
      with table below each (Verification Progress, Category,
      Location/Warehouse, Exceptions), Conclusion, recorded client
      confirmation, partner signature/membership/UDIN, LLP footer page
      1 only, no Partner-Signed/review banner page 1.
- [ ] Excel structured: Summary first; Variance Summary and Detailed
      Variance formulas show cached values in a non-recalculating
      viewer and recalculate in Excel/Sheets; shortage/excess/net/gross
      amounts reconcile; Graphical Dashboard graph+table per section
      matches Chart Data; freeze/filter/print setup present.
- [ ] Only the selected partner signs, with private PIN + 18-character
      UDIN; wrong PIN fails and 5 failures lock signing for 15 minutes;
      forgot-PIN works only via the partner's registered email.
- [ ] Template wording (scope/methodology/limitations/remarks) appears in
      all report formats; editing wording after signing invalidates the
      signature and requires re-signing.
- [ ] Report date wording exact in headings/PDF/Excel/Word/share text
      (“as on …” / “for the period …”, label never duplicated); changing
      date type/dates/label after signing requires re-signing.
- [ ] SMRP logo left-aligned; office-address footer on first page only
      (with HALOL); normal Created-by/page footer afterwards; permanent
      “Created by SMRP & Associates LLP” attribution in app and reports.
- [ ] WhatsApp PDF/Excel/Word attach the actual file via the share sheet
      with the short message; summary-only actions are clearly labelled
      “no attachment”; unsupported browsers show the ready panel and send
      nothing silently.

## Firm dashboard, analytics, reminders

- [ ] Firm analytics filters (client/year/module/review/signing/archive/
      search) and grouping (client/year/module/review/signing) reconcile
      to engagement dashboards; CSV/Excel/PDF exports match the screen and
      contain accessible engagements only.
- [ ] Reminders centre lists due/overdue reports, overdue/due management
      actions, third-party follow-ups (incl. not-requested), review-pending,
      stale/missing backups, retention-due, reconfirmation-required and
      changed-after-signing items, for accessible engagements only.
- [ ] Merged audit view shows firm + accessible-engagement events; audit
      log cannot be inserted/updated/deleted via the API (append-only).

## Archive, lock, retention, backup

- [ ] Archive makes the engagement read-only for all roles; admin/partner
      unarchive restores write access; Locked-final rejects writes except
      admin/partner unlock with reason.
- [ ] Delete is disabled until archived **and** retention date passed;
      delete requires admin/partner, typed client-name confirmation and a
      reason; audit tombstone remains; storage objects are removed.
- [ ] Backup ZIP generated, saved to Drive, and restore tested on dummy
      data (records, confirmations, actions, third-party, control,
      sampling, members, template wording); backup status/reminders update.

## Import & scale

- [ ] Duplicate code/serial/barcode/exact-line warnings appear before
      import and must be acknowledged; duplicates stay separate lines.
- [ ] Large register: >2,000 rows warns, >10,000 rows blocked with split
      guidance; Verify list paginates (50/page); PDF/Word annexure cap
      (1,000 rows) notes that Excel contains all rows.
- [ ] Any client format imports: heading-row detection, custom columns and
      free/custom UOM preserved, TOTAL rows skipped, mapping template reuse.

## Field use

- [ ] Offline prepare/save/sync tested on a phone (airplane mode), including
      photos and client confirmation signature; conflicts surface on sync.
- [ ] QR label printing, camera barcode/QR scan (where supported) and
      manual lookup tested; photo capture/compression tested.
- [ ] App installs to home screen on Android/iPhone; team sign-in restricted
      to the firm domain in both SQL and frontend env.

## Sign-off

| Role | Name | Signature | Date |
|---|---|---|---|
| Admin | | | |
| Partner | | | |
| Reviewer | | | |

*SMRP VerifySuite is a proprietary product of SMRP & Associates LLP.
Unauthorised copying, modification, redistribution or removal of this
attribution is prohibited.*

- [ ] Concise PDF/Word: cover, executive summary, 3 draft / 4 important final graphs, serious exceptions/actions, client confirmation, partner UDIN; detailed annexures absent by default, present with toggle; Excel always detailed.
- [ ] Import Completed Verification: Excel/CSV mapping/matching/uncertain rows; paper photo/PDF OCR queue + uncertain handwriting review; accept/reject/correct; confirm-apply changes only accepted rows with history/audit; source retained; unassigned/viewer cannot stage/apply.
