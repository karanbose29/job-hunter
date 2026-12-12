# Data model

All tables are in `supabase/migrations/`. Every user-owned row has `user_id` referencing `auth.users(id)`; row-level security allows only the owner to read or write it. Triggers also check that child rows (applications, events, notes, assessments, documents) point at a parent owned by the same user.

| Table | Purpose |
|---|---|
| `accounts` | One row per user, created at sign-up. `trial_started_at` is set once by `start_trial_if_needed()`; users cannot write it. |
| `cv_upload_attempts` | Server-owned upload ledger: every attempt, its reserved storage path, size and outcome (`reserved`, `stored`, `rejected`, `failed`). Written only by `admit_cv_upload()`, `end_cv_upload()` and `complete_cv_upload()`; users can read their own. Storage accepts a CV file only into an open reservation. |
| `cv_documents` | Uploaded CV files (private `cvs` bucket, path `<user id>/<uuid>.<ext>`) and the extracted text. |
| `profile_versions` | Draft and approved profile versions. Approved versions are immutable (trigger). Facts have ids `F1..Fn`. |
| `jobs` | Jobs the candidate added. Private to that user. |
| `applications` | One per job per user. Stage, closed reason, next action, employer link, confirmation state, `applied_provenance`. |
| `application_events` | Append-only history with provenance (`candidate_reported`, `candidate_confirmed`, `manual`). |
| `notes` | Free-text notes on an application. |
| `assessments` | Fit check results, versioned by profile version and method. |
| `handoff_requests` | Each request a candidate copied to their own AI app: approved profile version, job snapshot, the facts shared (word for word), package version, inputs hash. Written only by `create_handoff_request()`; users can read their own. |
| `job_sources` | Company job boards a candidate follows (Greenhouse, Lever or Ashby, by board name), at most 20. Written only by `add_job_source()`, `claim_source_check()` (at most once per board every 10 minutes) and `record_source_failure()`; users can read and remove their own. |
| `found_jobs` | Postings read from a followed board: title, company, location, workplace, type, department, pay text, posting link (https only), a summary of at most 600 characters, first and last seen, `gone_at` when it leaves the board, `dismissed_at`, and `saved_job_id` once saved to the tracker. Written only by `record_source_fetch()` (accepted only for a claimed check; at most 500 per check; unsaved gone postings are forgotten after 30 days or beyond 500 per board), `dismiss_found_job()` and `save_found_job()`. Removing a board removes its postings; saved jobs stay. `match`, `match_level` and `match_profile_version` hold the explained match against the approved preferences, written only by `record_matches()` for the caller's own postings and approved profile; a newer approved profile, or a change to the posting's title, location, workplace or pay, makes it stale and the app recomputes it. |
| `saved_answers` | The candidate's reusable answers to application questions (at most 100; one per question, any case). `fact_ids` notes which approved facts a starter answer quoted. |
| `message_drafts` | The candidate's saved introduction, follow-up and thank-you drafts, one of each per application (same-owner trigger). Never sent by Job Hunter. |
| `contacts` | People the candidate adds themselves: name, company, job title, email, phone, an https profile link, how they know them, notes. At most 1,000. Never imported. |
| `application_contacts` | A contact on an application, with a role (recruiter, hiring manager, referrer, interviewer, other), a referral status for referrers only (database check), and when they were last in touch. One per contact per application; same-owner trigger. |
| `tasks` | Follow-ups: a title, an optional due date, done time, and optionally the application and contact they are about (same-owner trigger). At most 500 open and 5,000 in all. Deleting the job deletes its tasks; deleting the contact keeps the task without the name. |
| `alert_settings` | The candidate's alert choices: email on or off (off by default), daily or weekly and which weekday, which sections, a private unsubscribe token, when the last email went. Changed only through `save_alert_settings` and `unsubscribe_alerts`. |
| `alert_deliveries` | One row per candidate per day an alert email was due: sending, sent, failed (with the email service's status code only) or skipped, with section counts. Read-only to the candidate. |
| `alert_cron_keys` | SHA-256 hashes of the scheduled sender's secret. No one can read it through the API. Without a row, the scheduled functions refuse. |
| `document_versions` | Prepared CV wording and cover letters. `handoff_request_id` names the request a reply answered (one wording sheet and one letter per request). Origin (`external_ai`, `manual`), reported provider, claim checks, `draft`/`approved`, `prepared`/`submitted`. The original CV and profile are never changed. |

## Lifecycle and deletion

- `confirm_submission()` moves a card to Applied once, inside a row lock, and logs one event; repeats are no-ops.
- Account deletion is a recorded process (`account_deletions`, one row per user):
  1. `begin_account_deletion()` saves the request (repeating it counts an attempt, never resets it) and closes open upload reservations.
  2. While the row exists, trigger `refuse_while_deleting` rejects inserts and updates on every user table ("account is being deleted"), and the storage insert policy refuses new CV files.
  3. The app removes CV files through the Storage API, repeating until none remain.
  4. `delete_my_account()` refuses unless deletion was started and no files remain, then deletes the auth user; every row cascades, including the request. It sets a transaction-local flag so the cascade's `set null` updates pass the freeze.
  5. On any failure `note_deletion_error()` records the reason. The account stays locked; every page shows a banner, and the Account page's "Finish deleting" resumes from step 1. Deletion cannot be cancelled once started, because files may already be gone.
- Backups held by the hosting provider expire on the provider's schedule, separately from live deletion; this is not instant global erasure. Retention depends on the Supabase plan (see BUDGET.md); it is not configured by the app.
