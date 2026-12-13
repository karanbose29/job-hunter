# Job Hunter

A private workspace that helps job candidates prepare truthful applications, with their own AI app or AI key, and keep track of them. It finds jobs on public job boards and feeds; it never scrapes LinkedIn or Naukri and never applies for you.

Live at **https://job-hunter.tech**.

> Status: early development. Being built for the No Excuses Fund (deadline 15 Dec 2026). See [docs/HANDOFF.md](docs/HANDOFF.md) for what is done, deployed and tested.

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md) for the vision, target users and phased scope. It is a planning snapshot; [docs/DECISIONS.md](docs/DECISIONS.md) records what has since been decided.

## What works today

Sign up (with password reset), upload a CV and approve your profile, track applications on a board, edit or delete jobs, check fit against a pasted job description, find jobs matched to your profile, prepare truthful CV wording with your own AI app (with claim checks), copy approved wording into employer forms with a Chrome extension, download approved documents as Word files, confirm applications made on employer sites, and export or delete all your data. See [docs/PRODUCT_SCOPE.md](docs/PRODUCT_SCOPE.md) for status and [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) for what is tested.

## Run it locally

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Needs Node 20+ and Docker.

```bash
npm install && npx supabase start && npx supabase db reset
npm run dev
npm test
npx playwright install chromium   # once
npm run test:e2e                  # browser tests, local only
```
