// CV text extraction. Plain JavaScript on purpose: the app imports it, and the parse worker
// (parse-worker.mjs) loads this same file straight from disk, so a slow or hostile file can be
// stopped by terminating the worker. Callers check a file's type and safety (inspectCv) first.
import { unzipSync } from "fflate";

/** @typedef {{ status: "parsed"; text: string } | { status: "no_text"; text: "" } | { status: "failed"; text: ""; reason: string }} ExtractResult */
/** @typedef {"pdf" | "docx" | "doc" | "odt" | "rtf" | "txt"} CvExt */

/** Text of an .odt: paragraphs and headings become lines; tabs, spaces and line breaks are kept. */
/** @param {Uint8Array} bytes @returns {string} */
function odtText(bytes) {
  const files = unzipSync(bytes, { filter: (f) => f.name === "content.xml" });
  const xml = new TextDecoder().decode(files["content.xml"]);
  const body = xml.replace(/^[\s\S]*?<office:body>/, "");
  return decodeXml(
    body
      .replace(/<text:s(?: text:c="(\d+)")?\s*\/>/g, (_, /** @type {string | undefined} */ n) => " ".repeat(Math.min(Number(n ?? 1), 100)))
      .replace(/<text:tab\s*\/>/g, "\t")
      .replace(/<text:line-break\s*\/>/g, "\n")
      .replace(/<\/text:(p|h)>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

/** @param {string} s @returns {string} */
function decodeXml(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, /** @type {string} */ h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, /** @type {string} */ d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

// RTF groups whose content is formatting or metadata, not document text.
const RTF_SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "footer", "headerl", "headerr", "footerl", "footerr", "listtable", "listoverridetable", "rsidtbl", "generator", "themedata", "colorschememapping", "datastore", "latentstyles", "xmlnstbl", "mmathPr", "fldinst"]);

/** Plain text of an RTF document. Embedded objects and pictures are skipped, never decoded. */
/** @param {string} rtf @returns {string} */
export function rtfText(rtf) {
  let out = "";
  /** @type {{ skip: boolean; uc: number }[]} */
  const stack = [];
  let skip = false;
  let uc = 1; // characters that follow a \u escape as its fallback
  let pendingSkip = 0;
  let i = 0;
  const emit = (/** @type {string} */ t) => {
    if (skip) return;
    if (pendingSkip > 0) { const drop = Math.min(pendingSkip, t.length); pendingSkip -= drop; t = t.slice(drop); }
    out += t;
  };
  while (i < rtf.length) {
    const c = rtf[i];
    if (c === "{") { stack.push({ skip, uc }); i++; continue; }
    if (c === "}") { const top = stack.pop(); if (top) { skip = top.skip; uc = top.uc; } i++; continue; }
    if (c === "\\") {
      const next = rtf[i + 1];
      if (next === "\\" || next === "{" || next === "}") { emit(next); i += 2; continue; }
      if (next === "'") { emit(String.fromCharCode(parseInt(rtf.slice(i + 2, i + 4), 16))); i += 4; continue; }
      if (next === "*") { skip = true; i += 2; continue; }
      if (next === "~") { emit("\u00a0"); i += 2; continue; }
      if (next === "-" || next === "_") { i += 2; continue; }
      if (next === "\n" || next === "\r") { emit("\n"); i += 2; continue; }
      const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i + 1, i + 40));
      if (!m) { i += 2; continue; }
      const [all, word, num] = m;
      i += 1 + all.length;
      if (RTF_SKIP.has(word)) skip = true;
      else if (word === "par" || word === "line" || word === "row" || word === "sect" || word === "page") emit("\n");
      else if (word === "tab" || word === "cell") emit("\t");
      else if (word === "uc") uc = Number(num ?? 1);
      else if (word === "u") { let n = Number(num ?? 0); if (n < 0) n += 65536; emit(String.fromCharCode(n)); pendingSkip = uc; }
      else if (word === "bin") { i += Math.max(0, Number(num ?? 0)); }
      continue;
    }
    if (c === "\n" || c === "\r") { i++; continue; }
    emit(c);
    i++;
  }
  return out;
}

/** @typedef {{ str: string; transform: number[]; width: number; height?: number; hasEOL: boolean }} PdfItem */

/**
 * One line whose letters are set apart ("W O R K  E X P E R I E N C E"), put back into words by the
 * width of the gaps between them, or null when the line is not set that way. pdf.js reports such gaps
 * as spaces, inside a run of text or as runs of their own.
 * @param {PdfItem[]} items
 * @returns {string | null}
 */
function unspacedLine(items) {
  const chars = items.map((i) => i.str).join("").trim().split(/\s+/);
  const single = chars.filter((c) => [...c].length === 1);
  if (single.filter((c) => /[\p{L}\p{N}]/u.test(c)).length < 4 || single.length < chars.length * 0.7) return null;
  const runs = items.filter((i) => i.str.trim());
  const gaps = runs.slice(1).map((r, n) => r.transform[4] - (runs[n].transform[4] + runs[n].width));
  const spacedInside = runs.some((r) => /\S\s\S/.test(r.str));
  // Runs that hold spaced letters are whole words; else every run is a letter, and a word starts at a wide gap.
  const usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  return runs.map((r, n) => {
    const wordGap = n > 0 && (spacedInside ? gaps[n - 1] > (r.height || 10) * 0.6 : gaps[n - 1] > usual * 1.6);
    return (wordGap ? "  " : "") + r.str.trim().split(/\s{2,}/).map((w) => w.replace(/\s/g, "")).join("  ");
  }).join("");
}

