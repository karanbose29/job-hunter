# Handoff

Branch `feat/milestone-a`. See ACCEPTANCE.md for what was tested and how.

## Done

All four Milestone A capabilities, auth, RLS, private CV storage, export and deletion, trial clock, 48 automated tests plus 3 Playwright browser tests, synthetic fixtures and reviewer account.

## Known gaps

- Not deployed; the fund requires a live .tech site (see DEPLOYMENT.md).
- Approved documents download as Word (.docx) or plain text; no PDF export.
- CV parsing is rule-based; unusual layouts need manual correction.
- "Continue on employer site" falls back to same-tab navigation when pop-ups are blocked.

## Next steps

1. Founder: new Supabase account, hosting account, register job-hunter.tech.
2. Deploy, enable email confirmation, run the reviewer journey on the live site.
3. Full reviewer run on the live site. (Edit/delete job, Word export and Playwright browser tests are done.)
4. Then Milestone B.
