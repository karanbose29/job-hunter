-- Proactive assistant: two more dashboard suggestions, so they can be snoozed and dismissed like the
-- rest. "referral_ask": someone the candidate knows works where they are about to apply, and no one
-- there has been asked. "referral_checkin": a referral request has had no answer for a week.
-- Only the list of allowed suggestion types changes. Safe to run twice; nothing existing is touched.

alter table public.assistant_actions drop constraint if exists assistant_actions_action_type_check;
alter table public.assistant_actions add constraint assistant_actions_action_type_check check (action_type in
  ('interview_date', 'interview_prep', 'thank_you', 'follow_up', 'find_contact', 'ghosted', 'stalled_ready', 'watchlist_role',
   'referral_ask', 'referral_checkin'));
