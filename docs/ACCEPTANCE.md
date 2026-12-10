# Acceptance

Last run: 10 Dec 2026, local only (Mac, local Supabase in Docker). Nothing has been tested on a hosted deployment.

## Automated (`npm test`): 48 passing

| Check | Test |
|---|---|
| Word export: cover letter has sender details, date, subject and paragraphs with no provenance in the body (provenance in file properties); CV sheet lists only accepted lines with what each replaces; missing contact details are left out | `tests/unit/docx.test.ts` |
| CV drafting, date maths, unknowns stay empty, PDF/DOCX extraction, file sniffing, corrupt files | `tests/unit/cv-parse.test.ts` |
| Fit check: evidence-backed strengths, honest gaps, unknown years, remote eligibility, stretch, prompt-injection line ignored | `tests/unit/fit.test.ts` |
| AI request contains only selected facts and never email or phone; tolerant import; claim checks for invented metrics, inflated responsibility, implied certifications, changed dates, new names, missing facts | `tests/unit/handoff.test.ts` |
| Unsafe employer links rejected (javascript:, file:, localhost, private IPs, metadata IP, credentials) | `tests/unit/url.test.ts` |
| User B cannot read, change, delete or attach to user A's rows or CV files; anonymous sees nothing; opening the employer site stays Preparing and logs once; concurrent "Submitted" moves to Applied once; "Didn't apply" stays Preparing; closing needs a reason; approved profiles immutable; trial starts once and users cannot set it; editing a job updates its link, logs the change and clears a stale fit check; deleting a job removes its card, timeline, notes and fit check; user B cannot edit or delete user A's job | `tests/integration/rls.test.ts` |

## Browser (`npm run test:e2e`): 3 passing

Playwright drives Chromium against the local app and local Supabase, with fresh synthetic users each run. The employer site is stubbed, so nothing leaves the machine. Passed 5 runs in a row on 10 Dec 2026.

| Check | Test |
|---|---|
| Sign in → upload the synthetic Word CV → approve profile (free period starts) → add the sample job → fit check shows strengths and gaps → copy the AI request (clipboard holds it) → paste the sample AI reply → the inflated "Led a team of 12" line is not pre-ticked → approve → download a real .docx → Continue on employer site (new tab) → card stays Preparing → "Did you submit?" → Submitted → Applied, "You confirmed you submitted" | `e2e/journey.spec.ts` |
| A second user gets 404 on the first user's job and its edit page | `e2e/journey.spec.ts` |
| The owner edits the title, then deletes the job; Track says "Job deleted." and the job is gone | `e2e/journey.spec.ts` |

## Manual, in the browser (local)

Sign in as the synthetic reviewer → upload synthetic DOCX CV → review and approve → add the sample job → fit check (7 strengths with evidence, 2 gaps, injection line ignored) → copy request → paste sample AI reply → invented numbers, "Led" and a fake certification flagged or blocked → approve a faithful suggestion → download Word (.docx) and open it → Continue on employer site → board shows Preparing and asks "Did you submit?" → Submitted → Applied, "confirmed by you".

## Not yet covered

Browser tests on the live site, accessibility audit, load or cost tests, backup restore, hosted deployment, OCR for scanned CVs (we ask for manual entry instead).
