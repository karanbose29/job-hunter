# Job Hunter

An AI job hunter that helps candidates search for jobs and apply to them.

Live at **https://job-hunter.tech**.

> Status: early development. Being built for the No-Excuse Fund (deadline 15 Dec 2026).

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md) for the vision, target users, phased scope and open decisions.

## What works today

Upload a CV and approve your profile, track applications on a board, check fit against a pasted job description, prepare truthful CV wording with your own AI app (with claim checks), and confirm applications made on employer sites. See [docs/PRODUCT_SCOPE.md](docs/PRODUCT_SCOPE.md) for status and [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) for what is tested.

## Run it locally

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Needs Node 20+ and Docker.

```bash
npm install && npx supabase start && npx supabase db reset
npm run dev
npm test
npx playwright install chromium   # once
npm run test:e2e                  # browser tests, local only
```
