# Decisions

## Founder decisions (10 Dec 2026)

- Audience: India, starting with Bengaluru; product, consulting/strategy, marketing and relevant operations roles. 5–10 years of experience guides examples, not signup.
- Budget: tentative maximum US$100/month in new operating costs.
- **No paid model APIs without explicit founder approval.** AI help uses the candidate's own ChatGPT, Claude or Gemini app (copy and paste) or, since 13 Dec, their own API key, billed to them by the provider (built, behind `BYOK_ENABLED`). Job Hunter holds no model API key of its own.
- Hosted Supabase must be a **new, separate account**, never Hula Global's account or projects.
- First 30 days free per user; no card; no automatic charge. Prices and payment provider not yet approved.
- The repo is public; interviewee names in the roadmap are anonymised.

## Implementation defaults (changeable)

- Stack: Next.js 16 (App Router, Server Actions), Supabase (Postgres, Auth, Storage), Tailwind 4, Vitest.
- Trial starts at the first approved profile, set once by a server function.
- CV drafting and the fit check are deterministic rules (`keyword_evidence_v2` since 11 Dec), not AI. They are explainable and free, and less clever than a model. Total years never count as years in a named field.
- Jobs are added by the candidate (pasted). The app never fetches a job URL.
- Moving a card to Applied by hand is recorded as `manual_move`; only the "Submitted" answer records `candidate_confirmed`, and it upgrades a manual move. Moving a card back to Saved or Preparing clears the submission record (logged).
- "Submitted" never marks documents as used; the candidate marks each one.
- Nothing in prepared wording is pre-ticked; the candidate ticks each line.
- Opening the employer site uses a new tab; if the browser blocks it, the same tab navigates instead.

- The landing page shows five matched roles for a visitor's CV with no account (13 Dec). Rules only, no AI. The CV is read in memory; only job titles, skill names and a city reach the database, as a question, and nothing is saved. The score out of 100 is role (40), skills the ad mentions (40) and place (20), and the page says it is not a chance of being hired.
- Matching knows other names for roles and places (14 Dec). Still rules only, no AI and no cost per match. One list in `src/lib/preference-lists.ts` holds the roles, cities and countries with their other names (COO, Bangalore, Delhi NCR covering Gurugram and Noida, "Anywhere in India"); `fit/roles.ts` and `fit/places.ts` read it. Short forms with several meanings (CA, MD, PM) are never used to match. Indian cities on the list are Tier 1 only. Changing the rules means changing `MATCH_METHOD`, which makes stored matches refresh when next shown.
- Every preference on the profile is chosen from a list (14 Dec), with Other opening a text box. Choices are stored in the same text fields as before, so saved answers are never rewritten; one that is not on the list shows with a dashed outline. Up to ten roles and ten places. Pay is one currency, never converted.
- "Remote in India" leaves out remote jobs based in another country (14 Dec). "Remote (worldwide)", a typed "Remote" and no remote choice still show them, as something to check. A posting that names no country, or a region that can include India (APAC, worldwide), is never left out.
- Phones get an install bar that stays at the bottom until the person installs or closes it (14 Dec, the sticky version of three tried). It replaces Chrome's own message, which goes by itself. Closing keeps it away for 14 days, remembered in the browser only. iPhones have no install button for websites, so there the bar opens the steps.
- Contacts can be imported from files the candidate exports (14 Dec): LinkedIn Connections.csv with or without its company columns, Google Contacts CSV, and vCard. No Gmail or Google Contacts sign-in scope is asked for, and LinkedIn is not read. Files are parsed in the browser; only the chosen rows are sent, and phone numbers are never read. The contact limit went from 1,000 to 5,000 for this. On 15 Dec the app's limit went down to 2,000 (the database keeps 5,000 as a backstop), LinkedIn imports default to people with a company, and the import warns before the limit. People with a company can be kept in the candidate's own browser (IndexedDB, per account, never uploaded) so Referrals offers the ones at companies they look at later; a shared store of everyone's contacts was ruled out for privacy.
- The referral graph shows companies from Saved, Ready and Applied jobs and from postings that fit the profile wholly or partly. How warm a way in is comes only from how well the candidate says they know the person (Strong, Warm, 2nd-degree); nothing is guessed. Referral requests are templates with the candidate's own facts, no AI, and are not stored. The graph is our own SVG and layout code, no library.
- The Chrome extension sends the job's description as well as the page's address and title (15 Dec; before, only text the candidate selected). It reads it only when the candidate clicks Send, on that one page, together with the employer and location when that data names them (they win over the tab title, which for confidential Naukri postings names a city where the company would be): from the schema.org JobPosting data the page publishes for search engines, or else a known job board's description box. Selected text still wins. Nothing else on the page is read, nothing runs in the background, and it stops working only if a board changes its page, in which case the candidate pastes the description from a toggle on the job page or the save screen. This is reading a page the candidate is looking at, at their request, not collecting jobs from LinkedIn or Naukri.
- The preview allows 5 CVs an hour per address, counted in each server's memory. It slows abuse down; it is not an exact quota, and people on one mobile network can share an address.

