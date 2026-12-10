# AI access

## Route A: candidate's own AI app (built)

1. The candidate chooses which approved facts to share. Email and phone are never included; the name only if they tick it.
2. Job Hunter builds a request with the facts, the job description (marked as information only) and strict rules: no new employers, dates, numbers, team sizes, degrees, certifications or skills; cite fact ids; reply in JSON.
3. The candidate copies it (or downloads .txt) into ChatGPT, Claude or Gemini themselves. Job Hunter sends nothing to any AI service.
4. They paste the reply back. We validate the JSON and check each claim against the cited facts:
   - **Blocked**: cites no facts or facts that were not shared.
   - **Check**: numbers, dates, responsibility words (led, managed, team of…), qualifications or names not in the cited facts.
5. The candidate accepts individual suggestions (blocked ones cannot be accepted) or edits the cover letter, then approves. Output is labelled as externally generated with the provider the candidate reported, never as verified.

## Route B: connector (MCP) — not built

Planned after Milestone A: a narrow, authenticated connector (read my profile version, read my job, list my applications, create a draft). Not shown in the app until tested.

## Route C: hosted API — not enabled

No model API keys exist in this project. Adding one needs founder approval, a budget limit and data-handling review.
