# Handoff

State as of 11 December 2026. The live site is https://job-hunter.tech, deployed from `main`.
Three kinds of fact are kept apart here and in AUDIT_STATUS.md: **merged** (in `main`), **live**
(deployed, with its migration applied to the live database) and **verified live** (someone used
it on job-hunter.tech).

## Live today (`main` at `0b909d6`, 6 of 10 migrations applied)

- The four submission features: CV upload (PDF, Word .docx/.doc, OpenDocument, RTF, text) and
  approved profile; tracking board; fit check and truthful preparation with the candidate's own
  AI app; recording external applications.
- Account basics: email sign-up and confirmation, password reset, privacy notice and terms, JSON
  export (all rows, with 24-hour links to original CV files), account deletion. Google and
  LinkedIn buttons appear only after the founder sets up those providers (DEPLOYMENT.md).
- Verified live: sign-up, email confirmation, sign-in (10 Dec); signed-in profile page (11 Dec).
  Nothing else has been exercised on the live site.

## Ready for review, not merged (stacked pull requests, merge in this order)

| PR | Recheck item | Migration (not applied live) | Must ship together? |
|---|---|---|---|
| #14 | R1: AI handoff requests are saved; replies must name theirs | `20261211140000_handoff_requests` | Apply, then merge |
| #15 | R2: uploads admitted before parsing; parsing in a killable worker; failures never stored | `20261211150000_upload_admission` | Yes: the old upload code stops working once applied. Apply and merge within minutes |
| #16 | R3: every list pages; failed reads show an error with "Try again" | none | — |
| #17 | R4: account deletion is recorded, locks the account and resumes | `20261211160000_account_deletion` | Yes: the old deletion code stops working once applied |
| #18 | R5: "Confirm I submitted"; snooze; atomic job edit, document use and confirmation | `20261211170000_confirmation_and_atomic_writes` | Apply, then merge |
| #19 | R6: health check, redacted error logs, these documents | none | — |

All have passed CI (lint, types, unit, build, database and browser tests on local Supabase).
Applying all four migrations, then merging #14 to #19 in one sitting, avoids every
mixed-version window. See DEPLOYMENT.md, "Releasing the closure stack".

## Known gaps

- Hosting: Vercel Hobby does not allow commercial use; the founder will move to Pro when the app
  is ready. Previews use the production database (options in DEPLOYMENT.md).
- `main` has no branch protection, so CI is not required before a merge (exact settings prepared
  in DEPLOYMENT.md).
- Backup restore has not been tested. Which backups the current Supabase plan keeps, and for how
  long, has not been checked; the restore procedure in DEPLOYMENT.md works from a manual dump
  either way.
- Monitoring is the `/health` endpoint and redacted server-error logs (after #19); no
  uptime monitor is subscribed yet.
- CV parsing and the fit check are rule-based; unusual layouts need manual correction, and the
  checks can miss problems. The CV output is a sheet of approved wording changes, not a complete
  rewritten CV.
- Job discovery (B2) is built but switched off on the live site (`JOB_SOURCES_ENABLED`); its database change is not applied live. Built but not live: matching, complete CV, answers and drafts, contacts and tasks (B1 to B3 PRs). Alerts (B4) built with email sending off. Scheduled job-board re-checks built, off. Not built (Stage B): Gmail sync, billing, MCP access.

## Founder decisions and approvals needed

1. Apply the four migrations to the live database and merge #14 to #19 (one sitting).
2. Turn on branch protection for `main` (settings in DEPLOYMENT.md).
3. Previews: a second free Supabase project, or turn previews off.
4. Hosting plan before launch (Vercel Pro is about US$20/month), and whether to pay for a
   Supabase plan with backups (needed for a real restore test).
5. Set up Google and LinkedIn sign-in in those providers' consoles (DEPLOYMENT.md), if wanted.

After step 1, run the hosted reviewer journey (REVIEWER_JOURNEY.md) with a synthetic account.
