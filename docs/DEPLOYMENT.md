# Deployment

## Local

```bash
npm install
npx supabase start        # needs Docker (OrbStack)
npx supabase db reset     # applies supabase/migrations
cp .env.example .env.local   # fill from: npx supabase status -o env
node scripts/seed-demo.mjs   # synthetic reviewer account
npm run dev               # http://127.0.0.1:3000
```

Environment variables (names only): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Test-only: `SUPABASE_TEST_SECRET_KEY`, `DEMO_REVIEWER_EMAIL`, `DEMO_REVIEWER_PASSWORD`. The app itself never uses a secret key.

## Production (live since 10 Dec 2026)

The No Excuses Fund requires the product's primary public website to be live on a .tech domain registered to the founder when submitting (deadline 15 Dec 2026, US Pacific Time). That is now the case: **https://job-hunter.tech**.

| Piece | Service and account | Settings |
|---|---|---|
| Domain | job-hunter.tech, registered to the founder at GoDaddy | DNS stays at GoDaddy |
| Web app | Vercel project `job-hunter` (team `job-hunter12`), Hobby plan for now | Framework preset **Next.js**; production branch **`main`**; `job-hunter.tech` is the primary domain, `www` redirects to it; functions run in Mumbai (`bom1`, set by `regions` in `vercel.json`), next to the database. Vercel's default, Washington (`iad1`), adds about 200 ms to every database call |
| Database, auth, CV storage | Supabase project `njhninlzntxapmodcfdi` (Mumbai, ap-south-1) in its own account, not Hula's | Site URL `https://job-hunter.tech`; redirect allow-list `https://job-hunter.tech/auth/confirm` and `https://job-hunter-three-rho.vercel.app/auth/confirm`; email confirmation on |
| Auth email | Resend, domain `job-hunter.tech` verified | Supabase custom SMTP: host `smtp.resend.com`, port 465, user `resend`, password = a Resend **sending-only** API key; sender `hello@job-hunter.tech` ("Job Hunter"); limit 30 emails/hour |
| Inbox | Google Workspace (hello@job-hunter.tech is an alias) | Unchanged |

Do not send Job Hunter mail through the Google account: it belongs to a different business, and its credentials must not live in Job Hunter's settings.

### Environment variables on Vercel

