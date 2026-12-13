"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { cvFileProblem, sizeLabel } from "@/lib/cv/file-check";
import { CV_ACCEPT, CV_FORMATS_LABEL } from "@/lib/cv/formats";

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
  const problem = file ? cvFileProblem(file)?.message ?? null : null;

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
