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
- The Chrome extension sends the job's description as well as the page's address and title (15 Dec; before, only text the candidate selected). It reads it only when the candidate clicks Send, on that one page, together with the employer and location when that data names them (they win over the tab title, which for confidential Naukri postings names a city where the company would be): from the schema.org JobPosting data the page publishes for search engines, or else a known job board's description box. Selected text still wins. Since 20 Dec it also sends the job's own title, from that data or, on LinkedIn, from the job's heading and the company beside it: LinkedIn's desktop tab title names the search, not the job, when the job is open beside a search list, and its layouts differ by window width. Nothing else on the page is read, nothing runs in the background, and it stops working only if a board changes its page, in which case the candidate pastes the description from a toggle on the job page or the save screen. This is reading a page the candidate is looking at, at their request, not collecting jobs from LinkedIn or Naukri.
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

## Beta: open sign-up, join links and beta credits (16 Dec 2026)

- Job Hunter stays open to everyone during the beta: no waiting list or invite gate (both were tried in this change and dropped, so fund reviewers and anyone else can sign up and use it straight away).
- Share `job-hunter.tech/join/<group>` in WhatsApp groups. The link keeps the group's name in a cookie for 30 days; email sign-ups carry it in their metadata and `/auth/confirm` hands it over for Google and LinkedIn (only for an account made in the last day). `/admin` counts accounts per group.
- The founder picks beta users on `/admin` and gives them +5 Prepare runs at a time (or −5), or since 17 Dec 2026 any whole amount under "Other amount…". The bonus raises their monthly allowance until taken back. The shared limits (100 calls a day, 1,500 a month) stay, so total AI spend stays bounded within the approved Gemini credit.
- `/admin` is for accounts in `app_admins` (added by hand in the SQL editor), shows only name, email, sign-in method, group, join and sign-in dates and Prepare use (no CVs, profiles or letters), and every database function checks the admin itself; no service role key is used.

## Admin controls: pause switch, extra CV builds and change log (16 Dec 2026)

- `/admin` has a pause switch for Job Hunter's AI. While paused, the database refuses every new Prepare run and free CV build on it (no redeploy needed); candidates' own keys and AI apps keep working, and nothing is counted against them. It exists to protect the prepaid Gemini credit if use spikes.
- The founder can give extra free CV builds, 1 at a time (0 to 20 extra, so 1 to 21 in all), and take them back. They still count against the shared daily and monthly limits.
- `/admin` shows the latest 30 changes (gave or took back runs or CV builds, paused, resumed) with who made them. The log itself still stores ids and amounts only; names and emails are looked up when it is shown, so a deleted account shows as "a deleted account".

## Role title bank (16 Dec 2026)

- When a candidate approves a profile, each role in it that was not in their previous approved profile adds 1 to that title's count in `role_title_bank`. Only the title and the count are kept, never who, so counts stay after an account is deleted. Existing approved profiles were counted once when the bank was made.
- `/admin` lists titles not on the role list, most used first, and marks those used by 3 or more candidates. The founder approves (under a tidied or better name) or rejects each. Approved titles show under "More roles" in everyone's role picker; nothing is added without review, because typed titles can be typos, jokes or name a person.
- Rejecting an approved title takes it off the list for new choices; roles candidates already chose stay as they are. Approved titles have no other names, so matching jobs by them works as it does for any typed title.

## Admin bin: 30-day removal with restore (17 Dec 2026)

- On `/admin`, "Remove…" on a person moves the account to a bin with an optional reason. It reuses account deletion's freeze (an `account_deletions` row), so nothing of the account can change and background jobs and Job Hunter's AI skip it; it also sets `auth.users.banned_until` and ends every session, so a page already open stops working within the hour its access token has left. Admins cannot bin themselves or another admin.
- Restore undoes it until deletion starts. Deleting for good needs the account's email typed, "empty bin" for the whole bin, or nothing once 30 days are up; accounts past 30 days are deleted when `/admin` next opens (up to 5 a visit). The nightly jobs cannot do it: they have no sign-in, and production has no service role key.
- Deletion works like self-deletion: CV files first, through the Storage API with the admin's own sign-in, which storage policies allow only for an account whose deletion has started (`admin_may_purge_folder`); then the login, which removes every row. The log keeps that an account was binned and deleted, without the reason or email.
- Self-deletion on Settings is unchanged and immediate.

