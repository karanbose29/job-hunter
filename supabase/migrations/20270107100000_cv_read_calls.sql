-- Calls on Job Hunter's AI can now be for reading a CV again too (/admin's AI use). Nothing else changes:
-- the calls are claimed, limited and handed back by hosted_claim_run and hosted_release_run as they are.
alter table public.hosted_ai_calls drop constraint if exists hosted_ai_calls_kind_check;
alter table public.hosted_ai_calls add constraint hosted_ai_calls_kind_check
  check (kind in ('prepare', 'adapt', 'cv_build', 'cv_improve', 'cv_read', 'test', 'assistant'));