/**
 * Text of one PDF page, one line per text line (items are joined as unpdf joins them).
 *
 * Plain text printed to PDF (macOS cupsfilter, enscript, "print to PDF" of a .txt) uses a
 * fixed-width font and wraps at a fixed column, even inside a word: "engi" ends one line and
 * "neering," starts the next. On such a page, a line that fills the column to its last cell and
 * ends in a letter or digit, followed by a line that starts in the first cell with a lowercase
 * letter or digit, is one word cut by the wrap, so the two lines are joined with nothing between
 * them. A wrap that fell on a space leaves the next line one cell in (or the last cell empty), so
 * it stays a line break. Proportional-font PDFs (word processors) never cut words like this and
 * are left as they are.
 * @param {PdfItem[]} items
 * @param {number} pageWidth
 * @returns {string}
 */
export function pdfPageText(items, pageWidth) {
  /** @type {{ text: string; start: number; end: number }[]} */
  const lines = [];
  let cur = { text: "", start: NaN, end: NaN };
  /** @type {number[]} */
  const charWidths = [];
  /** @type {PdfItem[]} */
  let run = [];
  const end = () => {
    cur.text = unspacedLine(run) ?? cur.text;
    run = [];
  };
  for (const item of items) {
    cur.text += item.str;
    run.push(item);
    if (item.str.trim()) {
      const x = item.transform[4];
      if (Number.isNaN(cur.start)) cur.start = x;
      cur.end = x + item.width;
      charWidths.push(item.width / [...item.str].length);
    } else if (item.str) {
      cur.end = NaN; // the line ends in a space, not in a glyph
    }
    if (item.hasEOL) { end(); lines.push(cur); cur = { text: "", start: NaN, end: NaN }; }
  }
  if (cur.text) { end(); lines.push(cur); }

  const cell = fixedCellWidth(charWidths);
  if (cell) {
    const starts = lines.map((l) => l.start).filter((x) => !Number.isNaN(x));
    const ends = lines.map((l) => l.end).filter((x) => !Number.isNaN(x));
    const left = Math.min(...starts);
    const right = Math.max(...ends);
    // Only a column that runs across the page (right margin about the left one) is a wrap column.
    if (starts.length && right + left >= pageWidth - 4 * cell) {
      for (let i = 0; i < lines.length - 1; i++) {
        const a = lines[i];
        const b = lines[i + 1];
        const cut = a.end >= right - cell / 2 && b.start <= left + cell / 2
          && /[\p{L}\p{N}]$/u.test(a.text) && /^[\p{Ll}\p{N}]/u.test(b.text);
        if (!cut) continue;
        lines.splice(i, 2, { text: a.text + b.text, start: a.start, end: b.end });
        i--; // a long word may be cut more than once
      }
    }
  }
  return lines.map((l) => l.text).join("\n");
}

/**
 * The cell width when every glyph run on the page is the same width per character (a fixed-width
 * font at one size), else null. Needs enough text to tell.
 * @param {number[]} widths
 * @returns {number | null}
 */
function fixedCellWidth(widths) {
  if (widths.length < 20) return null;
  const sorted = [...widths].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (!(median > 0)) return null;
  return widths.every((w) => Math.abs(w - median) <= median * 0.03) ? median : null;
}

/**
 * Extract plain text. Never runs macros or embedded content. Scanned PDFs return no_text.
 * @param {Uint8Array} bytes
 * @param {CvExt} ext
 * @param {{ maxPdfPages: number; maxTextChars: number }} limits
 * @returns {Promise<ExtractResult>}
 */
export async function extractText(bytes, ext, limits) {
  try {
    let text = "";
    if (ext === "pdf") {
      const { getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      if (pdf.numPages > limits.maxPdfPages) return { status: "failed", text: "", reason: `More than ${limits.maxPdfPages} pages` };
      /** @type {string[]} */
      const pages = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        pages.push(pdfPageText(/** @type {PdfItem[]} */ (content.items.filter((i) => "str" in i)), page.view[2] - page.view[0]));
      }
      text = pages.join("\n");
    } else if (ext === "docx") {
      const mammoth = await import("mammoth");
      const out = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      text = out.value;
    } else if (ext === "doc") {
      const { default: WordExtractor } = await import("word-extractor");
      const doc = await new WordExtractor().extract(Buffer.from(bytes));
      text = doc.getBody();
    } else if (ext === "odt") {
      text = odtText(bytes);
    } else if (ext === "rtf") {
      text = rtfText(new TextDecoder("latin1").decode(bytes));
    } else if (ext === "txt") {
      text = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
    } else {
      return { status: "failed", text: "", reason: "Unsupported file type" };
    }
    // Word page and section breaks become line breaks; other control characters, such as its field marks, are dropped.
    text = text.replace(/\r\n?/g, "\n").replace(/[\v\f]/g, "\n").replace(/[\x00-\x08\x0E-\x1F\x7F]/g, "").slice(0, limits.maxTextChars);
    if (text.replace(/\s+/g, "").length < 40) return { status: "no_text", text: "" };
    return { status: "parsed", text };
  } catch (e) {
    return { status: "failed", text: "", reason: e instanceof Error ? e.message : "Could not read file" };
  }
}