`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable key), set for **Production and Preview**. Preview builds fail without them. No Supabase secret key is set; the app never uses one.

`JOB_SOURCES_ENABLED=1` turns on job discovery (`/sources`) and the daily board re-check. **Set in Production since 12 Dec 2026** (a non-secret Config variable; not set for Preview). Without it `/sources` returns 404.

`HOSTED_AI_ENABLED=1` with `HOSTED_GEMINI_API_KEY` lets candidates prepare applications on Job Hunter's own key with nothing to set up (AI_ACCESS.md, Route D). **Not set anywhere yet** (14 Dec 2026). In this order: apply migration `20261221100000_hosted_ai.sql`; create a Google Cloud billing account for Job Hunter (not Hula) with prepaid credit and auto-reload off; create a key in that paid project; add both variables to Vercel, Production only, the key as a secret; redeploy, since the privacy and terms pages are built with the flag. It needs the same `CRON_SECRET` as alert emails. To stop it, remove `HOSTED_AI_ENABLED` and redeploy; Hunt goes back to own keys and copy and paste.

`HOSTED_CV_READ_ENABLED=1` also offers to read an uploaded CV again with that AI when the rules seem to have missed jobs (AI_ACCESS.md). **Not set anywhere yet** (24 Dec 2026). In this order: apply migration `20270107100000_cv_read_calls.sql` (dry run and approval first) before merging; run a paid check on invented CVs, with approval; change the date at the top of the privacy notice, which gains a line about this; add the variable in Vercel, Production only; redeploy. To stop it, remove the variable and redeploy.

`BYOK_ENABLED=1` shows "AI engine: bring your own key" on Settings, where a candidate connects their own Gemini, OpenAI, Anthropic or OpenRouter key. On in production since 14 Dec 2026. Steps used to turn it on: "Turning on own AI keys" below. It needs migrations `20261214100000_hunt_agent_byok.sql`, `20261215100000_ai_connection_checks.sql` and (for Hunt Agent runs) `20261217100000_hunt_agent_runs.sql` and the same `CRON_SECRET` and database hash as alert emails. Without the flag the card is hidden, saving is refused, and the Hunt page prepares jobs only through the candidate's own AI app. Candidates' use is billed to them by their provider; Job Hunter holds no model key.

Email forwarding was removed on 13 Dec 2026, so `INBOUND_EMAIL_ENABLED` and `INBOUND_EMAIL_SECRET` are no longer read and can be deleted in Vercel, along with the webhook and the `inbound` domain in Resend and the `inbound.job-hunter.tech` records at GoDaddy. Alert channels need no new variables: they are part of `JOB_SOURCES_ENABLED=1`, and need migration `20261218100000_alert_channels.sql` before the code that uses it.

The landing page's match preview needs no new variables either: it is on with `JOB_SOURCES_ENABLED=1`, uses `CRON_SECRET` to read the company list, and needs migration `20261219100000_landing_preview.sql` first (without it, visitors get "We couldn't reach the job list"). The page's bring-your-own-key and Hunt Agent wording appears only when `BYOK_ENABLED=1`.

`CRON_SECRET` (Secret, Production) authorises Vercel's daily calls to `/api/cron/boards` and `/api/cron/alerts`; its SHA-256 hash is in `public.alert_cron_keys`. **Set since 12 Dec 2026.** It unlocks only the scheduled functions, never the whole database.

### Chrome extension

The extension in `extension/` is not deployed by Vercel; each person loads it into Chrome ([steps](../extension/README.md)). It needs no environment variable and no migration. Its side panel calls `GET /api/extension/ready-packages` and `POST /api/extension/mark-applied` with the candidate's normal session cookie, so row-level security applies as on the site. Those endpoints accept our own pages and the extension ids in `EXTENSION_ORIGINS` (`src/lib/same-origin.ts`). The unpacked copy's id is fixed by the public `key` in the manifest. The Chrome Web Store copy gets its own id: set it as `CHROME_STORE_EXTENSION_ID` on Vercel (see [CHROME_WEB_STORE.md](CHROME_WEB_STORE.md)). The `/extension` page offers the beta zip, built before each deploy; `EXTENSION_DEMO_URL` (a Supademo link) adds the walkthrough, and `CHROME_STORE_LIVE=1` switches it to the store link.

### Turning on own AI keys

Founder steps, for Step 10. First apply `20261220100000_fractional_agent_runs.sql`: adapting a similar package fails without it (full runs work either way).

1. Vercel → project `job-hunter` → Settings → Environment Variables: add `BYOK_ENABLED` = `1`, **Production** only. `CRON_SECRET` must already be there; keys cannot be read without it.
2. Redeploy production: a new variable does not reach a deployment that already exists. The landing page then says "Your AI key is stored encrypted" instead of "No AI key or card needed".
3. Sign in to job-hunter.tech with a **synthetic** account that has an approved profile, and open Settings → "AI engine". The founder pastes their own key (a free Gemini key is enough: https://aistudio.google.com/apikey). It should show as connected with only its last four characters. Never paste a key into chat, a document or a screenshot.
4. On Hunt, press "Prepare" on one match. Drafts should appear under Ready with nothing ticked, and the runs left should go from 25 to 24. If another match says it is similar to that package, "Adapt from" should take a quarter of a run.
5. Approve one line and the cover note. Check that the Chrome extension, set to Production, shows only those.
6. Settings → Download export: it must not contain the key.
7. Remove the key on Settings. "Prepare" should open the copy-and-paste panel again. Then delete the key at the provider too.

If anything fails: remove `BYOK_ENABLED` and redeploy. The card disappears, and stored keys stay encrypted until their owner's account is deleted or the feature is turned on again and they are removed.

### DNS records at GoDaddy

| Type | Name | Value | Purpose |
|---|---|---|---|
| A | `@` | `216.198.79.1` | Vercel |
| CNAME | `www` | `6eef915f62a5b74b.vercel-dns-017.com` | Vercel |
| TXT | `resend._domainkey` | DKIM key from Resend | Resend |
| CNAME | `send` | `send.forge.rmta.net` | Resend |
| CNAME | `rsend` | `rsend-apne1.forge.rmta.net` | Resend |
| MX, TXT (`v=spf1`, `google-site-verification`) | `@` | Google Workspace | Inbox, leave alone |

### Shipping a change

1. Open a pull request into `main`. GitHub Actions runs lint, types, unit tests and the build, then the database and browser tests against a throwaway local Supabase (`.github/workflows/ci.yml`). Vercel builds a preview and adds its own check.
2. If the change includes a migration, dry-run it, get the founder's go-ahead, apply it (below), then merge. A pull request that says the migration is not backward-compatible must be merged within minutes of applying it.
3. Merge when all checks pass. Vercel deploys `main` to job-hunter.tech within about a minute. Check `https://job-hunter.tech/health` shows the new `version`.

