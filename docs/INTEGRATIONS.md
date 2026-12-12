# Integrations

| Integration | State | Notes |
|---|---|---|
| Job boards / ATS feeds (Greenhouse, Lever, Ashby, aggregators) | Unverified, not built | Milestone B. Each needs documented permission for display and retention. |
| Gmail sync | Not built | Milestone B, behind a flag, approved threads only. |
| Consumer AI apps | Copy and paste (Route A) | No connector, no cookies, no automation. Needs no key; always available. |
| Candidate's own AI key (Gemini, OpenAI, Anthropic, OpenRouter) | Built, behind `BYOK_ENABLED` (Route C) | Key checked with one tiny request, stored in Supabase Vault, read on the server with the cron secret. Billed to the candidate by their provider. See AI_ACCESS.md. |
| MCP connector | Not built | Milestone B. |
| Payments | Not built | Prices and provider not approved. |
| Employer application sites | Link out only | The app opens the candidate's link; it never fetches or fills employer pages. |
