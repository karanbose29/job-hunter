import { CV_FORMATS, CV_FORMATS_LABEL, MAX_CV_BYTES } from "./formats";

export function sizeLabel(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Why this file cannot be read as a CV, from its name and size alone; the server also checks the bytes. */
export function cvFileProblem(file: { name: string; size: number }, maxBytes = MAX_CV_BYTES): { kind: "type" | "size"; message: string } | null {
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
  if (ext === "pages") return { kind: "type", message: "Apple Pages files can't be read. In Pages, choose File → Export To → PDF or Word, then upload that." };
  if (!(Object.values(CV_FORMATS) as string[]).includes(ext)) return { kind: "type", message: `This file type can't be read. Use ${CV_FORMATS_LABEL}.` };
  if (file.size === 0) return { kind: "size", message: "This file is empty." };
  if (file.size > maxBytes) return { kind: "size", message: `This file is ${sizeLabel(file.size)}. The limit is ${maxBytes / 1024 / 1024} MB.` };
  return null;
}