### Changing the database

Migrations are never applied to production without the founder's go-ahead.

```bash
npx supabase db push --remote --dry-run   # lists the migrations that would run
npx supabase db push --remote             # after approval
npx supabase migration list --remote      # confirm local and remote match
```

### Rotating credentials

- Resend key: create a new sending-only key, paste it in Supabase → Authentication → Emails → SMTP Settings, then delete the old key in Resend.
- Supabase publishable key: update both Vercel variables, then redeploy.

### Not done yet

- **Hosting:** Vercel Hobby is non-commercial only. The founder decided (10 Dec) to move to Pro (about US$20/month) when the app is ready, before launch.
- **Previews use the production database**, because the Preview environment has the same two variables. A preview is only visible to the Vercel account, but its code can read and write live data for whoever signs in to it. Until this is decided, do not sign in to previews of unreviewed code with a real account. Options (founder decision):
  - A second free Supabase project for previews: create it in the Job Hunter Supabase account, push the migrations to it, and set the two Preview variables in Vercel to it. Free, but free projects pause after a week without use.
  - Turn previews off: Vercel → Settings → Git → Ignored Build Step, command `[ "$VERCEL_ENV" != "production" ]` (exit 0 skips the build, so only production builds). CI still tests every pull request against local Supabase.
- **Branch protection** is off (`GET /branches/main/protection` returns 404). Prepared settings, for the founder to apply in GitHub → Settings → Branches → Add rule for `main`, or with:

  ```bash
  gh api -X PUT repos/karanbose29/job-hunter/branches/main/protection --input - <<'JSON'
  {"required_status_checks":{"strict":true,"checks":[{"context":"Lint, types, unit tests, build"},{"context":"Database and browser tests (local Supabase)"}]},
   "enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null,
   "allow_force_pushes":false,"allow_deletions":false}
  JSON
  ```

  `enforce_admins: false` keeps the founder able to merge in an emergency. Read it back with `gh api repos/karanbose29/job-hunter/branches/main/protection`.

## Monitoring

