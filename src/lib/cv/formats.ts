// CV formats we accept. Shared by the server parser and the browser file picker, so it imports nothing.

export const MAX_CV_BYTES = 5 * 1024 * 1024;
/** The landing preview posts to a route, and the host refuses request bodies over 4.5 MB. */
export const PREVIEW_MAX_CV_BYTES = 4 * 1024 * 1024;
export const PDF_MIME = "application/pdf";
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const DOC_MIME = "application/msword";
export const ODT_MIME = "application/vnd.oasis.opendocument.text";
export const RTF_MIME = "application/rtf";
export const TEXT_MIME = "text/plain";

/** Every CV format we accept, with the file extension we store it under. */
export const CV_FORMATS = {
  [PDF_MIME]: "pdf",
  [DOCX_MIME]: "docx",
  [DOC_MIME]: "doc",
  [ODT_MIME]: "odt",
  [RTF_MIME]: "rtf",
  [TEXT_MIME]: "txt",
} as const;
export type CvMime = keyof typeof CV_FORMATS;
/** For the file picker: extensions first (what people recognise), then MIME types. */
export const CV_ACCEPT = [...Object.values(CV_FORMATS).map((e) => "." + e), ...Object.keys(CV_FORMATS)].join(",");
export const CV_FORMATS_LABEL = "PDF, Word (.docx or .doc), OpenDocument (.odt), RTF or plain text";
