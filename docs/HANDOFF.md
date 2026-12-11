# Handoff

State as of 11 December 2026. The live site is https://job-hunter.tech, deployed from `main`. See ACCEPTANCE.md for what was tested and where.

## Done

- The four submission features: CV upload and approved profile; tracking board; fit check and truthful preparation with the candidate's own AI app; recording external applications.
- Account basics: sign-up with email confirmation, password reset, privacy notice and terms, JSON export (all rows, with links to original CV files), account deletion.
- Jobs can be edited and deleted. Approved documents download as Word (.docx) or plain text.
- Fixes for audit findings JH-01 to JH-16 and JH-18 (11 Dec 2026): see ACCEPTANCE.md and the pull requests.
- Automated tests: unit, database (integration) and browser tests, run by GitHub Actions on every pull request.

## Known gaps

- Production has been checked for sign-up, confirmation and sign-in only. The full reviewer journey has not yet been run on the live site.
- Vercel Hobby does not allow commercial use (see DEPLOYMENT.md). Preview deployments use the production database (see DEPLOYMENT.md).
- Backup restore has not been tested; there is no error monitoring beyond provider dashboards.
- CV parsing and the fit check are rule-based; unusual layouts need manual correction, and the checks can miss problems.
- The CV output is a sheet of approved wording changes, not a complete rewritten CV.
- Not built (Phase 1–3 backlog in the audit): contacts and tasks, job sources and alerts, Gmail sync, billing, MCP access.

## Next steps

1. Founder: approve applying the three 11 Dec migrations to the live database, then merge the audit pull requests.
2. Run the reviewer journey on the live site with a synthetic account, including password reset, export and deletion.
3. Founder decisions: hosting plan (Vercel Pro or another host), and a separate database for previews.
4. Then the audit's Phase 1–3 backlog, in the order in its section 5.
