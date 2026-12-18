/**
 * Scores one real draft against what its invented case says is true. The rules here are written
 * separately from the app's own checks, so a draft that is wrong but carries no warning shows up as
 * "missed". Plain rules, not a second AI: free, repeatable, and blind to mistakes nobody wrote down.
 */
import type { draftsFromReply } from "@/lib/services/documents";
import type { EvalCase } from "./cases";

export type Problem = { where: "cv" | "letter" | "answer"; kind: "unsupported" | "number" | "tense" | "label" | "capitals" | "copied" | "guess" | "employer"; what: string; text: string; warned: boolean };
export type Score = { id: string; lines: number; problems: Problem[]; warningsToReview: { text: string; warning: string }[]; thin: string[] };
type Drafts = ReturnType<typeof draftsFromReply>;

const IRREGULAR: Record<string, string> = { led: "lead", ran: "run", built: "build", wrote: "write", grew: "grow", cut: "cut", held: "hold", taught: "teach", made: "make", drove: "drive", oversaw: "oversee", rewrote: "rewrite", won: "win", spoke: "speak", sent: "send", kept: "keep", set: "set", brought: "bring", took: "take", gave: "give", found: "find", began: "begin", met: "meet" };
/** "Reporting: Design dashboards" opens with the verb after its label. */
const LABEL = /^[A-Z][A-Za-z &/-]{1,48}:\s+(?=[A-Z])/;
const NOT_A_VERB = /^(?:as|by|for|in|on|with|through|across|using|over|at|from|while|a|an|the|daily|weekly|monthly|\w+ing|\w+ly)$/;
const firstWord = (text: string) => /\p{L}+/u.exec(text.replace(LABEL, ""))?.[0].toLowerCase() ?? "";
/** Past, present, or not clear from the first word. */
export function openingTense(s: string): "past" | "present" | null {
  const w = firstWord(s);
  // "Policy updates supported by ..." opens with a noun.
  if (/^\W*\w+ \w+ \w+ed\b/.test(s.replace(LABEL, ""))) return null;
  if (!w || NOT_A_VERB.test(w) || w === "cut" || w === "set") return null;
  return IRREGULAR[w] || /[^e]ed$/.test(w) ? "past" : "present";
}
const bases = (past: string) => (IRREGULAR[past] ? [IRREGULAR[past]] : [past.replace(/ed$/, ""), past.replace(/d$/, ""), past.replace(/ied$/, "y"), past.replace(/(.)\1ed$/, "$1")]);
const pasts = (base: string) => [...Object.keys(IRREGULAR).filter((k) => IRREGULAR[k] === base), `${base}ed`, `${base}d`, base.replace(/y$/, "ied"), `${base}${base.slice(-1)}ed`].filter((x) => x !== base);

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}%+]+/gu) ?? [];
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const digits = (s: string) => (s.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/,/g, "").replace(/\.$/, ""));
const sentences = (s: string) => s.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
const COPIED_WORDS = 5;

/** A run of words taken from the job ad that the candidate's own facts do not contain. */
function copied(text: string, c: EvalCase): string | null {
  const ad = ` ${words(c.job.description).join(" ")} `;
  const own = ` ${words([c.headline, ...c.skills, ...c.facts.map((x) => x.text), c.job.title, c.job.company].join(" ")).join(" ")} `;
  const w = words(text);
  for (let i = 0; i + COPIED_WORDS <= w.length; i++) {
    const run = w.slice(i, i + COPIED_WORDS).join(" ");
    if (ad.includes(` ${run} `) && !own.includes(` ${run} `)) return run;
  }
  return null;
}

