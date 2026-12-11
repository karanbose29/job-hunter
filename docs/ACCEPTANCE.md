# Acceptance

Last run: 11 Dec 2026, locally (Mac, local Supabase in Docker), on the A6 branch, which contains every closure fix (R1 to R6, PRs #14 to #18 and the A6 PR, not yet merged). GitHub Actions runs the same tests on every pull request (`.github/workflows/ci.yml`); each closure PR passed CI on its own head.

| Where | What has been checked |
|---|---|
| Local | Everything below, automated and by hand |
| CI (GitHub Actions) | Lint, types, unit, database and browser tests, build, on throwaway local Supabase |
| Production (job-hunter.tech) | Sign-up, email confirmation and sign-in (10 Dec 2026); signed-in profile page (11 Dec). Production runs `main` at `0b909d6`, **without** the closure fixes. The full journey (REVIEWER_JOURNEY.md) has **not** been run there. |

## Automated (`npm test`): 111 passing (56 unit, 55 database)

| Check | Test |
|---|---|
| Word export: cover letter has sender details, date, subject and paragraphs with no provenance in the body (provenance in file properties); CV sheet lists only accepted lines with what each replaces; missing contact details are left out | `tests/unit/docx.test.ts` |
| CV drafting, date maths, unknowns stay empty, PDF/DOCX extraction, file sniffing, corrupt files | `tests/unit/cv-parse.test.ts` |
| Fit check: evidence-backed strengths, honest gaps, unknown years, remote eligibility, stretch, prompt-injection line ignored | `tests/unit/fit.test.ts` |
| AI request contains only selected facts and never email or phone; tolerant import; claim checks for invented metrics, inflated responsibility, implied certifications, changed dates, new names, missing facts | `tests/unit/handoff.test.ts` |
| Audit regressions: unsupported results ("increased revenue"), seniority words, flipped "not", a "replaces" line that isn't the cited fact; total years never meet "N years of X"; preferred location beats home location; Bangalore = Bengaluru; "Hybrid" is not a place; duplicate lines merged; impossible dates rejected | `tests/unit/audit-truthfulness.test.ts` |
| Word files with macros, embedded objects or a non-Word structure are rejected before storage | `tests/unit/cv-parse.test.ts` |
| Unsafe employer links rejected (javascript:, file:, localhost, private IPs, metadata IP, credentials) | `tests/unit/url.test.ts` |
| User B cannot read, change, delete or attach to user A's rows or CV files; anonymous sees nothing; opening the employer site stays Preparing and logs once; concurrent "Submitted" moves to Applied once; "Didn't apply" stays Preparing; closing needs a reason; approved profiles immutable; trial starts once and users cannot set it; editing a job updates its link, logs the change and clears a stale fit check; deleting a job removes its card, timeline, notes and fit check; user B cannot edit or delete user A's job | `tests/integration/rls.test.ts` |
| Closure fixes: R1 replies must name a saved request for this job, profile and job wording, and import once; R2 uploads are admitted before parsing (hourly, file-count and byte caps hold under parallel uploads), slow or corrupt files never reach storage, a failed record write removes the file; R3 more than 500 cards, 1,000 history entries and 1,000 documents with equal timestamps are all reachable forwards and backwards, failed reads raise; R4 deletion survives storage failure, final-step failure, a restart and racing uploads, locks the account meanwhile and removes every private row and file; R5 confirmation, document use and job edits are single transactions and repeat-safe | `tests/integration/rls.test.ts` ("R1" to "R5") |
| Log redaction removes row contents, emails, ids, tokens, keys and query strings | `tests/unit/redact.test.ts` |
| Audit fixes: a reply for an older profile or an edited job is rejected; an edited cover letter is re-checked before approval; "Submitted" labels no documents and marking one labels only that one; editing location clears the fit check and exports keep the original job; export returns 1,100 rows and working CV links; the database refuses account deletion while files remain; 30-file and 10-per-hour upload limits; a retried add-job adds one job; concurrent employer-site opens log once; one draft under concurrent saves; moving an applied card back clears the evidence and a later confirmation counts; approved documents frozen except their use label; history cannot be edited or deleted; approved profiles cannot be deleted (account deletion still removes everything); a profile cannot point at another user's CV | `tests/integration/rls.test.ts` |

## Browser (`npm run test:e2e`): 13 passing

Playwright drives Chromium against the local app and local Supabase, with fresh synthetic users each run. The employer site is stubbed, and emails are read from the local mail catcher, so nothing leaves the machine.

| Check | Test |
|---|---|
| Sign in → upload the synthetic Word CV → approve profile (free period starts) → add the sample job → fit check shows strengths and gaps → copy the AI request (clipboard holds it) → paste the sample AI reply → nothing is pre-ticked; the cited fact is shown → tick the faithful line → approve → download a real .docx → Continue on employer site (new tab) → card stays Preparing → "Did you submit?" → Submitted → Applied, "You confirmed you submitted" → no document is marked as used until the candidate marks one | `e2e/journey.spec.ts` |
| A second user gets 404 on the first user's job and its edit page | `e2e/journey.spec.ts` |
| The owner edits the title, then deletes the job; Track says "Job deleted." and the job is gone | `e2e/journey.spec.ts` |
| Forgot password → email link → new password; the link works once; the old password fails and the new one works | `e2e/recovery.spec.ts` |
| The reset form gives the same answer for an unknown email | `e2e/recovery.spec.ts` |
| Privacy and terms are public and linked from the footer | `e2e/recovery.spec.ts` |
| Google and LinkedIn buttons send the browser to the provider with the right callback (provider stubbed) | `e2e/oauth.spec.ts` |
| An interrupted deletion shows a banner on every page, blocks saving, and finishes from Account; deleting asks for DELETE | `e2e/deletion.spec.ts` |
| "Still working" hides the question; hand-moved and snoozed cards confirm from the board | `e2e/confirmation.spec.ts` |
| `/health` is public, uncached and reports auth and database | `e2e/health.spec.ts` |

## Manual, in the browser (local)

Sign in as the synthetic reviewer → upload synthetic DOCX CV → review and approve → add the sample job → fit check (strengths with evidence; "5+ years of product management" shown as unknown, not a strength; 2 gaps; injection line ignored) → copy request → paste sample AI reply → invented numbers, "Led" and a fake certification flagged or blocked → tick and approve a faithful suggestion → download Word (.docx) and open it → Continue on employer site → board shows Preparing and asks "Did you submit?" → Submitted → Applied, "confirmed by you".

## Not yet covered

The full journey on the live site (checklist ready: REVIEWER_JOURNEY.md, including mobile and keyboard checks), browsers other than Chromium, an accessibility audit, load or cost tests, a backup restore rehearsal (procedure in DEPLOYMENT.md), OCR for scanned CVs (we ask for manual entry instead), real Google and LinkedIn sign-in (needs the founder's provider setup).
