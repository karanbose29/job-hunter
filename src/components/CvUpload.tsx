"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { CV_ACCEPT, CV_FORMATS, CV_FORMATS_LABEL, MAX_CV_BYTES } from "@/lib/cv/formats";

const EXTENSIONS: readonly string[] = Object.values(CV_FORMATS);

function sizeLabel(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Why this file cannot be uploaded, checked in the browser before sending; the server checks again. */
function problemWith(file: File): string | null {
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  if (ext === "pages") return "Apple Pages files can't be read. In Pages, choose File → Export To → PDF or Word, then upload that.";
  if (!EXTENSIONS.includes(ext)) return `This file type can't be read. Use ${CV_FORMATS_LABEL}.`;
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_CV_BYTES) return `This file is ${sizeLabel(file.size)}. The limit is 5 MB.`;
  return null;
}

function UploadButton({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className="btn btn-primary" disabled={!ready || pending} aria-disabled={!ready || pending}>
      {pending ? "Reading your CV…" : "Upload and read CV"}
    </button>
  );
}

/** File picker for the CV upload form: a clear button, the chosen file's name and size, and early checks. */
export function CvUpload({ compact }: { compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const problem = file ? problemWith(file) : null;

  return (
    <div className={compact ? "flex flex-wrap items-center gap-2" : "space-y-3"}>
      <div className="space-y-1">
        {/* The real input stays in the form (so the file is sent) but is visually replaced by the button below. */}
        <input
          ref={input}
          id="cv"
          name="cv"
          type="file"
          aria-label="CV file"
          accept={CV_ACCEPT}
          className="sr-only"
          onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn" onClick={() => input.current?.click()}>
            {file ? "Choose a different file" : "Choose your CV"}
          </button>
          <span className={file ? "" : "hint"} aria-live="polite">
            {file ? <><strong>{file.name}</strong> <span className="hint">({sizeLabel(file.size)})</span></> : "No file selected yet"}
          </span>
        </div>
        {problem && <p className="notice notice-warn" role="alert">{problem}</p>}
        {!compact && <p className="hint">{CV_FORMATS_LABEL}. Up to 5 MB.</p>}
      </div>
      <UploadButton ready={!!file && !problem} />
    </div>
  );
}