- `GET /health` (public, uncached) answers 200 `{"ok":true,"checks":{"auth":true,"database":true},"version":"<commit>"}`, or 503 when Supabase auth or the database does not answer. It returns no user data. A free uptime monitor (for example UptimeRobot or Better Stack's free tier) can poll it every 5 minutes and email hello@job-hunter.tech; signing up is the founder's choice.
- Server errors are logged as one JSON line (`"event":"server_error"`) from `src/instrumentation.ts`, with the method, the route, the path with ids replaced, the error digest and a redacted message (no emails, row contents, ids, tokens, keys or query strings; see `src/lib/redact.ts`). Read them in Vercel → Logs, filtered on `server_error`. The error page shows the same digest as a support reference.
- Provider dashboards: Supabase (database health, auth logs, storage usage) and Resend (email delivery).

## Rollback and restore

Not yet tested. Never test a restore against the production project.

**What has to come back:** the Postgres database (all tables and the auth users) **and** the CV files in the `cvs` storage bucket. A database backup does not contain storage files.

**Procedure (to rehearse in a separate, throwaway Supabase project, then record the measured times here):**

1. Database dump of production (read-only for production):

   ```bash
   npx supabase db dump --linked --role-only -f prod-roles.sql
   npx supabase db dump --linked --schema auth,public,storage -f prod-schema.sql
   npx supabase db dump --linked --data-only --schema auth,public,storage -f prod-data.sql
   ```

   Auth users live in the `auth` schema and storage object records in `storage`, so both are included. Keep these files out of the repository; they contain personal data.
2. Storage: copy every object in `cvs` with a script using a secret key for the **source** project (read) and the **target** project (write), keeping the same paths. Record the object count and total bytes before and after.
3. Restore into the throwaway project: apply roles, schema, then data with `psql`; run the storage copy.
4. Check: row counts per table match; a synthetic account signs in; its CV downloads; export works.
5. Record: the dump time (recovery point), the elapsed time for steps 1 to 4 (recovery time), and any manual fixes. Delete the throwaway project.

Paid Supabase plans add daily backups and point-in-time recovery for the database (not storage); which plan, if any, is a founder decision (BUDGET.md). Rolling back code alone is covered under "Releasing the closure stack".

## Google and LinkedIn sign-in

The login page asks Supabase which providers are switched on (cached for five minutes) and shows a
button only for those. Nothing in Vercel needs changing. Use the hello@job-hunter.tech accounts,
never Hula Global's.

Supabase callback for both providers: `https://njhninlzntxapmodcfdi.supabase.co/auth/v1/callback`

**Google**
1. Google Cloud console → new project "Job Hunter" → APIs & Services → OAuth consent screen:
   External; app name Job Hunter; support email hello@job-hunter.tech; app domain
   https://job-hunter.tech, privacy https://job-hunter.tech/privacy, terms https://job-hunter.tech/terms;
   scopes: `openid`, `email`, `profile` only (these need no Google review). Publish the app so it is
   not limited to test users.
2. Credentials → Create OAuth client ID → Web application. Authorised JavaScript origin
   `https://job-hunter.tech`; authorised redirect URI: the Supabase callback above.
3. Supabase → Authentication → Sign In / Providers → Google: paste the client ID and secret, enable.

**LinkedIn**
1. developer.linkedin.com → Create app (needs a LinkedIn company page for Job Hunter; logo and
   privacy policy URL https://job-hunter.tech/privacy).
2. Products → request "Sign In with LinkedIn using OpenID Connect".
3. Auth → Authorized redirect URLs: the Supabase callback above.
4. Supabase → Authentication → Sign In / Providers → LinkedIn (OIDC): paste the client ID and secret, enable.

**Check:** within five minutes the button appears on https://job-hunter.tech/login. Sign in once with
each. A person who already has an email-and-password account with the same email is signed in to
that same account (Supabase links verified emails).

Local development has both providers on with placeholder ids (`supabase/config.jsonc`) so the
browser tests can check the redirect; they cannot complete a real sign-in.

## CV parsing worker

CV text is extracted in a worker thread (`src/lib/cv/parse-worker.mjs`, which loads `extract-core.mjs`) with a 256 MB heap cap; it is terminated after 15 seconds. The worker is started from a file path, so `next.config.ts` lists both files in `outputFileTracingIncludes` and keeps the parser packages in `serverExternalPackages`. After a build, `.next/server/app/profile/page.js.nft.json` must list both files and `unpdf`, `mammoth`, `word-extractor` and `fflate`.

## Alert emails (B4)

Built and off. The in-app Job alerts page (`/alerts`) works without any of this. Steps 1, 3 (`CRON_SECRET` only) and 4 were done on 12 Dec 2026 for the board re-check. To send alert emails, what remains is step 2 and the rest of step 3 (`RESEND_API_KEY`, `APP_URL`, `ALERTS_EMAIL_ENABLED=1`), with the founder's approval, then a redeploy:

1. **Database secret.** Generate a secret of at least 32 characters (for example `openssl rand -hex 32`). In the Supabase SQL editor run `insert into public.alert_cron_keys (key_hash) values (extensions.digest('<secret>', 'sha256'));`. The app holds no all-access database key; this secret unlocks only `claim_alert_digests` and `record_alert_delivery`.
2. **Resend key.** Create a separate **sending-only** Resend API key for alerts (not the Supabase SMTP key).
3. **Vercel environment (Production):** `CRON_SECRET` = the same secret, `RESEND_API_KEY`, `APP_URL=https://job-hunter.tech`, `ALERTS_EMAIL_ENABLED=1`.
4. **Schedule.** `vercel.json` runs `/api/cron/alerts` daily at 03:30 UTC (09:00 India). Vercel sends `Authorization: Bearer $CRON_SECRET`; any other caller gets 401. Until step 3, the run answers `{"ok":true,"off":true}` and does nothing.

Each run sends at most 50 emails, inside Resend's free daily limit. Rotate the secret by inserting the new hash, updating `CRON_SECRET`, then deleting the old row.

## Scheduled board re-checks

`vercel.json` also runs `/api/cron/boards` daily at 03:00 UTC (08:30 India), half an hour before alert emails. It re-reads each followed board not checked (or, if never checked, not added) in the last 20 hours, using the employers' public posting APIs only, and updates that board's matches against its owner's approved profile, so alerts can include new jobs.

**On since 12 Dec 2026.** It needs `JOB_SOURCES_ENABLED=1` and the same `CRON_SECRET` and database hash as alert emails (the Resend key is not needed). Without the flag it answers `{"ok":true,"off":true}`; without the secret, 401. Each run reads Job Hunter's company list first (below, about 30 seconds), then stops starting new followed boards after 10 seconds, four at a time, at most 100 (feeds count as boards, and a ready-made channel is read once for everyone who follows it); boards left over are first in line the next day.

## Jobs for you (company list)

Migration `20261213100000_job_catalog.sql` adds `catalog_companies` (52 companies checked on 12 Dec 2026 to have open roles in India on Greenhouse, Lever, Ashby or SmartRecruiters), `catalog_jobs` (their open postings, public job-ad data) and `catalog_deliveries` (per candidate, when jobs were last delivered). The same daily run reads companies not read for 20 hours, 12 at a time for up to 25 seconds, with each posting's text (migration `20261213120000_catalog_details.sql`, up to 6,000 characters, for the skills check; all 52 took about 15 seconds in a local run), then delivers to candidates due for up to 8 seconds. One candidate's failure does not stop the others: the run's answer counts `candidates_skipped` (account or profile gone meanwhile) and `candidates_failed` (logged as `[catalog delivery failed]` with the step and error code only, and tried again the next day). A candidate also gets a delivery when they open Find jobs (approving a profile leads there), at most hourly unless their profile changes. Only the first delivery for a newly approved profile makes the page wait; the hourly top-up runs after the page is sent (Next.js `after`), and shows on the next visit. If no company has been read for 26 hours (the daily run failed or has not run yet), opening Find jobs reads the list after the page is sent, up to 20 seconds, using `CRON_SECRET` on the server.

A posting is delivered when its title contains a wanted role as a phrase (from the approved preferences, or the profile headline when none are chosen), or has every word of the role and mentions at least three of the candidate's skills (shown as related); its place must be theirs or remote anywhere (eligibility shown as one to check), and nothing may rule it out. Their own place comes first, then the most skills. At most 200 a delivery and 500 open unsaved ones. Delivered postings land in the candidate's `found_jobs` (`from_catalog = true`), where saving, hiding, matching and alerts already work.

To add a company: check that its public board lists roles in India, then insert a row into `catalog_companies` (a production change, so with the founder's approval). Set `active = false` to stop reading one.

## Ask Job Hunter (in-app and Telegram)

The in-app messenger works with no setup: its answers come from rules over the candidate's own board. Two parts are off until switched on:

**AI answers** (paid, founder's approval needed). Questions no rule covers get the four shortcuts. With `ASSISTANT_AI_ENABLED=1` and Job Hunter's AI on, they go to the provider chosen on /admin instead: a compact summary only (stage counts, up to 10 job titles and companies, today's list, the watchlist), at most 400 output tokens and the least thinking. `assistant_ai_claim` allows 15 a day per candidate and counts each call in the same daily (100) and monthly (1,500) limits as Prepare; /admin's pause stops it too. Calls show on /admin's AI use as "Ask Job Hunter".

**Telegram bot.**

1. In Telegram, message @BotFather: `/newbot`, a name (Job Hunter) and a username ending in `bot`. Copy the token. Optionally `/setdescription`, `/setuserpic` (the logo mark) and `/setcommands` with `brief - What's due today`, `stalled - What's stalled`, `help - What I can answer`, `stop - Unlink this chat`. Keep the bot out of groups: `/setjoingroups` → Disable.
2. Make a webhook secret: `openssl rand -hex 32`.
3. Set, in Vercel (Production only, then redeploy) and in `.env.local` for a local try: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME` (without @). `CRON_SECRET` must already be set (it is in Production): the bot reaches the database only through it.
4. Apply migration `20261231200000_ask_job_hunter.sql` to production (dry run first) before merging the code.
5. Register the webhook once, from a terminal (the token stays on your machine):

   ```
   curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
     --data-urlencode "url=https://job-hunter.tech/api/webhooks/telegram" \
     --data-urlencode "secret_token=$TELEGRAM_WEBHOOK_SECRET" \
     --data-urlencode 'allowed_updates=["message"]'
   ```

   Check with `getWebhookInfo`. Telegram sends the secret in `X-Telegram-Bot-Api-Secret-Token`; anything else gets 401.

Candidates link a chat from Settings › Ask Job Hunter in chat apps (`/account#channels`): Connect Telegram makes a one-time link valid 15 minutes, and Start in Telegram links it. `/stop` in the chat or Disconnect in Settings unlinks it. The daily briefing (off by default) goes out with the alerts cron at 09:00 India, once a day, only when something is due. Without the three variables the webhook answers `{"ok":true,"off":true}` and Settings shows Telegram as coming soon.

