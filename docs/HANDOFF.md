# Handoff

Newest state: AUDIT_STATUS.md, "Pre-launch status (13 Dec 2026)". The sections below record 11 and 12 December. The live site is https://job-hunter.tech, deployed from `main`.
Three kinds of fact are kept apart here and in AUDIT_STATUS.md: **merged** (in `main`), **live**
(deployed, with its migration applied to the live database) and **verified live** (someone used
it on job-hunter.tech).

## Live on 11 December 2026 (`main` at `0b909d6`)

- The four submission features: CV upload (PDF, Word .docx/.doc, OpenDocument, RTF, text) and
  approved profile; tracking board; fit check and truthful preparation with the candidate's own
  AI app; recording external applications.
- Account basics: email sign-up and confirmation, password reset, privacy notice and terms, JSON
  export (all rows, with 24-hour links to original CV files), account deletion. Google and
  LinkedIn buttons appear only after the founder sets up those providers (DEPLOYMENT.md).
- Verified live: sign-up, email confirmation, sign-in (10 Dec); signed-in profile page (11 Dec).
  Stage B pages were opened signed in on 12 Dec (below); no live journey has been run end to end.

## Live on 12 December 2026 (version `7d31ab7`)

All database changes through `20261212250000_scheduled_board_checks` are applied live (dry run, founder approval, apply, `migration list --remote` matched). Stage B is merged to `main` (#24 to #31) and deployed.

| Feature | State on job-hunter.tech |
|---|---|
| Job discovery, `/sources` (B2) with explained matching (B3) | **On** (`JOB_SOURCES_ENABLED=1`, Production) |
| Jobs for you: 52 companies read daily, jobs matched to each profile (`20261213100000_job_catalog`) | Live: PR #34 merged, migration applied 2026-12-12 |
| Share to Job Hunter (Android Share menu, `/share`) | Live: PR #35 merged; not yet tried on a real phone |
| Daily job-board re-check, `/api/cron/boards`, 03:00 UTC | **On**: `CRON_SECRET` set in Vercel, its hash in `alert_cron_keys`; endpoint verified with the secret (and 401 without) |
| Complete CV, `/cv` and on job pages (B3) | On |
| Saved answers `/answers`, message drafts on job pages (B3) | On |
| Contacts `/contacts`, people and tasks on job pages, `/tasks` (B1) | On |
| Job alerts page `/alerts` (B4) | On |
| Alert emails, `/api/cron/alerts`, 03:30 UTC (B4) | **Off**: needs a sending-only Resend key, `RESEND_API_KEY`, `APP_URL` and `ALERTS_EMAIL_ENABLED=1` (DEPLOYMENT.md, "Alert emails"); answers `{"ok":true,"off":true}` |

Checked signed in, read-only, on 12 Dec: `/alerts`, `/tasks`, `/contacts`, `/answers`, `/track`, `/cv?format=txt`, and `/sources` after the flag. None of these pages has a menu link yet; navigation belongs to the design work.

## Known gaps

- Hosting: Vercel Hobby does not allow commercial use; the founder will move to Pro when the app
  is ready. Previews use the production database (options in DEPLOYMENT.md).
- `main` has no branch protection, so CI is not required before a merge (exact settings prepared
  in DEPLOYMENT.md).
- Backup restore has not been tested. Which backups the current Supabase plan keeps, and for how
  long, has not been checked; the restore procedure in DEPLOYMENT.md works from a manual dump
  either way.
- Monitoring is the `/health` endpoint and redacted server-error logs; no uptime monitor is
  subscribed yet. Vercel lists the two daily jobs as "Cron Jobs (Legacy)" and suggests moving
  them to Schedules; they run as they are.
- CV parsing, the fit check and matching are rule-based; unusual layouts need manual correction,
  and the checks can miss problems. The complete CV is assembled from approved facts and accepted
  wording only (Word and text; no PDF).
- Not built: Gmail sync, billing, MCP access. Alert emails are built but off (above).

## Founder decisions and approvals needed

1. Alert emails: approve a sending-only Resend key and `ALERTS_EMAIL_ENABLED=1` (DEPLOYMENT.md, "Alert emails"), if wanted now.
2. Turn on branch protection for `main` (settings in DEPLOYMENT.md).
3. Previews: a second free Supabase project, or turn previews off.
4. Hosting plan before launch (Vercel Pro is about US$20/month), and whether to pay for a
   Supabase plan with backups (needed for a real restore test).
5. Set up Google and LinkedIn sign-in in those providers' consoles (DEPLOYMENT.md), if wanted.

Next: run the hosted reviewer journey (REVIEWER_JOURNEY.md) with a synthetic account, now
including Jobs, contacts, tasks and Job alerts.
