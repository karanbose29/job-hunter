"use client";
import { useState } from "react";
import { CopyButton } from "@/components/CopyButton";

/** The cover letter's editable text, with a button that copies it as it stands now, edits included. */
export function LetterField({ id, text }: { id: string; text: string }) {
  const [value, setValue] = useState(text);
  return (
    <>
      <label htmlFor={id} className="label">Cover letter (edit before approving)</label>
      <textarea id={id} name="text" value={value} onChange={(e) => setValue(e.target.value)} className="textarea" style={{ minHeight: "12rem" }} />
      <CopyButton text={value} label="Copy text" />
    </>
  );
}