## Resolved (10 Dec 2026)

- Domain: job-hunter.tech, registered to the founder; DNS at GoDaddy.
- Hosting: Vercel (own team), Hobby for now; Supabase in its own account; auth email via Resend. See DEPLOYMENT.md.
- Vercel Pro: the founder will upgrade when the app is ready, with explicit approval.

## Emails, partner offers and session recording (16 Dec 2026)

- The privacy notice and terms now allow update emails to free and paid users (re-engagement, matching jobs, own-plan offers, personal outreach) and partner offers that Job Hunter sends itself; partners get no personal data, and we may earn a fee. No calls, texts or WhatsApp to CV phone numbers.
- Every update and offer email must carry a one-click unsubscribe that leaves account emails and alerts alone. Built: `email_choices` (Settings has separate Updates and Offers boxes; the email link stops both), `/unsubscribe/updates` and its RFC 8058 one-click route. A sender must check `mayEmail` per recipient and use `marketingLinks` and `marketingFooter` from `src/lib/services/email-choices.ts`. No campaign sender exists yet; listing recipients without a signed-in candidate will need a narrow, key-locked function like the alert sender's.
- PostHog session recording is described only while `NEXT_PUBLIC_POSTHOG_KEY` is set (`src/lib/analytics.ts`). When it is wired up it must mask every input and the CV, profile, documents, answers, notes and contacts; skip the sign-in pages and the extension; honour Global Privacy Control and Do Not Track; and keep recordings for 90 days at most.

## Shared job links (16 Dec 2026)

- The LinkedIn app's Share sends only the link (`/jobs/view/<number>/`), with no title or company. Reading LinkedIn's page to get them was tried once (an honestly labelled preview request) and LinkedIn refused it (HTTP 429), so Job Hunter does not open shared pages, and will not disguise requests to get past such blocks.
- Instead a bare link can be saved in one tap as "LinkedIn job <number>" with the company "Company not added yet" (`src/lib/unnamed.ts`). The job page, the Track card and the edit form then ask for the title and company.

## Beta waiting list (16 Dec 2026)

- Beta users join from a link shared in WhatsApp groups: `job-hunter.tech/join`, or `/join/<group>` to see which group each person came from. Anyone can create an account (Google, LinkedIn or email); while `beta_settings.approval_required` is on, new accounts wait on `/waiting` until the founder approves them on `/admin`, which emails them ("you're in", through Resend, no unsubscribe link as it is an account email).
- Chosen over refusing sign-ups without a code (the first version of this change), because Google and LinkedIn sign-ups cannot carry a code and most candidates sign up on a phone with Google.
- Skip the queue: an email on `beta_invites`, or a `beta_codes` code typed at sign-up or carried by a link (`/join/<group>?code=FRIENDS`). The link keeps the group and code in a cookie for 30 days, so they reach Google and LinkedIn accounts too (handed over on `/waiting`).
- Waiting accounts see only `/waiting` and Settings (to delete or download their account); the extension and Prepare APIs answer 403. The database refuses them agreement to Job Hunter's AI, so a missed check cannot spend AI credit. Declining an account also withdraws that agreement.
- `/admin` is for accounts in `app_admins` (added by hand in the SQL editor) and shows only name, email, sign-in method, group link, role, city and dates: no CVs or letters. Every database function checks the admin itself; no service role key is used.
- Off by default, so deploying changes nothing. To start: apply the migration, add yourself to `app_admins`, register `/api/cron/waiting` (already in `vercel.json`, uses the existing `CRON_SECRET`), then turn `approval_required` on.

## Unresolved inputs

- Hosting plan for commercial use (see above), and a separate database for preview deployments.
- Price, payment provider, billing entity and cancellation terms (needed before any checkout; the terms page says no payment is taken).
- Whether any employer could claim rights in the project (the fund requires disclosure).
