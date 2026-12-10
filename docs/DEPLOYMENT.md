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

## Production (not done; needs the founder)

The No Excuses Fund requires the product's primary public website to be live on a .tech domain registered to the founder when submitting (deadline 15 Dec 2026, US Pacific Time).

1. Founder creates a **new** Supabase account (not Hula's) and a project in an India-near region.
2. Apply migrations: `npx supabase link --project-ref <ref>` then `npx supabase db push`.
3. In Supabase Auth: turn on email confirmation, set the site URL to `https://job-hunter.tech`, and set up an email sender.
4. Founder registers job-hunter.tech and creates a hosting account; set the two env vars; deploy this repo.
5. Point the domain's DNS at the host. Do not change any existing Google Workspace MX records.
6. Create the reviewer account with synthetic data only, then run the reviewer journey in ACCEPTANCE.md against the live site.

## Rollback and restore

Not yet tested on a hosted project. Before launch: take a backup, restore it into a separate project and record the measured time here.
