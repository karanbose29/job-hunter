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

## Route C: hosted API — not enabled

No model API keys exist in this project. Adding one needs founder approval, a budget limit and data-handling review.