## Custom credit amounts (17 Dec 2026)

- Under "Other amount…" on each person, the founder gives or takes back any whole number of Prepare runs and free CV builds at once, with an optional note. The +5 runs and +1 CV build buttons stay for the usual case.
- The limits per person are unchanged: 0 to 100 extra runs a month and 0 to 20 extra CV builds. A request past them gives what fits; the message says so, and the change log records what was actually given. The shared daily and monthly limits still bound total AI spend.
- All four buttons now use `admin_adjust_credits`, so the log is always the real change. Notes are cleared when a binned account is deleted.

## Choosing which company runs Job Hunter's AI (17 Dec 2026)

- On /admin, under "Change AI…", the founder picks Gemini, OpenAI, Anthropic or OpenRouter, and a model. A provider without its key in Vercel cannot be picked. The switch moves everyone at once and is logged.
- Agreement is per company. A candidate who agreed to Gemini is asked again before anything goes to another company; the agreement screens, Settings, the CV builder, the home page and the privacy notice name the current one. Everyone who agreed before this change counts as agreeing to Gemini.
- Test, next to Switch, drafts one invented application (the first eval case, no real person's data) on the chosen model with the real prompt and runs the eval checks. One paid call, not counted against anyone.
- No new key is added by this change. Adding `HOSTED_OPENAI_API_KEY`, `HOSTED_ANTHROPIC_API_KEY` or `HOSTED_OPENROUTER_API_KEY` is the founder's decision to pay that provider, with a spending limit set first. OpenRouter must be set to skip providers that train on data, as the privacy notice says.
- Gemini's thinking setting is sent only to Gemini. The shared and per-person limits count runs, not tokens, so they apply unchanged on every provider.

## Admin console for thousands of accounts (17 Dec 2026)

- /admin is a full-width page with tabs (Users, Recent changes, Role titles, Bin), a table of 25, 50 or 100 people per page, filters and sort kept in the page link, and a slide-over panel per person (`?user=`). Chosen over expanding rows and a split view because it keeps every column and handles thousands of people.
- Filters: search, batch, join link, location, experience band, target role and activity. Location, experience and target role come only from the latest approved profile and preferences, as the candidate wrote them; Bengaluru and Bangalore stay separate. Company, function, industry and age are not shown: they are not recorded, and guessing them from CVs would be wrong and, for age, sensitive. The privacy notice says what admins can see.
- A batch label (Wave 1 ...) is set only by admins and never shown to candidates. It is separate from the join link, which records where someone signed up.
- Bulk changes (runs, CV builds, batch) always ask first; above 50 people the admin types the number. The database refuses if the number no longer matches. Each bulk change is one line in Recent changes, with one line per person shown in their panel. The per-person limits still apply. Move to bin can be bulk too (Karan, 17 Dec 2026), with a guard: ticked people only, never "everyone matching"; at most 50 at a time; a reason is required and the number is always typed. Each person goes through the single-person checks, so the admin and other admins are skipped, and everyone stays restorable for 30 days. The terms now say we may close accounts that break them.
- Batches are shown as folders (Karan, 17 Dec 2026): one folder per person, admin-only, stored as `accounts.admin_batch`. A folder list above the table filters by folder; Move to folder in the bulk bar and the panel takes an existing name or a new one, which creates the folder. Rename and delete move everyone in the folder at once, only if its count still matches; deleting puts them in No folder. A folder exists while someone is in it, so there are no empty folders and no new table. Folder names should stay neutral (Wave 1, WhatsApp group A), never a judgement about the person.

## AI use and prepaid spend on /admin (17 Dec 2026)

- Each call on Job Hunter's AI is recorded with its action, provider, model, tokens, run units and whether it worked, with no user id (Karan: totals only). Before this, only a daily count existed, so tokens and cost start from the day it ships.
- Prices are entered on /admin per model (US$ per million tokens), not kept in code, because they change. Calls on a model with no price are counted and flagged, never priced as zero.
- The prepaid budget (US$20 to start) and the day it started are set on /admin; remaining = budget minus estimated spend since that day. Top-ups mean changing both.
- The summary is its own "AI use" tab, so the people table stays at the top of /admin; the top line gives "about $X left of $Y".
- The cost is an estimate (no cached-input discounts; the model asked for, not a dated version). The provider's own spending limit stays the real stop.

## Candidate funnel and PostHog (17 Dec 2026)

- /admin has a Funnel tab from our own tables: signed up, CV in, profile approved, prepared a job, applied, each with its share of the step before and of everyone, plus active in the last 7 days and applications tracked. It filters by folder and join link, so beta groups can be compared. Counts only; no change to the privacy notice.
- PostHog comes in its own PR, after Karan creates a Job Hunter PostHog account (US region, free plan, $0 billing limit; not Hula's). Replays hide all text and every input (not only inputs): layout, clicks, scrolls, timings and errors only, as the privacy notice already says. Nothing is recorded on sign-in, /admin, /account or the extension; GPC and Do Not Track are honoured.
- Built (17 Dec 2026): `src/instrumentation-client.ts` loads PostHog only with `NEXT_PUBLIC_POSTHOG_KEY` and no GPC or DNT. Replays mask every input and all text (`maskTextSelector: "*"`), and autocapture keeps no element text or attributes; console logs, request headers and bodies are off. Not recorded: /login, /forgot-password, /reset-password, /auth, /join, /account, /admin, /extension (`recordingAllowed`). Visits are linked to the account by its id only (`identify`), and unlinked on sign-out.
- Events (`EVENTS` in `src/lib/analytics.ts`) are sent from the server after the response (`trackEvent`, skipped on GPC or DNT headers), except `landing_preview_completed`, which has no account and is sent from the browser. Details are short labels and counts: which AI, how a job was marked applied, an import's source and count. `cv_saved` means the profile from the CV was approved.
- PostHog project settings: masking total, network headers and bodies off, recordings kept 30 days, client IP discarded, third-party AI features and AI training off. Events are kept up to a year (the notice says so).
- Fixed after the live check (17 Dec 2026): the sign-in page was recorded (masked) when recording started a moment after moving there, so the page is now re-checked every second. Admin accounts send nothing (browser opt-out, and `trackEvent` checks `is_admin()`), so testing never counts; test with a non-admin account. PostHog discards the IP only after working out a city-level location, so the notice says "approximate location worked out from your IP address" again (Karan's choice over turning GeoIP off).

## Unresolved inputs

- Hosting plan for commercial use (see above), and a separate database for preview deployments.
- Price, payment provider, billing entity and cancellation terms (needed before any checkout; the terms page says no payment is taken).
- Whether any employer could claim rights in the project (the fund requires disclosure).

## Beta invites and group links (17 Dec 2026)

- Sign-up stays open to everyone (no invite-only switch): fund reviewers and anyone else must be able to sign up and use Job Hunter straight away. An invite only adds a group and a bonus.
- `/admin` → Invites sends up to 20 personal invites at a time from hello@job-hunter.tech through Resend (the same sending-only key as alerts; no new service). Each link (`/invite/<code>`) works once for 30 days. Supabase's `inviteUserByEmail` was not used: it needs the service role key, which production never holds.
- An invitee's email is kept only to send the invite and is cleared when it is used, revoked or expires (at most 30 days). The privacy notice says so.
- Group links are the existing `/join/<group>` links, now optionally managed on `/admin` with a bonus (default +5 Prepare runs, +1 CV build), a use limit and an on/off switch. A plain `/join` link still only records the group. When a link is off or full, people can still sign up from it, without the bonus.
- One invite bonus per account, ever, and only for an account made in the last day, so old accounts cannot collect bonuses by opening links.
- Users gains a "No CV yet" filter. Users already pages at 25, 50 or 100.
- CSV upload (17 Dec 2026): `/admin` → Invites reads a CSV in the browser (the column of email addresses is found by its values; a first name or name column, if any, gives "Hi Ana,"). Up to 100 a send, through Resend's batch API in one request (all or none). Resend's free plan allows 100 emails a day, so a bigger file is sent one batch of 100 a day. The first name is kept only as long as the email address (`invite_links_clear_name`).

## Admin sources tab (17 Dec 2026)

- `/admin` → Sources shows Job Hunter's company list (the catalog) with each company's health (OK, board not found, could not read, failures in a row), open jobs and last read, with Sync now, Pause / Resume and Add a company (board link or name; read straight away).
- Sync now reads one company at once with the morning run's own record functions and `CRON_SECRET`; candidates get new matches at the next morning run. Refused while a check of that company is under way (unless it started over 5 minutes ago).
- Failures are counted (`fail_streak`), never acted on: nothing pauses itself, so nothing disappears for candidates without the founder seeing it.
- Candidates' own boards are shown by company with follower counts (and "Add to list"); Job Hunter's suggested feeds by name with follower counts; feeds and Google Alerts candidates added themselves only as totals, because a feed address can be personal. The privacy notice says what admins see.

## Skills from a CV with no skills section (18 Dec 2026)
- Many senior CVs have only Experience and Education. When no skills section is found, the draft takes the built-in skills its lines name (less the too-broad ones, as Build CV does) and says so; the candidate removes any that do not fit.
- Word field marks (\x0E and similar) are dropped when a file is read, so they no longer become profile lines.
- The Skills section offers "Find skills with AI" (prominent under 5 skills, "Suggest skills with AI" otherwise), on a draft and on an approved profile. It needs the same agreement as Improve CV, sends only the headline, experience lines and listed skills, and counts a quarter of a run (kind cv_improve, so no migration).
- The reply is checked: a skill is added only when its words are in the candidate's own lines; anything else is only offered, first in the list with the AI's reason, and nothing is saved until the candidate saves.

## Learning signals, PR 1: measure (18 Dec 2026)
- Closed-loop learning starts by measuring, with no AI: `cv_parse_metrics` (per approved CV profile, numbers only) and `learning_signals` (short labels: missed headings, skills added off our list, skills removed, employers saved from outside the catalog, drafts rewritten 15% or more).
- The parser's draft is overwritten on Save, so at approval the stored CV text (`cv_documents.extracted_text`) is read again with today's rules and compared with what was approved. No new copy of the CV is kept.
- Labels are checked twice (`shortLabel` in code, `learning_label` in SQL): at most 6 words and 80 characters, no @, link or run of digits. The candidate's own name, employers and titles are never labels.
- Writes only through `record_learning` for the signed-in candidate (no insert or update grants, so nobody can mark a label reviewed). Candidates read and export their own rows; rows are frozen during deletion and go with the account; 180 days at most.
- `/admin?tab=learning` shows accuracy by file type and labels 3 or more people produced, leaving out accounts in the bin or being deleted. Reviewing them is PR 2. Roles typed under Other stay in `role_title_bank`.
- Not built: "Ask Job Hunter" intents (there is no Ask box yet).

## Learning signals, PR 2: review and rules (18 Dec 2026)
- Admins review labels on /admin, Learning. A label shows only once 3 or more people who count produced it, enforced in SQL. Nothing becomes a rule without a click, and every click is in Recent changes.
- Approving a heading asks for its section; an added skill can be renamed; a removed skill is suppressed; a missing company needs its job board and joins the catalog; a rewritten draft is only marked seen.
- Rules live in two small tables the CV reader reads at every draft. We chose no cache: on Vercel a cache cleared on approve only clears on one server copy, and the read is two tiny queries per upload.
- Rules apply to the CV upload draft, the accuracy comparison and the skills picker. The landing preview and Build CV keep the built-in rules for now.
- Roles typed under Other stay in `role_title_bank`, which already has its own review. "Ask Job Hunter" intents wait until there is an Ask box.
- A bad rule is turned off, not deleted, and stops applying on the next read.

## Learning signals, PR 3: replay eval (18 Dec 2026)
- Two measures, both free and with no AI. In CI, 14 invented CVs with expected results; a change that scores below `evals/cv-replay/baseline.json` fails. Each night, the reader with today's rules reads every stored CV again and is compared with the profile the candidate first approved from it (later edits are not the reader's doing).
- The nightly job uses the cron secret through database functions, as the alert and catalog jobs do, because the service-role key is not allowed in production. Run now on /admin runs the same job on the server, so an admin's session never receives CV text.
- Only totals are kept (`cv_replay_runs`): percentages by part and by file type, the app version and how many rules were in use. Nothing is logged about any one CV.
- The replay only measures; it changes no rule. Rules are still approved by hand.

## CV reader: four layouts the replay missed (19 Dec 2026)
- Tabs between words are table cells or tab-aligned columns, so the reader joins them with commas into one role line. Old Word table cell marks (`\x07`) count as tabs.
- Dates such as `03/2020 - present` count as a role's dates, as `Mar 2020` already did. A number above 12 is never read as a month.
- A CV with no headings: from the first date range below the contact lines, the lines are its jobs, the lines above that its summary, and a line naming a degree with a year its education. A range such as `2014 - 2019` also matches the phone pattern, so contact lines are only looked for above it.
- The replay no longer counts the "Key projects" heading as a job. The reader was right; the scorer was wrong.
- Replay baseline raised to dates 1, number of jobs 1, overall 0.984.

## Google's own sign-in button (19 Dec 2026)

- Google's account chooser named the Supabase address (`<project>.supabase.co`) because the redirect sign-in returns there. The login page now uses Google's own button (Google Identity Services) on job-hunter.tech: Google hands the page an ID token, and the server signs in with `signInWithIdToken`, checked against a one-time nonce. No paid Supabase custom domain.
- It is on only when `GOOGLE_WEB_CLIENT_ID` is set (the same web client Supabase's Google provider uses), and falls back to the redirect sign-in if Google's script cannot load. LinkedIn is unchanged.
- Google shows "Job Hunter" once the OAuth consent screen's branding is verified for job-hunter.tech. The privacy notice says the button loads from Google.

## Delete my CV and profile (19 Dec 2026)

- /profile has "Delete my CV and profile" for a fresh start without deleting the account: every CV file and its text, every profile version, and the fit checks and prepared CV wording and letters made from them. It needs a tick to confirm.
- Jobs, applications, notes, contacts and credits stay. The free period carries on and does not restart, and the upload ledger stays, so the button cannot reset trials or upload limits.
- Files are removed before and after the database delete, so a file from an upload already under way is not left behind.

## Jobs and Hunt sorted by fit, with pay as the other order (19 Dec 2026)

- Both pages open with the best fit first, and every card shows its fit % and pay ("Not stated" when there is none). A Sort chip offers Best fit and Highest pay, plus Newest on Jobs. It lives in the URL as `sort`, like the filters.
- Fit % and pay are saved with each found job when it is matched, so the order holds across every page of Jobs. Pay is never converted: pay in the candidate's own currency (from their pay preference, else rupees) comes first, then other currencies, then no stated pay.
- "Run Hunt on top N" takes the top jobs in the order Hunt shows, and the button says which ("by fit" or "by pay"). Among equal fit, the preference order and "sort lower" rules still decide.

## Follow up by hand, with dates the candidate picks (19 Dec 2026)

- Follow up is still not a stage. It holds Applied cards whose follow-up date has come. That date is stored on the card (`applications.follow_up_due_on`): the date the candidate chose, else 7 days after they applied or last followed up, counted in India's calendar days. The automatic move after 7 days is unchanged, and nothing runs on a schedule.
- Candidates can drag a card into Follow up (due today), or use the ⋯ menu's "Follow up…", which asks for a date: today, tomorrow, in 3 days, in a week, in 2 weeks, or another date within a year. A card from Saved, Ready or a later stage moves to Applied with it, as a move to Applied does.
- Moving a card from Follow up back to Applied means "not yet": its date moves 7 days out. Following up, or any stage change, drops the chosen date, so the 7-day rule applies again.
- Every date a card has had is kept (`follow_up_dates`), with how it ended: followed up, changed, missed (it passed before the candidate followed up or changed it) or the card moved on. Board cards show the current date and the last three earlier ones; the job page lists them all and can change the date without script.
- The email digest and the assistant use the same date.

## One fit score, never from too little text (21 Dec 2026)
- Jobs and Hunt showed 100% for Swiggy, Wise, Freshworks and ixigo jobs while the saved job showed 16%. SmartRecruiters lists postings without their text, so about 750 catalog jobs were scored on their department alone: one "requirement", met, 100%. They also sorted to the top, so "Run Hunt on top 4 by fit" would have spent runs on them.
- Every surface now scores through `scoreJobFit` (`src/lib/fit/score.ts`): Jobs, the stored fit % Hunt and the Jobs sort read, the job page (its stored check re-read through `fitOutcome`) and the Chrome extension's preview. A unit test fails if a page or service calls the lower-level `assessFit` or `fitScore` itself.
- A posting with under 200 characters of text, or under 3 requirements read from it, gets no percentage: "Fit: open to check". With no fit % it sorts below every scored job (as before for nulls).
- Catalog descriptions keep their line breaks (the bullets requirements are read from). A list read that sends no text never blanks text read before. A changed text marks every candidate's copy of the posting for its fit % to be worked out again; the migration does that for all stored fit % once.
- The daily run reads up to 150 SmartRecruiters postings' own pages through the official Posting API, newest first; one that cannot be read is tried again after 7 days. The backlog of about 750 fills in over about 5 mornings. The cron's limit went from 60 to 120 seconds (Vercel Pro).
- /admin → Sources shows open catalog jobs with no description, or under 200 characters, by board.
- Saving a found job whose full description moves its fit % by 15 points or more, or between scored and open to check, sends `match_score_drift` to PostHog with the points and the kind of board only. The privacy notice says so.
- The extension's **Check my fit** sends the page's title, company, place and description to `POST /api/extension/preview-fit`, which scores it with no AI and stores nothing. Extension 1.0.4; the store copy updates when it is uploaded.
- Extension 1.0.5 (27 Dec 2026) checks by itself when the candidate opens the panel, clicks the icon or presses Refresh, but only sends a page that looks like one job's posting: listing data, a known board's description box, or job wording at an address that names jobs or careers. Moving to another job or tab clears the result; it never checks again without a click.
- 1.0.4 read nothing on Greenhouse and SmartRecruiters pages (no JSON-LD), and got Workday's description as one line. 1.0.5 reads SmartRecruiters' microdata, Greenhouse's and Workday's own description boxes, and, on other careers pages, the smallest part of the page worded like a posting (never on LinkedIn).
- Pay is not sent: the fit score does not use it, and as text it could count as a requirement. Remote work goes in the location, which the score does read.

## Test accounts and clean numbers (21 Dec 2026)
- Why: the Chrome Web Store showed 68 installs, PostHog 36 active users and /admin 7 accounts, of which 6 were test accounts. Installs count install events (synced profiles, reinstalls, reviews), PostHog counts browsers (mostly anonymous visitors), and /admin counts accounts; only /admin counts sign-ups. Non-admin test accounts were counted in the funnel and in PostHog.
- Karan chose (21 Dec 2026) a test-account flag first. An admin marks one account at a time in its /admin panel ("Mark as a test account"), logged in Recent changes. The Funnel tab counts real accounts only unless "Include test accounts" is picked; the Users tab can show only real or only test accounts and labels test accounts "Test". Nothing changes for the account itself.
- PostHog: signed-in visits and server events carry the person property `test_account` (true or false), never anything else about the person. In PostHog, leave them out with a "Test accounts" cohort (person property `test_account` = true) in the project's internal and test user filters.
- Email sign-ups now count as `signup_completed` when the address was confirmed in the last hour, not when the account was made, so a confirmation clicked hours later is no longer lost.


## Google Analytics on the website (21 Dec 2026)
- Karan asked (21 Dec 2026) for Google Analytics on the whole website, not only the Chrome Web Store listing, and chose the same rule as PostHog: no banner, not loaded when the browser sends Global Privacy Control or Do Not Track, and described in the privacy notice. It lives under Job Hunter's own Google account (k.bose29@gmail.com), never a Hula one, in a property separate from the Web Store listing's.
- Built: `src/instrumentation-client.ts` loads gtag.js only when `NEXT_PUBLIC_GA_ID` is a GA4 id (`gaId`). Google gets the path only, with no query or fragment and with invite codes and record ids replaced (`gaPath`); the referrer as a site only; the same page title everywhere; no account id. Google signals and ad personalisation are off. Google's tag always sends its own page view when it starts, ignoring `send_page_view: false`, and the first live check (21 Dec 2026) caught it sending the full address and the real page title. So the cleaned page and title are set before the tag is configured, Google's own hit counts the first page, and the app sends a page view on each later route change. Enhanced measurement is off for the stream, so Google reads nothing else from the page.
- Admin and test accounts turn Google Analytics off in that browser (`markGaOff`, stored as `jh-ga-off`) until a real account signs in there.

## Friend invites and Job Hunter Insiders, paid in one-time top-up runs (23 Dec 2026)
- Karan asked (23 Dec 2026) for two ways to earn credits: friends inviting friends, and an opt-in feedback group whose members agree to be contacted by email and phone.
- Credits are **one-time top-up runs** (Karan chose this over raising the monthly allowance, which is how `/admin` bonuses and invite links work): extra runs used after the month's 5, kept until used, at most 100 held. The cost stays fixed however many people invite or join. The shared daily and monthly limits on Job Hunter's AI still apply.
- **Friend invites:** every candidate has a link, `/r/<code>`, on Settings. A friend's referral pays only when the friend approves a profile, 5 runs to each side, for up to 5 friends per inviter; a chain works because everyone has their own link. Before paying, the friend's profile is compared inside the database with the inviter's profiles and the inviter's other friends': the same email or phone refuses it, the same name or mostly the same CV lines holds it for `/admin` (Insiders tab: Pay both or Refuse). No paid AI is used. Inviters see counts only. In the app it is called "Invite friends", because "Referrals" is already the tab for job referrals from contacts.
- **Job Hunter Insiders:** optional, on Settings and suggested on Hunt when runs are low. Joining asks for a WhatsApp number and email for feedback and a separate, unticked consent box ("may contact me by email, phone or WhatsApp to ask for feedback"); it is never a condition of using Job Hunter. Members get 10 top-up runs once, automatically, the first time their month's runs are used up, so the reward goes to people who use the product. Leaving deletes the number and email at once; `insider_bonus_at` stays so the 10 are not given twice. `/admin` lists members with their number and email, test accounts left out. The privacy notice says all of this, and keeps the promise that no phone number is used for updates or offers.

## First phone tester's feedback (24 Dec 2026)
- The CV reader checks a name instead of trusting its shape. A line is taken as the name when the email address in the CV, the name on the account or the file's name bears it out (`src/lib/cv/name.ts`). Otherwise only a line at the very top is used, with a note to check it, and never one with dates under it. Failing that, the account's name is used, with a note, or the field stays empty and Approve asks for it. An empty field is better than an employer's name.
- Letter-spaced text ("W O R K  E X P E R I E N C E"), common in CVs made with design tools, is put back into words before anything reads it, by the width of the gaps in a PDF. This works on how text is set, not on one CV's layout.
- Saving one section of a draft clears only the reader's notes about that section. It used to clear them all, so the bar said "Nothing to check" while roles were missing. With nothing left it says "Ready to approve".
- A phone keyboard's Go key could press Approve: some keyboards do not report it as Enter, which the form blocks. The form's default button is now a switched-off one.
- Jobs starts from the places on the profile, ticked in the Location filter, with "Show all locations" beside them. A profile that takes in a whole country starts with none ticked, since the filter works by city. The form always sends `loc=all`, so unticking everything stays that way.
- The Ask button is hidden where a bar holds the page's main action, and sits above the install bar.

## The AI reads a CV again when the rules miss jobs (24 Dec 2026)
- Karan asked (24 Dec 2026) to stop adding a rule for every new CV layout, and approved this plan and its cost the same day. The rules still read every CV first, free. When they seem to have missed jobs, the draft offers "Read my CV again" with Job Hunter's AI. It is off until `HOSTED_CV_READ_ENABLED=1`.
- **When it is offered** (`src/lib/cv/confidence.ts`): no jobs were read though lines outside education, awards and projects have a year, or there are fewer than three quarters as many jobs as date ranges. On invented CVs it is offered for 0 of the 14 replay CVs, 0 of 6 ordinary ones with awkward dates and all 11 hard ones, but the check was written against those last two sets, so how often real CVs need it is not known. "Most lines unplaced" was tried and dropped: it caught none of the hard ones, as the rules put lines in the wrong place rather than drop them. A doubtful name alone does not count, as the name is taken out before sending. A right number of jobs with a wrong title or employer is not noticed.
- **A tap, not automatic.** The privacy notice says things are sent only when asked, and a new candidate has agreed to nothing at upload.
- **Free to the candidate**, as the misread was ours: the quarter run it claims is handed back. The call still counts towards every limit, so the most Job Hunter can spend does not rise. Someone with no runs left that month cannot use it.
- **The AI sorts lines; it does not write.** It gets the CV as numbered lines and answers with line numbers. The few values it writes (title, employer, dates, headline, skills) are looked up in the CV and dropped when they are not there. A job without a title and both dates is not made into a role, so a missing end date never becomes "Present". Sentences no section took are named in a note.
- The rules' draft stays when the AI finds no more jobs, fails, or the draft changed meanwhile. Saved changes are replaced only after the candidate says so.
- Not yet known: how well a real model does this. No paid call has been made. Before switching it on, run a paid check on invented CVs, which needs its own approval.
