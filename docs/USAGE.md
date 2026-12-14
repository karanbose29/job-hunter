# Seeing how people use Job Hunter

Off unless `POSTHOG_PROJECT_KEY` is set. Then our server sends a few named steps to PostHog's EU servers.

- **What can be sent** is fixed in `src/lib/usage-events.ts`: event names, and details that must be one of the listed words. There is no free text, so CV wording, job titles, companies, names and emails cannot be sent. Adding to that list means updating "How we see what works" in the privacy notice.
- **No browser code or cookies.** `PageSeen` tells our own `/api/seen` which kind of page opened. `src/lib/usage.ts` sends everything to PostHog from the server, so it sees Vercel's address, not the visitor's.
- **Who:** a one-way code for each account. Visitors without an account get a new code each time. No PostHog person profiles are made.
- **Do Not Track and Global Privacy Control** are respected: nothing is recorded.
- **No session recordings.** PostHog hides typed text by default but not ordinary page text, so a CV on screen would be recorded.
- **Never blocks anyone:** steps are sent after the response, with a 3 second limit, and failures are ignored. Counts can therefore be slightly low.

## Setting it up (founder)

1. Create an account at https://eu.posthog.com with hello@job-hunter.tech, not a Hula account. The free plan (1 million events a month, kept for 1 year) needs no card; do not add one.
2. Copy the **project token** (starts `phc_`). Not a personal API key (`phx_`), which can read data.
3. Vercel → `job-hunter` → Settings → Environment Variables: add `POSTHOG_PROJECT_KEY`, **Production** only, then redeploy.
4. Open the site, then PostHog → Activity. `page_opened` should appear within a minute or so.

## Useful views

- **Funnel:** `account_created` → `cv_uploaded` (result = read) → `profile_approved` → `draft_prepared` (result = prepared) → `draft_approved` → `marked_applied`
- **Where drafting fails:** `draft_prepared` broken down by `result`
- **Is the landing preview working:** `preview_tried` by `result`, next to `page_opened` with page = home

Test accounts are counted like anyone else.
