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

## Built since, ahead of submission

| Capability | Status on 13 Dec 2026 |
|---|---|
| Jobs from public job boards (Greenhouse, Lever, Ashby, SmartRecruiters), Himalayas, We Work Remotely and the candidate's own RSS or Atom feeds, matched to the profile with reasons | Live |
| Landing-page preview: five matching roles from a CV, no account | Live |
| Hunt page: matches, package review, saved answers the candidate confirms | Live |
| Contacts, tasks, message drafts, alerts page | Live. Alert emails are built and off |
| Candidate's own AI key (Gemini, OpenAI, Anthropic, OpenRouter), stored in Supabase Vault | Merged, off: needs `BYOK_ENABLED=1` |
| Chrome extension: save the page in view, copy approved wording | Merged; its endpoints are live. Loaded by hand, not in the Chrome Web Store |

Forwarding job-alert emails was built and removed on 13 Dec 2026.

## Not built yet

Selective Gmail sync for approved threads, trial entitlements with test-mode billing, and an authenticated MCP connector.

## Not planned for V1

Recruiter dashboard, project marketplace, native mobile apps, credential verification, full referral network, phonebook sync, browser automation that fills or submits forms, or auto-apply.
