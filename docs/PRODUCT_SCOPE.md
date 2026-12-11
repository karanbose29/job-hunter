# Product scope

Job Hunter is a private, candidate-first workspace: truthful application preparation, application status and next actions in one place. It does not apply for people, mass-apply, or promise interviews, ATS passage or jobs.

## Milestone A (submission build, target 15 Dec 2026)

| # | Capability | Status |
|---|---|---|
| 1 | Upload a CV (PDF/DOCX), draft a profile, review and approve it. Manual entry if parsing fails. | Built and tested |
| 2 | Track board: Saved → Preparing → Applied → Interviewing → Offer → Closed (reason required), notes, next action and due date, history. Keyboard move control, no drag needed. | Built and tested |
| 3 | Paste a job description, see fit as strengths with evidence, gaps and unknowns (no score). Prepare CV wording and a cover letter with the candidate's own AI app, then check every claim against approved facts before approval. | Built and tested |
| 4 | Record an external application before leaving; ask Submitted / Still working / Didn't apply on return. | Built and tested |
| - | Real auth with password reset, private records (RLS), private CV storage, JSON data export (with CV file links), document export (Word .docx and .txt), account deletion, privacy notice and terms, 30-day trial clock. | Built and tested locally |
| - | Public deployment on a .tech domain (fund requirement). | Live at https://job-hunter.tech since 10 Dec 2026. Production checked for sign-up, confirmation and sign-in only. |

"Built and tested" means automated and manual tests passed locally (see ACCEPTANCE.md). It does not mean the full journey has been run on the live site.

## Milestone B (full V1, after submission)

Verified job sources and alerts, explained matching with preferences, versioned documents and reusable answers, selective Gmail sync for approved threads, trial entitlements with test-mode billing, a built-in assistant (only once a paid inference route is approved), and an authenticated MCP connector. See the master prompt sections 2 and 8–11.

## Not planned for V1

Recruiter dashboard, project marketplace, native mobile apps, credential verification, full referral network, phonebook sync, browser automation or auto-apply.
