# Decisions

## Founder decisions (10 Dec 2026)

- Audience: India, starting with Bengaluru; product, consulting/strategy, marketing and relevant operations roles. 5–10 years of experience guides examples, not signup.
- Budget: tentative maximum US$100/month in new operating costs.
- **No paid model APIs without explicit founder approval.** AI help uses the candidate's own ChatGPT, Claude or Gemini app (copy and paste). Nothing in the app calls a model API.
- Hosted Supabase must be a **new, separate account**, never Hula Global's account or projects.
- First 30 days free per user; no card; no automatic charge. Prices and payment provider not yet approved.
- The repo is public; interviewee names in the roadmap are anonymised.

## Implementation defaults (changeable)

- Stack: Next.js 16 (App Router, Server Actions), Supabase (Postgres, Auth, Storage), Tailwind 4, Vitest.
- Trial starts at the first approved profile, set once by a server function.
- CV drafting and the fit check are deterministic rules (`keyword_evidence_v1`), not AI. They are explainable and free, and less clever than a model.
- Jobs are added by the candidate (pasted). The app never fetches a job URL.
- Moving a card to Applied by hand is recorded as `manual_move`; only the "Submitted" answer records `candidate_confirmed`.
- Opening the employer site uses a new tab; if the browser blocks it, the same tab navigates instead.

## Unresolved inputs

- Hosting provider and plan (commercial use allowed), and who owns the accounts.
- job-hunter.tech registration (must be registered to the founder) and DNS.
- Transactional email sender for sign-up confirmation in production.
- Whether any employer could claim rights in the project (the fund requires disclosure).
