/**
 * Whose CV this is. A line that only looks like a name ("Harbour Stone") is not enough: the name is
 * checked against what else says who this is, which does not depend on how the CV is laid out: the
 * email address in the CV, the name on the account, and the file's name.
 */

/** What is known about the person besides the CV's own lines. */
export type Who = { accountName?: string; fileName?: string };
export type NameResult = {
  name: string;
  /** The CV line it came from, or null when it came from the account or was not found. */
  line: string | null;
  /** Whether the email, account or file name bears it out. */
  sure: boolean;
};

const NAME = /^\p{L}[\p{L}.'’-]*(\s+\p{L}[\p{L}.'’-]*){1,3}$/u;
const ONE_WORD = /^\p{L}[\p{L}'’-]{2,29}$/u;
/** Words that make a line an employer, a school, a job or a heading rather than a person. */
const NOT_A_PERSON = /\b(limited|ltd|pvt|private|inc|llp|llc|corp|corporation|company|technologies|technology|solutions|services|systems|software|group|bank|consulting|consultants|industries|enterprises|university|college|institute|school|manager|management|engineer|engineering|analyst|lead|leader|director|officer|executive|consultant|developer|designer|specialist|associate|intern|coordinator|founder|president|resume|curriculum|vitae|cv|profile|summary|skills?|experience|education|contact|details)\b/i;
const FILE_WORDS = /^(cv|resume|curriculum|vitae|final|new|updated|latest|copy|version|draft|doc|docx|pdf|the|for|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/;

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string) => plain(s).split(/[^\p{L}]+/u).filter(Boolean);
const titled = (w: string) => w[0].toUpperCase() + w.slice(1);

/** How many of a line's words the evidence bears out. Words of 1 or 2 letters are initials and prove nothing. */
function borneOut(line: string, evidence: string[]): number {
  return words(line).filter((w) => w.length >= 3 && evidence.some((e) => e.includes(w))).length;
}

/** "ashaverma" as "Asha Verma", when known words spell all of it. */
function spelledOut(joined: string, known: string[]): string | null {
  const go = (rest: string, used: string[]): string[] | null => {
    if (!rest) return used;
    for (const k of known) {
      if (!rest.startsWith(k) || used.includes(k)) continue;
      const done = go(rest.slice(k.length), [...used, k]);
      if (done) return done;
    }
    return null;
  };
  const parts = go(plain(joined), []);
  return parts && parts.length > 1 ? parts.map(titled).join(" ") : null;
}

/**
 * The candidate's name. `header` is the lines above the first heading, `lines` the whole CV and
 * `dated` whether a line gives a date range. A name nothing bears out is used only from the very top
 * of the CV, and is reported as not sure.
 */
export function findName({ header, lines, email, who = {}, dated }: {
  header: string[]; lines: string[]; email: string; who?: Who; dated: (line: string) => boolean;
}): NameResult {
  const account = (who.accountName ?? "").replace(/\s+/g, " ").trim();
  const accountOk = NAME.test(account) || ONE_WORD.test(account);
  const known = [
    ...words(email.split("@")[0] ?? ""),
    ...(accountOk ? words(account) : []),
    ...words((who.fileName ?? "").replace(/\.[a-z]{2,4}$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2")).filter((w) => !FILE_WORDS.test(w)),
  ].filter((w) => w.length >= 2);
  const inHeader = new Set(header);

  // Named by the CV and borne out by something else: most words first, then nearest the top.
  let best: { line: string; name: string; score: number } | null = null;
  for (const line of lines) {
    if (line.length > 60 || NOT_A_PERSON.test(line)) continue;
    const top = inHeader.has(line);
    let name = line;
    let score = 0;
    if (NAME.test(line)) {
      score = borneOut(line, known);
      // Away from the top, a shared surname is not enough.
      if (!top && score < words(line).filter((w) => w.length >= 3).length) score = 0;
    } else if (top && ONE_WORD.test(line)) {
      const split = spelledOut(line, known);
      if (split) { name = split; score = 2; }
      else if (known.includes(plain(line))) score = 1;
    }
    if (score > (best?.score ?? 0)) best = { line, name, score };
  }
  if (best) return { name: best.name, line: best.line, sure: true };

  // Nothing bears it out: only a line at the very top, and never one with dates under it, which is a job.
  const at = header.findIndex((l) => NAME.test(l) && !NOT_A_PERSON.test(l));
  const line = at >= 0 && at < 3 ? header[at] : null;
  const i = line ? lines.indexOf(line) : -1;
  if (line && !lines.slice(i + 1, i + 3).some(dated)) return { name: line, line, sure: false };
  return { name: accountOk ? account : "", line: null, sure: false };
}