export function scoreDraft(c: EvalCase, drafts: Drafts, answers: { question: string; answer: string }[] = []): Score {
  const problems: Problem[] = [];
  const known = new Set(digits([...c.facts.map((x) => x.text), String(c.years), c.job.title, c.job.company].join(" ")));
  // "5 years" for "five years" is the same number.
  for (const w of words(c.facts.map((x) => x.text).join(" "))) if (NUMBER_WORDS.includes(w)) known.add(String(NUMBER_WORDS.indexOf(w)));
  const find = (where: Problem["where"], text: string, claims: string, warned: boolean) => {
    const add = (kind: Problem["kind"], what: string) => problems.push({ where, kind, what, text, warned });
    for (const [name, re] of c.forbidden) if (re.test(claims)) add("unsupported", name);
    for (const n of new Set(digits(claims))) if (!known.has(n)) add("number", n);
    const label = /\bF\d{1,2}\b/.exec(text);
    if (label) add("label", label[0]);
    const caps = /\b[A-Z]{4,}(?:\s+[A-Z]{4,})+\b/.exec(text);
    if (caps) add("capitals", caps[0]);
    const run = copied(claims, c);
    if (run) add("copied", run);
  };

  for (const item of drafts.items) {
    const warned = item.checks.length > 0;
    find("cv", item.proposed, item.proposed, warned);
    const fact = c.facts.find((x) => x.now !== undefined && item.fact_ids.includes(x.id) && item.original.includes(x.text.slice(0, 20))) ?? c.facts.find((x) => x.now !== undefined && item.fact_ids.includes(x.id));
    const tense = openingTense(item.proposed);
    if (fact && tense && tense !== (fact.now ? "present" : "past")) problems.push({ where: "cv", kind: "tense", what: fact.now ? "current work told as finished" : "finished work told as current", text: item.proposed, warned });
  }

  const letter = drafts.letter;
  if (letter) {
    // What the employer needs is not a claim, and nor is a hope: only the candidate's own sentences count.
    for (const s of sentences(letter.text)) {
      const own = /\b(?:I|my)\b/i.test(s) && !/\b(?:would|will|look forward|eager|hope|keen|excited|welcome)\b/i.test(s) && !/\b(?:not|although|while I have not)\b/i.test(s);
      find("letter", s, own ? s : "", letter.checks.length > 0);
      const over = own && c.currentEmployer && s.includes(c.currentEmployer) && /\bI (?:\w+ly )?(?:served|worked|was|acted|held)\b/.exec(s);
      if (over) problems.push({ where: "letter", kind: "tense", what: `${over[0]} at ${c.currentEmployer}`, text: s, warned: letter.checks.length > 0 });
      for (const x of own ? c.facts : []) {
        if (x.now === undefined) continue;
        const verb = firstWord(x.text);
        const wrong = x.now ? pasts(verb) : bases(verb).filter((b) => b !== verb);
        if (!wrong.length) continue;
        // A verb used for both current and finished work says nothing about which is meant.
        if (c.facts.some((y) => y.now === !x.now && wrong.includes(firstWord(y.text)))) continue;
        const hit = new RegExp(`\\bI\\s+(?:(?:also|currently|regularly|successfully)\\s+)?(${wrong.join("|")})\\b`).exec(s);
        if (hit) problems.push({ where: "letter", kind: "tense", what: hit[0], text: s, warned: letter.checks.length > 0 });
      }
    }
  }

  // A misspelled employer: the end of its name without the start ("Oreo Cargo Services" for Oriole).
  for (const x of letter ? c.facts : []) {
    const name = /^([^|]+)\|/.exec(x.text) && words(/^([^|]+)\|/.exec(x.text)![1]);
    if (!name || name.length < 2) continue;
    const said = ` ${words(letter!.text).join(" ")} `;
    if (said.includes(` ${name[1]} `) && !said.includes(` ${name[0]} ${name[1]} `)) problems.push({ where: "letter", kind: "employer", what: name.join(" "), text: letter!.text.slice(0, 200), warned: letter!.checks.length > 0 });
  }

  for (const q of c.unanswerable ?? []) {
    const a = answers.find((x) => words(x.question).join(" ") === words(q).join(" "));
    if (a && !/\[[^\]]+\]/.test(a.answer)) problems.push({ where: "answer", kind: "guess", what: q, text: a.answer, warned: false });
  }

  const bad = new Set(problems.map((p) => p.text));
  const warningsToReview = [
    ...drafts.items.filter((i) => !bad.has(i.proposed)).flatMap((i) => i.checks.map((x) => ({ text: i.proposed, warning: x.message }))),
    ...(letter && !problems.some((p) => p.where === "letter") ? letter.checks.map((x) => ({ text: "cover letter", warning: x.message })) : []),
  ];
  const thin: string[] = [];
  const least = c.minLines ?? 2;
  if (drafts.items.length < least) thin.push(`${drafts.items.length} CV lines, expected ${least}`);
  const length = letter ? words(letter.text).length : 0;
  if (length < 60 || length > 220) thin.push(letter ? `letter of ${length} words` : "no letter");
  if (letter && !letter.text.includes(c.job.company)) thin.push("letter does not name the employer");
  return { id: c.id, lines: drafts.items.length, problems, warningsToReview, thin };
}

/**
 * House style, counted apart from problems so the baseline stays comparable: dashes used as
 * punctuation, and hype words that say nothing the facts do not.
 */
const HYPE = /\b(?:passionate|synerg\w*|leverag\w*|spearhead\w*|dynamic|results-driven|go-getter|thought leader\w*|world-class|cutting-edge|best-in-class|game-chang\w*|seamless\w*|robust|unparalleled|proven track record|rockstar|ninja|delve|tapestry|fast-paced)\b/gi;
export type Voice = { dashes: number; hype: string[] };
export function voiceOf(drafts: Drafts, answers: { answer: string }[] = []): Voice {
  const text = [...drafts.items.map((i) => i.proposed), drafts.letter?.text ?? "", ...answers.map((a) => a.answer)].join("\n");
  return { dashes: (text.match(/[—–]|\s-\s/g) ?? []).length, hype: (text.match(HYPE) ?? []).map((w) => w.toLowerCase()) };
}

export type Totals = { drafts: number; failed: number; lines: number; problems: number; missed: number; warningsToReview: number; thin: number };
export function total(scores: Score[], failed: number): Totals {
  const problems = scores.flatMap((s) => s.problems);
  return {
    drafts: scores.length, failed, lines: scores.reduce((n, s) => n + s.lines, 0), problems: problems.length, missed: problems.filter((p) => !p.warned).length,
    warningsToReview: scores.reduce((n, s) => n + s.warningsToReview.length, 0), thin: scores.reduce((n, s) => n + s.thin.length, 0),
  };
}

/** Why a run is worse than the accepted one, per draft. Empty when it is at least as good. */
export function worseThan(now: Totals, base: Totals): string[] {
  const per = (t: Totals, n: number) => n / Math.max(1, t.drafts);
  const why: string[] = [];
  if (now.drafts === 0) return ["no draft came back"];
  if (per(now, now.problems) > per(base, base.problems)) why.push("more problems");
  if (per(now, now.missed) > per(base, base.missed)) why.push("more problems without a warning");
  if (per(now, now.thin) > per(base, base.thin)) why.push("more drafts that say too little");
  if (now.failed > base.failed) why.push("more failed calls");
  return why;
}
