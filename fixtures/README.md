# Synthetic fixtures

Everything here is invented for development, tests and the reviewer demo. No real candidate data.

- `synthetic-cv.txt`: source text for a fictional candidate (Asha Rao).
- `synthetic-cv.pdf`, `synthetic-cv.docx`: generated from the text with macOS `cupsfilter` and `textutil`.
- `sample-job.txt`: a fictional job description.
- `sample-ai-reply.json`: a reply in the expected format, including deliberately unsupported claims to show the checks.

`synthetic-cv.doc`, `.odt` and `.rtf` are the same synthetic CV, converted from `synthetic-cv.txt` with macOS `textutil -convert <format>`. They test the extra upload formats.
