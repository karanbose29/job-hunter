-- Accept more CV formats: old Word (.doc), OpenDocument (.odt), RTF and plain text, alongside
-- PDF and .docx. The app identifies each file from its contents and rejects macros and embedded
-- objects before storing anything; this list is the storage-level backstop.
update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
  'text/plain'
]
where id = 'cvs';
