# Integrations

| Integration | State | Notes |
|---|---|---|
| Job boards / ATS feeds (Greenhouse, Lever, Ashby, aggregators) | Unverified, not built | Milestone B. Each needs documented permission for display and retention. |
| Gmail sync | Not built | Milestone B, behind a flag, approved threads only. |
| Consumer AI apps | Copy and paste (Route A) | No connector, no cookies, no automation. Needs no key; always available. |
| Candidate's own AI key (Gemini, OpenAI, Anthropic, OpenRouter) | Built, behind `BYOK_ENABLED` (Route C) | Key checked with one tiny request, stored in Supabase Vault, read on the server with the cron secret. Billed to the candidate by their provider. See AI_ACCESS.md. |
| Forwarded job-alert emails | Removed 13 Dec 2026 | Setting up forwarding was too much to ask of candidates. The webhook and the setup card are gone; `accounts.inbound_alias` and the database functions remain, unused. Replaced by alert channels. |
| Himalayas job search (`himalayas.app/jobs/api/search`) | Built | Used for the "India remote" channel. Its API terms allow showing jobs on our own site without asking: keep `applicationLink` unchanged, show a visible credit, do not pass jobs on to other boards, remove them once closed. No key. |
| We Work Remotely RSS (programming, product) | Built | Its RSS page lets anyone use the feeds if links go back to We Work Remotely. Jobs limited to another region are left out. |
| Google Alerts RSS (`google.com/alerts/feeds/…`) | Built | Each candidate makes their own alert, signed in to their own Google account, and pastes its RSS link. Google states no specific terms for this feed that we found. |
| Google News RSS | Not used | The feed itself limits use to a personal, non-commercial feed reader, and company searches return news, not jobs. The server refuses its address. |
| Remotive RSS | Not used | Its terms restrict reuse and point commercial users to a paid API. The server refuses its address. |
| Chrome extension (`extension/`) | Built, loaded by hand; not in the Chrome Web Store | Saves the page the candidate clicks on through `/share`, and shows approved wording to copy. No content scripts; never reads AI chat sites; never fills or submits a form. See [extension/README.md](../extension/README.md). |
| MCP connector | Not built | Milestone B. |
| Payments | Not built | Prices and provider not approved. |
| Employer application sites | Link out only | The app opens the candidate's link; it never fetches or fills employer pages. |
