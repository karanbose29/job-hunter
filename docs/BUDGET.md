# Budget

Ceiling: about US$100/month in new operating costs (tentative). Target well below it. As of 11 Dec 2026 the only purchase is the domain. Vercel Pro plus Supabase Pro would be roughly US$45/month, inside the ceiling.

| Item | Current | To decide before launch |
|---|---|---|
| Local development | US$0 (Docker on the founder's Mac) | - |
| AI inference | US$0 until `HOSTED_AI_ENABLED` is on; then at most US$20 of prepaid Gemini credit, approved 14 Dec 2026 | Auto-reload stays off; limits in AI_ACCESS.md, Route D. More credit, or another model, needs founder approval |
| Database, auth, storage | US$0: Supabase free plan, own account, project in Mumbai | Free projects pause when inactive, and backup retention on the free plan has not been checked. Decide whether to pay for a plan that does not pause and includes daily backups (Supabase Pro was about US$25/month; check the pricing page on the day) |
| Preview database | Not set up; previews use production | Optional second free Supabase project (US$0) |
| Monitoring | US$0: `/health` endpoint and Vercel logs | Optional free uptime monitor (US$0 tier) |
| Web hosting | US$0: Vercel Hobby | Hobby does not allow commercial use. Founder decision (10 Dec): move to Pro (about US$20/month) when the app is ready, before launch; or choose another host |
| Domain | job-hunter.tech, registered to the founder at GoDaddy | Renewal price and date: record here |
| Transactional email | US$0: Resend free plan (sending-only key) | Free plan daily and monthly limits; Supabase caps auth email at 30/hour |
| CI | US$0: GitHub Actions on a public repository | - |

Prices change; check each provider's current pricing page on the day of purchase and record it here.
