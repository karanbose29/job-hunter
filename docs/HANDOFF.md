# Handoff

Branch `feat/milestone-a`. See ACCEPTANCE.md for what was tested and how.

## Done

All four Milestone A capabilities, auth, RLS, private CV storage, export and deletion, trial clock, 42 automated tests, synthetic fixtures and reviewer account.

## Known gaps

- Not deployed; the fund requires a live .tech site (see DEPLOYMENT.md).
- No way to edit or delete a job after adding it.
- Cover letter export is plain text; no DOCX/PDF export yet.
- CV parsing is rule-based; unusual layouts need manual correction.
- "Continue on employer site" falls back to same-tab navigation when pop-ups are blocked.

## Next steps

1. Founder: new Supabase account, hosting account, register job-hunter.tech.
2. Deploy, enable email confirmation, run the reviewer journey on the live site.
3. Edit/delete job, DOCX export, Playwright test of the core journey.
4. Then Milestone B.
