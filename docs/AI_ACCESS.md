# AI access

## Route A: candidate's own AI app (built)

1. The candidate chooses which approved facts to share. Email and phone are never included; the name only if they tick it.
2. "Create request" saves a request in the database (`handoff_requests`, written only by `create_handoff_request()`): the approved profile version, the job as it is now, the chosen facts word for word, the package version (`handoff_v2`) and a hash of those inputs. The text to copy is built from that saved record: the facts, the job description (marked as information only), a request id, and strict rules: no new employers, dates, numbers, team sizes, degrees, certifications or skills; cite fact ids; copy the request id; reply in JSON. Changing the chosen facts needs a new request.
3. The candidate copies it (or downloads .txt) into ChatGPT, Claude or Gemini themselves. Job Hunter sends nothing to any AI service.
4. They paste the reply back. It must carry the `request_id` of a request in their own account for this job, and that request's profile version and job wording must still be current; otherwise they are asked to create a new request. Nothing from the page is trusted for this. Claims are checked only against the facts that request shared. Pasting the same reply twice creates no duplicates. A matching id shows which request a reply answers; it does not prove the AI used only those facts, so the checks below and the candidate's review still apply.
   We check each claim against the cited facts:
   - **Blocked**: cites no facts or facts that were not shared.
   - **Check**: numbers, dates, responsibility words (led, managed, team of…), qualifications or names not in the cited facts.
5. The candidate accepts individual suggestions (blocked ones cannot be accepted) or edits the cover letter, then approves. Output is labelled as externally generated with the provider the candidate reported, never as verified.

## Route B: connector (MCP) — not built

Planned after Milestone A: a narrow, authenticated connector (read my profile version, read my job, list my applications, create a draft). Not shown in the app until tested.

## Route C: candidate's own key (built, behind `BYOK_ENABLED`)

The candidate can connect their own key on Settings ("AI engine: bring your own key"). Use is billed by the provider to the candidate, never to Job Hunter. Route A stays available and needs no key.

| Provider | Models offered | Notes |
|---|---|---|
| Gemini (Google AI Studio) | `gemini-3.5-flash-lite` (default), `gemini-3.6-flash`, `gemini-3.8-flash` | All have a free tier. On the free tier Google may use what is sent to improve its products; the page says so. Free key: https://aistudio.google.com/apikey |
| OpenAI | `gpt-6-luna` (default), `gpt-6.2-sol` | GPT-4o and GPT-4o mini leave the API on 14 Jan 2027, so they are not offered. |
| Anthropic | `claude-haiku-5-5` (default), `claude-sonnet-5-5` | |
| OpenRouter | any model id it lists (default `google/gemini-3.5-flash-lite`) | The key check confirms the id exists. |

Model ids were checked against each provider's own pages on 12 Dec 2026 (Gemini 2.5 Flash shut down on 1 Dec 2026). They live in `src/lib/ai/providers.ts`.

- **Saving a key:** the server sends one tiny request (at most 16 output tokens, 10-second limit) to check the key and model, then stores the key with `upsert_user_ai_connection()` (Supabase Vault, encrypted) and records the check with `cron_record_ai_connection_check()`. Only the last four characters are ever shown. A rejected key is not saved.
- **Using a key:** `runByokCompletion()` in `src/lib/ai/byok-router.ts` reads the key on the server with `get_user_ai_secret()` and the cron secret (no service-role key), calls the provider with plain `fetch` (no SDKs) in JSON mode, and parses the reply with the same `parseImportedResult()` as a pasted Route A reply, so claim checks and review apply unchanged. Keys go in request headers only, never in URLs, logs or error messages (`scrub()` and `redact()` remove them, even partly masked).
- **Failures** become `ByokConfigurationError` (no key, or the server cannot read it; nothing is sent) or `ByokProviderError` with a plain message: rejected key, out of quota, model not offered, timeout, network, refusal.
- **Not built yet:** no page uses `runByokCompletion()` yet (the Hunt Agent comes next); marking a key invalid after a failed run uses `cron_record_ai_connection_check()` once it does.

Job Hunter itself still holds no model API key, and adding one still needs founder approval, a budget limit and data-handling review.
