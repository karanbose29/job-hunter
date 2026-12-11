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
| Web app | Vercel project `job-hunter` (team `job-hunter12`), Hobby plan for now | Framework preset **Next.js**; production branch **`main`**; `job-hunter.tech` is the primary domain, `www` redirects to it |
| Database, auth, CV storage | Supabase project `njhninlzntxapmodcfdi` (Mumbai, ap-south-1) in its own account, not Hula's | Site URL `https://job-hunter.tech`; redirect allow-list `https://job-hunter.tech/auth/confirm` and `https://job-hunter-three-rho.vercel.app/auth/confirm`; email confirmation on |
| Auth email | Resend, domain `job-hunter.tech` verified | Supabase custom SMTP: host `smtp.resend.com`, port 465, user `resend`, password = a Resend **sending-only** API key; sender `hello@job-hunter.tech` ("Job Hunter"); limit 30 emails/hour |
| Inbox | Google Workspace (hello@job-hunter.tech is an alias) | Unchanged |

Do not send Job Hunter mail through the Google account: it belongs to a different business, and its credentials must not live in Job Hunter's settings.

### Environment variables on Vercel

`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable key), set for **Production and Preview**. Preview builds fail without them. No secret key is set; the app never uses one.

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
2. Merge when all checks pass. Vercel deploys `main` to job-hunter.tech within about a minute.
3. If the change includes a migration, apply it to production first (below), with the founder's go-ahead.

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

- Vercel Hobby is non-commercial only. The founder decided (10 Dec) to move to Pro (about US$20/month) when the app is ready, before launch.
- **Preview deployments use the production database**, because the Preview environment has the same two variables. A preview is only visible to the Vercel account, but its code can read and write live data for whoever signs in to it. Options: a second free Supabase project for previews (needs the founder), or turning previews off. Until then, do not sign in to previews of unreviewed code with a real account.
- Branch protection (require CI before merge) is a GitHub setting for the founder to turn on.
- The reviewer journey in ACCEPTANCE.md has been run locally; on production only sign-up, email confirmation and sign-in have been checked so far.

## Rollback and restore

Not yet tested on a hosted project. Before launch: take a backup, restore it into a separate project and record the measured time here.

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
