# AI access

## Route D: Job Hunter's own key (built, behind `HOSTED_AI_ENABLED`)

The main route where it is on: the candidate presses Prepare and nothing has to be set up. Job Hunter pays. The founder approved this on 14 Dec 2026, on paid Gemini with at most US$20 of prepaid credit.

- **Which AI runs:** the candidate's own usable key if they connected one (Route C), else Job Hunter's, else copy and paste (Route A). Model: `gemini-3.5-flash-lite` unless an admin switches it on /admin to another Gemini model, OpenAI, Anthropic or OpenRouter (`app_settings.hosted_provider`, `hosted_model`; key per provider `HOSTED_<PROVIDER>_API_KEY`). Run Test on /admin, and ideally the evals, before switching. On Claude, Job Hunter's AI asks for medium effort when preparing or adapting an application and low when building or improving a CV; a candidate's own Anthropic key always gets low, as they pay for it. Haiku 5.5 at medium had the fewest problems on the evals (18 Dec 2026, `evals/README.md`).
- **Each key must be on the provider's paid, no-training terms.** The pages say the company does not use what is sent to improve or train its models (`src/lib/ai/hosted-copy.ts`), which for Google is only true of a paid project, and for OpenRouter only with providers that train on data turned off. The app cannot check this.
- **Agreement:** nothing is sent until the candidate agrees (`set_hosted_ai_agreed()`, kept as `accounts.hosted_ai_agreed_at`, with the companies agreed to in `hosted_ai_agreed_providers`). They are asked on their first Prepare, and again after a switch to a company they have not agreed to, and can turn it off on Settings. The database refuses a run without it.
- **What each call costs:** every call on Job Hunter's AI is recorded with its action, model, tokens and run units, but no user id (`hosted_ai_calls`). /admin's AI use tab estimates the cost from prices entered there and shows what is left of the prepaid budget. It is an estimate: the provider's bill and its spending limit are what count.
- **Limits**, in `hosted_claim_run()` (cron secret required): 5 applications a month for each candidate (an adaptation is 0.25), 20 calls a month for each including failed ones, and 100 calls a day and 1,500 a month for everyone. A failed call hands back the application, not the call. Prepaid credit without auto-reload is the last stop.
- **Evals:** `npm run eval` scores real drafts on invented candidates. Run it before changing the instructions, checks, model or thinking (`evals/README.md`).
- **Thinking:** the model is asked for `MEDIUM` thinking; left alone it uses almost none and misses instructions. Candidates' own keys keep their provider's default. Building a CV uses less (below).
- **Cost:** about 0.8 US cents an application, measured on 72 eval drafts on 14 Dec 2026 (US$0.30 in and US$2.50 out per million tokens, thinking included). Real job ads are longer, so expect about 1 cent, and at most about 3. If every shared call were used at the most it could cost, the US$20 of credit would run out before the 1,500 calls did; drafting then stops and falls back to copy and paste.
- **Failures:** a 5xx reply is tried again after 1 and 3 seconds (also on candidates' own keys). The provider, status and its short code are logged as `[ai provider error]`, never its text. `[hosted ai failed] auth` or `quota` means the key or credit needs attention; `[hosted ai limit reached]` means a shared limit was hit.
- The prompt, claim checks and review are the same as Route C. Drafts are labelled "Job Hunter's AI (Gemini)".

- **Improve CV** (`src/lib/services/cv-improve.ts`, on an approved profile): four short questions, then a before and after of every change, then a new approved version and the Word file. It uses the same engine, agreement and limits as Prepare (Routes C and D) and counts as 0.25 of a run; with no AI the candidate's own words are merged as written.
  - Employers, titles, dates, skills and certifications are written by the app from what the candidate typed, never by the AI. The AI only rewords single lines, and gets the experience lines, skills and answers, not the name, email or phone number.
  - A suggestion with a number, name, skill or qualification its source lines do not have is left out. One with a bigger responsibility or result word, or that drops a number, adds a purpose, or changes whether the work is finished, is shown unticked with the reason. Applying runs the same merge and checks again on the server.
  - Missing keywords are worked out without AI, from the candidate's matched postings and the built-in skill list.
  - Unlike Prepare, it asks Gemini Flash-Lite for `thinkingBudget: 0`: single lines are short work, and every reply is checked by code. Google's pages (read 14 Dec 2026) list "minimal" thinking as this model's default and do not say whether 0 is accepted, so a 400 about thinking is tried once more without it. Not yet tried on a real key.

### Building a CV (one free per account)

`/profile/build` (`src/lib/services/cv-generate.ts`) drafts a CV from five questions or from pasted LinkedIn or old-CV text.

- **Which AI runs:** here the free build on Job Hunter's key comes first, then the candidate's own usable key, then copy and paste. This is the one place Job Hunter's key is used while the candidate has their own; they can choose their own key or app at the agreement step.
- **The free build:** `accounts.free_cv_builds_used`, taken by `consume_free_cv_build()` before the AI is called and handed back by `release_free_cv_build()` when no CV comes of it. Both need the cron secret. Each call also counts towards the 20, 100 and 1,500 call limits above, so retries after failures stay bounded.
- **What is sent:** the text entered, as numbered lines, with the name, emails, phone numbers and links taken out (`withoutContact()`). Education and certifications typed in the five-question form are used as written and not sent.
- **Checks** (`src/lib/cv/generate.ts`): every sentence must cite the lines it rests on and passes `checkClaims()` with no warning, or the candidate's own words are used instead. Employers, titles and dates come from the form; from pasted text, a job whose title or employer is not in that text is left out, and so are dates that do not appear together on one line. Skills must appear in what was entered.
- **Result:** a draft profile to check and approve. The Word file is `/cv`, made from the approved profile.
- The copy-and-paste request is not stored; the reply is checked against what the form still holds.
- **Thinking:** `MINIMAL` on `gemini-3.5-flash-lite`, on Job Hunter's key and the candidate's own, to keep the cost of a build down. It is the lowest level Google lists for this model, which has no "off" (thinking page, read 14 Dec 2026). Preparing applications still uses `MEDIUM`. The evals do not cover CV builds.
- **Skills** are found first without the AI: those typed, plus the built-in tags in `src/lib/skills.ts` that the lines mention, except broad ones such as "Sales", which the profile page only suggests. The AI is asked only for others.

### Reading a CV again (built, behind `HOSTED_CV_READ_ENABLED`)

On a draft made from an upload, when the rules seem to have missed jobs (`src/lib/cv/confidence.ts`), the candidate can have Job Hunter's AI read the CV again (`src/lib/services/cv-read-again.ts`). Off unless `HOSTED_CV_READ_ENABLED=1` and Job Hunter's AI is on.

- **Which AI runs:** Job Hunter's only, never the candidate's own key, with the same agreement, pause and limits (`hosted_claim_run`). The 0.25 run it claims is always handed back; the call still counts towards the 20, 100 and 1,500.
- **What is sent:** the CV's text as numbered lines, without email addresses, phone numbers, links, the names on the draft and the account, or a name the email spells. Another name, an address or a date of birth in the text is sent as it is, and the privacy notice says so. A CV over 20,000 characters is not offered this.
- **Checks** (`src/lib/cv/read-again.ts`): the reply gives line numbers, and the app copies those lines. A title, employer or date must be in the lines its job cites, and a skill or headline in the CV, or it is dropped. Name, email, phone and location never come from the AI. The result is used only when it has more jobs than the draft.
- **Cost, estimated and not measured:** about 3,000 tokens in and 1,000 out for a two-page CV: US$0.0034 on `gemini-3.5-flash-lite` (US$0.30 in, US$2.50 out per million, read 24 Dec 2026), about US$0.001 on `claude-haiku-5-5` (US$0.10 and US$0.50). At most about 11,000 in and 4,000 out: US$0.013 and US$0.004. It asks for the least thinking, as Improve CV does.
- **Recorded** as `cv_read` on /admin's AI use, with 0 run units.
- **Tests** use a stand-in for the AI; the browser tests load `e2e/fake-gemini.mjs` into the dev server, so nothing reaches Google.

## Route A: candidate's own AI app (built)

1. The candidate chooses which approved facts to share. Email and phone are never included; the name only if they tick it.
2. "Create request" saves a request in the database (`handoff_requests`, written only by `create_handoff_request()`): the approved profile version, the job as it is now, the chosen facts word for word, the package version (`handoff_v2`) and a hash of those inputs. The text to copy is built from that saved record: the facts, the job description (marked as information only), a request id, and strict rules: no new employers, dates, numbers, team sizes, degrees, certifications or skills; cite fact ids; copy the request id; reply in JSON. Changing the chosen facts needs a new request.
3. The candidate copies it (or downloads .txt) into ChatGPT, Claude or Gemini themselves. Job Hunter sends nothing to any AI service.
4. They paste the reply back. It must carry the `request_id` of a request in their own account for this job, and that request's profile version and job wording must still be current; otherwise they are asked to create a new request. Nothing from the page is trusted for this. Claims are checked only against the facts that request shared. Pasting the same reply twice creates no duplicates. A matching id shows which request a reply answers; it does not prove the AI used only those facts, so the checks below and the candidate's review still apply.
   We check each claim against the cited facts:
   - **Blocked**: cites no facts or facts that were not shared.
   - **Check**: numbers, dates, responsibility words (led, managed, team of…), qualifications or names not in the cited facts. In a cover letter, the approved headline and total years of experience also count as evidence ("17 years" only as a length of experience); CV lines must rest on their cited facts alone.
   - Lines that read the same as the candidate's own fact are left out. If nothing else is in the reply, it is refused.
5. The candidate accepts individual suggestions (blocked ones cannot be accepted) or edits the cover letter, then approves. Output is labelled as externally generated with the provider the candidate reported, never as verified.

## Route B: connector (MCP) — not built

Planned after Milestone A: a narrow, authenticated connector (read my profile version, read my job, list my applications, create a draft). Not shown in the app until tested.

## Route C: candidate's own key (built, behind `BYOK_ENABLED`)

The candidate can connect their own key on Settings ("AI engine: bring your own key"). Use is billed by the provider to the candidate, never to Job Hunter. Route A stays available and needs no key.

| Provider | Models offered | Notes |
|---|---|---|
| Gemini (Google AI Studio) | `gemini-3.5-flash-lite` (default), `gemini-3.6-flash`, `gemini-3.8-flash` | All have a free tier. On the free tier Google may use what is sent to improve its products; the page says so. Free key: https://aistudio.google.com/apikey |
| OpenAI | `gpt-6-luna` (default), `gpt-6.2-sol` | GPT-4o and GPT-4o mini leave the API on 14 Jan 2027, so they are not offered. |
| Anthropic | `claude-haiku-5-5` (default), `claude-sonnet-5-5` | |
| OpenRouter | any model id it lists (default `google/gemini-3.5-flash-lite`) | The key check confirms the id exists. |

Model ids were checked against each provider's own pages on 12 Dec 2026 (Gemini 2.5 Flash shut down on 1 Dec 2026). They live in `src/lib/ai/providers.ts`.

- **Saving a key:** the server sends one tiny request (at most 16 output tokens, 10-second limit) to check the key and model, then stores the key with `upsert_user_ai_connection()` (Supabase Vault, encrypted) and records the check with `cron_record_ai_connection_check()`. Only the last four characters are ever shown. A rejected key is not saved.
- **Using a key:** `runByokCompletion()` in `src/lib/ai/byok-router.ts` reads the key on the server with `get_user_ai_secret()` and the cron secret (no service-role key), calls the provider with plain `fetch` (no SDKs) in JSON mode, and parses the reply with the same `parseImportedResult()` as a pasted Route A reply, so claim checks and review apply unchanged. Keys go in request headers only, never in URLs, logs or error messages (`scrub()` and `redact()` remove them, even partly masked).
- **Failures** become `ByokConfigurationError` (no key, or the server cannot read it; nothing is sent) or `ByokProviderError` with a plain message: rejected key, out of quota, model not offered, timeout, network, refusal.
- **Hunt Agent preparation** (`src/lib/services/hunt.ts`): `prepareApplicationPackage()` drafts CV wording, a cover note of about 120 words and answers to new screening questions for one tracked job; `runBatchHunt()` does it for up to 5 of the best open matches, two at a time, one failure not stopping the rest. A job whose provider call failed stays in Saved without drafts, and the next batch tries it again. Called from `POST /api/hunt/prepare` from the Hunt page (`src/app/hunt/page.tsx`): its button prepares the best matches, and each job has its own "Prepare". Without a usable key, or with no runs left, the same button opens the copy-and-paste panel instead. On the review panel nothing is ticked for the candidate, a drafted answer can be copied only after they confirm it, and Job Hunter never submits: they open the employer's site and say when they have applied.
  - Questions with a saved answer are reused and never sent; drafted answers are saved as `confidence = 'inferred'`, never replace a saved answer, and become `verified` when the candidate confirms or saves them (marked in amber on Answers until then).
  - CV wording and the cover note are saved through the Route A request and import path (`create_handoff_request()`, `importExternalResult()`), so the same claim checks and approval apply; they are labelled "own AI key (provider)".
  - Without a usable key, or with `BYOK_ENABLED` off, it saves a Route A request instead and uses no run.
  - **Adapting a similar package:** when a match is at least 75% like a job in Ready or Applied (60% the role in the title, 40% the candidate's skills both postings mention; worked out without AI in `src/lib/fit/match.ts`), Hunt offers "Adapt from <company>" beside "Generate Fresh". `adaptApplicationPackage()` copies the accepted CV lines (or, if the sheet is not approved yet, those not blocked) whose facts still read the same, and sends the provider those lines, the facts behind them, the earlier cover note with that job's title and company, and what is new in the posting. At most 3 lines are reworded and the cover note is rewritten. Everything is saved as new drafts through the same claim checks, with a warning if a draft still names the earlier company; no approval is carried over and the earlier application is not changed. It counts as 0.25 of a run, so it is offered while at least that much is left.
  - 25 runs per calendar month: `hunt_claim_run()` claims one before the provider is called (resetting a count from an earlier month), `hunt_release_run()` hands it back if the call fails. Both need the cron secret. A key the provider rejects is marked not valid with `cron_record_ai_connection_check()`.

Any other model, provider or higher limit on Job Hunter's own key still needs founder approval.
