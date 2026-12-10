-- Audit fix JH-01 (11 Dec 2026). Until now, answering "Submitted" marked every approved
-- document for that job as used, without the candidate choosing them. None of the existing
-- "submitted" labels were chosen by the candidate, so reset them; candidates now mark each one.
update public.document_versions set usage_label = 'prepared' where usage_label = 'submitted';
