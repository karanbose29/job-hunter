# Audit status

Tracks every finding from the 10 Dec 2026 audit (JH-01 to JH-18) and the 11 Dec recheck (R1 to R6).
Update this file in the same pull request as each fix.

Each row keeps separate facts apart:

- **Code:** merged into `main`, with a targeted test.
- **CI:** that test passes in GitHub Actions on the merge commit.
- **Live:** deployed to job-hunter.tech, with any migration applied to the live database.
- **Verified live:** someone exercised the behaviour on job-hunter.tech itself. Without this, "Live" only means the code is there.

## Baseline (11 Dec 2026)

| Fact | Evidence |
| --- | --- |
| `main` | `0b909d6` (PRs #8 to #13 merged) |
| CI on `main` | run 48704550116: lint, types, unit, build, database and browser jobs passed |
| Live database migrations | `supabase migration list --remote`: all 6 repository migrations applied (`20261210120000`, `20261211080000`, `20261211090000`, `20261211100000`, `20261211120000`, `20261211130000`) |
| Deploy | Vercel production deploy of `0b909d6` succeeded |
| Verified live | Sign-up, email confirmation, sign-in (10 Dec). Signed-in profile page loads after the table-access fix (founder, 11 Dec). Everything else is unverified on live. |
| Branch protection | Not enabled: `GET /branches/main/protection` returns 404 and there are no rulesets. CI runs, but nothing requires it to pass before a merge. |
| Previews | Use the production Supabase project (see DEPLOYMENT.md). |
| CI "destination stream errored" log line | Explained: printed when a browser test finishes and closes the page while the server is still streaming the page it just opened (reproduced locally after the password-reset test's final page load). It is a client disconnect, not an app error. The tests now wait for that page to finish. |

## Findings

Status: **Closed** (code, CI and live, nothing material left) · **Code done** (merged and in CI; live verification or follow-up outstanding) · **Partial** · **Open**.

| ID | Finding | Status | Evidence | Remaining |
| --- | --- | --- | --- | --- |
| JH-01 | All documents marked submitted | Code done | PR #8; migration `20261211080000` live; test "documents are marked used one at a time"; R5 makes the label and its history one transaction | Live verification |
| JH-02 | Edited letters keep old checks | Code done | PR #8; `approveDocument` rechecks; test | Approval can still accept warnings, by design |
| JH-03 | Unsupported achievements pass | Code done | PR #8; `tests/unit/audit-truthfulness.test.ts` | Rule-based checks can miss claims; review stays required |
| JH-04 | Handoff not pinned to inputs | Code done | PR #8; R1 below | See R1 |
| JH-05 | Misleading years and location matching | Code done | PR #8; `fit.test.ts` | Full V1 matching not built |
| JH-06 | Stale fit, changing export headers | Code done | PR #8; job snapshot on new documents | Older documents have no snapshot and are labelled as such (R5) |
| JH-07 | No password recovery | Code done | PR #9; `e2e/recovery.spec.ts` | Not verified live (hosted email and redirect) |
| JH-08 | Truncated export, no CV originals | Code done | PR #9; 1,100-row export test | Original-file links expire after 24 hours |
| JH-09 | Unsafe account deletion | Code done | PR #9, then R4 below | See R4 |
| JH-10 | No privacy or support information | Code done | PR #9; /privacy, /terms, footer; deletion wording updated in A4 to describe the locked/pending state | Wording needs founder review. Backup retention for the current Supabase plan not verified; the notice makes no specific claim |
| JH-11 | Upload abuse controls | Code done | PR #9, PR #13, R2 below | See R2 |
| JH-12 | Non-atomic writes | Code done | PR #10; R5 below (job edit, document use, confirmation answers) | See R5 |
| JH-13 | Submission correction | Code done | PR #10; R5 adds "Confirm I submitted" | See R5 |
| JH-14 | Database ownership and immutability | Code done | PR #10; integration tests per rule | Owner-written records are not tamper-proof attestations |
| JH-15 | Pagination, read errors, dates | Code done | PR #10 (dates); R3 below | See R3 |
| JH-16 | CI and live acceptance | Partial | PR #10; CI passes on every closure PR head; hosted checklist REVIEWER_JOURNEY.md | Founder: enable required checks (settings prepared in DEPLOYMENT.md). Hosted journey after the stack is live |
| JH-17 | Hosting, isolation, operations | Partial | A6: `/health`, redacted server-error logs, restore procedure, preview isolation options (DEPLOYMENT.md) | Founder decisions: hosting plan, preview database or previews off, backup plan; restore rehearsal in a throwaway project; uptime monitor sign-up |
| JH-18 | Contradictory documents | Code done | A6 rewrote HANDOFF, ACCEPTANCE, DEPLOYMENT, BUDGET to separate merged, live and verified-live facts | Re-check after the stack is merged |
| R1 | Saved handoff request identity | Code done (A1 PR) | Migration `20261211140000` (not yet applied live). Requests are saved by a database function from database values; replies must name one; checked against stored inputs; one draft set per request. Tests "R1: saved handoff requests": stored inputs and no direct writes, two tabs, changed profile after a refresh, edited job, missing / foreign / other-job request, concurrent replays, forged document link, export and deletion. Browser journey creates and copies a request. | A request id is provenance, not proof the AI used only those facts; claim checks and review remain. No unbound "manual paste" path: a reply without an id is refused. |
| R2 | Upload failure and resource limits | Code done (A2 PR) | Migration `20261211150000` (not yet applied live). Server-owned ledger `cv_upload_attempts`; `admit_cv_upload()` runs before any parsing under a per-user lock: 10 attempts/hour and 40/day (rejected ones count), 30 files and 50 MB including open reservations. Storage accepts a file only into an open reservation; CV records only via `complete_cv_upload()`. Parsing runs in a worker thread with a 256 MB heap cap, terminated on timeout, timer always cleared. Refused, unreadable and timed-out files are never stored; a readable file with no text is kept and the candidate is told. A failed record write removes the file; if that fails too, the next upload removes the leftover. Tests "R2: upload failures and limits": corrupt PDF, macro .docx, no-text file, ten failed parses then refusal, 5 parallel uploads at 28 files, byte cap, direct writes refused, injected record and cleanup failures, timeout. Browser tests pass against a production build; the build trace includes the worker and parser packages. | Not verified on the live site (needs a live upload after merge). Leftover files are removed on the user's next upload, not by a scheduled job. A file stored by a user whose upload then fails twice stays (private, counted) until their next upload. |
| R3 | Real pagination, visible read errors | Code done (A3 PR) | No migration. Keyset pages on (timestamp, id), newest first, with Older/Newer links: board columns show 50 each with "See all N" to a paged stage list; Closed has its own paged archive and no longer shares the board; history, notes and documents each page separately on the job page. Read failures throw (`maybe()`), including `latestAssessment`, `getAccount`, document reads and the download route; `src/app/error.tsx` shows a retry button and support reference. "Close or delete old ones" copy removed. Tests "R3": 520 closed with equal timestamps plus 3 active (board shows the active ones; every closed card reached forwards and backwards, tampered cursor falls back to page one), 1,051 events, 120 notes and 1,010 documents with equal timestamps walked both ways, injected read failures raise. Screenshots of the board and page 2 of a 53-card stage checked; no console errors. | Awaiting-confirmation banner lists at most 100 cards. Not verified on the live site. |
| R4 | Resumable account deletion | Code done (A4 PR) | Migration 20261211160000_account_deletion.sql: `account_deletions` request row; `begin_account_deletion()` (repeat counts an attempt, never resets; closes open upload reservations); trigger `refuse_while_deleting` blocks inserts/updates on every user table; storage insert policy refuses new files; `delete_my_account()` requires a started deletion and no files; `note_deletion_error()`. App resumes from the start on each attempt; every page shows a banner; Account page shows "Finish deleting" without retyping; privacy copy describes the locked state. Tests "R4" (6): every private table and file gone on success; storage failure; final-step failure twice (attempts 2, files gone, rows kept, frozen); fresh session after an interrupted start; reserved upload blocked after start plus racing uploads and deletion leave nothing; final step refused without a start. Browser tests: interrupted deletion banner, blocked save, finish; DELETE confirmation. | Not applied to the live database. Deletion cannot be cancelled once started (by design: files may already be gone). Backup retention is recorded separately in DATA_MODEL.md and not verified for the current plan. |
| R5 | Confirmation UX, remaining atomic writes | Code done (A5 PR) | Migration 20261211170000_confirmation_and_atomic_writes.sql: `applications.confirm_snoozed_until`; `answer_confirmation()` ("Still working" snoozes the banner 3 days and keeps the question; "Didn't apply" withdraws it without changing stage; repeats log nothing); opening the employer site again clears a snooze; `set_document_used()` (label and history together, one at a time, repeats log nothing); `update_job()` (job, fit-check invalidation, card link, history in one transaction; identical retries log nothing). UI: "Confirm I submitted" on unconfirmed Applied/Interviewing/Offer cards and on the job page, shown when the banner is not. Documents without a recorded job say so on screen, in .txt and in .docx instead of presenting today's job as history. Tests "R5" (6) incl. parallel retries; JH-13 test updated to the snooze behaviour; browser test `e2e/confirmation.spec.ts`. | Not applied to the live database. Snooze length (3 days) is a product default; easy to change. |
| R6 | Release evidence | Code done (A6 PR) | Migration state re-read 11 Dec: 6 applied, 4 pending (`20261211140000`, `150000`, `160000`, `170000`). Branch protection re-read: still 404, no rulesets. `/health` endpoint and `onRequestError` redacted logging with tests; release order and rollback, restore runbook, monitoring and preview options in DEPLOYMENT.md; REVIEWER_JOURNEY.md; HANDOFF/ACCEPTANCE/BUDGET reconciled. CI stream error explained above. | Needs the founder: migrations and merges, branch protection, previews, hosting and backup plans, permission to run the hosted journey. Restore not rehearsed. |
| Live-1 | Signed-in pages failed on live (no table grants) | Closed | PR #11; migration `20261211120000`; grants read back from live; founder saw /profile load | — |
| Live-2 | Only PDF and .docx uploads | Code done | PR #13; migration `20261211130000` live; bucket types read back from live | Live upload not yet verified |
