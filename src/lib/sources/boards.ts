/**
 * Readers for employers' public job boards. Each provider publishes its open postings as JSON
 * with no key: Greenhouse (Job Board API), Lever (Postings API), Ashby (Job Posting API) and
 * SmartRecruiters (Posting API; used only for Job Hunter's own company list, not for boards a
 * candidate follows).
 * Only those fixed hosts are ever requested, the board name is checked first, and responses are
 * size- and time-limited. Candidates apply on the employer's own page; we keep a link to it.
 */
import { htmlToText } from "./html";

export const PROVIDERS = ["greenhouse", "lever", "ashby"] as const;
export type Provider = (typeof PROVIDERS)[number];
/** Every provider Job Hunter can read; candidates follow boards on PROVIDERS only. */
export type FeedProvider = Provider | "smartrecruiters";
export const PROVIDER_LABEL: Record<FeedProvider, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", smartrecruiters: "SmartRecruiters" };
/** SmartRecruiters lists 100 postings a page. */
const SR_PAGE = 100;

export const BOARD_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const MAX_POSTINGS = 500;
export const SUMMARY_CHARS = 600;
const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const USER_AGENT = "JobHunter/1.0 (+https://job-hunter.tech)";

/** One posting, in the shape the database stores. */
export type Posting = {
  external_id: string;
  title: string;
  company: string;
  location: string;
  workplace: "remote" | "hybrid" | "onsite" | "";
  employment_type: string;
  department: string;
  compensation: string;
  url: string;
  description: string;
  published_at: string | null;
};

/** `light` leaves out Greenhouse descriptions (much smaller; enough for listing and matching). */
export function boardUrl(provider: FeedProvider, board: string, o: { light?: boolean; offset?: number } = {}): string {
  if (!BOARD_RE.test(board)) throw new Error("bad board name");
  const b = encodeURIComponent(board);
  switch (provider) {
    case "greenhouse": return `https://boards-api.greenhouse.io/v1/boards/${b}/jobs${o.light ? "" : "?content=true"}`;
    case "smartrecruiters": return `https://api.smartrecruiters.com/v1/companies/${b}/postings?limit=${SR_PAGE}&offset=${o.offset ?? 0}`;
    case "lever": return `https://api.lever.co/v0/postings/${b}?mode=json`;
    case "ashby": return `https://api.ashbyhq.com/posting-api/job-board/${b}?includeCompensation=true`;
  }
}
const API_HOSTS = new Set(["boards-api.greenhouse.io", "api.lever.co", "api.ashbyhq.com", "api.smartrecruiters.com"]);

/**
 * Work out the provider and board from what a candidate pastes: a careers-page link on one of the
 * three providers' hosted boards, or "provider:board". Returns null when it is not one of those.
 */
export function parseBoardInput(raw: string): { provider: Provider; board: string } | null {
  const value = raw.trim();
  const short = value.match(/^(greenhouse|lever|ashby):\s*([A-Za-z0-9._-]+)$/i);
  if (short) return BOARD_RE.test(short[2]) ? { provider: short[1].toLowerCase() as Provider, board: short[2] } : null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  let provider: Provider | null = null;
  let board: string | undefined;
  if (["boards.greenhouse.io", "job-boards.greenhouse.io", "job-boards.eu.greenhouse.io", "boards.eu.greenhouse.io"].includes(host)) {
    provider = "greenhouse";
    board = parts[0] === "embed" ? u.searchParams.get("for") ?? undefined : parts[0];
  } else if (host === "boards-api.greenhouse.io") {
    provider = "greenhouse";
    board = parts[0] === "v1" && parts[1] === "boards" ? parts[2] : undefined;
  } else if (host === "jobs.lever.co" || host === "api.lever.co") {
    provider = "lever";
    board = host === "api.lever.co" ? (parts[0] === "v0" && parts[1] === "postings" ? parts[2] : undefined) : parts[0];
  } else if (host === "jobs.ashbyhq.com") {
    provider = "ashby";
    board = parts[0];
  } else if (host === "api.ashbyhq.com") {
    provider = "ashby";
    board = parts[0] === "posting-api" && parts[1] === "job-board" ? parts[2] : undefined;
  }
  if (!provider || !board) return null;
  board = decodeURIComponent(board);
  return BOARD_RE.test(board) ? { provider, board } : null;
}

/** "acme-labs" → "Acme Labs": a starting company name the candidate can change. */
export function companyFromBoard(board: string): string {
  return board.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim().slice(0, 200);
}

export class BoardError extends Error {
  constructor(public status: "not_found" | "failed", message: string) {
    super(message);
  }
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** Read a board and return its listed postings (at most 500, newest first where dates exist). */
export async function fetchBoard(provider: FeedProvider, board: string, company: string, fetcher: Fetcher = fetch, o: { light?: boolean } = {}): Promise<Posting[]> {
  if (provider === "smartrecruiters") {
    const all: Posting[] = [];
    for (let offset = 0; offset < MAX_POSTINGS; offset += SR_PAGE) {
      const json = await getJson(boardUrl(provider, board, { offset }), fetcher);
      const page = parseSmartRecruiters(json, board, company);
      all.push(...page);
      const total = isObj(json) && typeof json.totalFound === "number" ? json.totalFound : 0;
      if (page.length === 0 || offset + SR_PAGE >= total) break;
    }
    return newestFirst(all).slice(0, MAX_POSTINGS);
  }
  const json = await getJson(boardUrl(provider, board, o), fetcher);
  const parsed = provider === "greenhouse" ? parseGreenhouse(json, company) : provider === "lever" ? parseLever(json, company) : parseAshby(json, company);
  return newestFirst(parsed).slice(0, MAX_POSTINGS);
}

/**
 * The full description of one posting, for saving it to the tracker. SmartRecruiters lists
 * postings without descriptions, so that one is read from the posting itself; the others re-read
 * the board. Null if the posting is no longer listed.
 */
export async function fetchDescription(provider: FeedProvider, board: string, company: string, externalId: string, fetcher: Fetcher = fetch): Promise<string | null> {
  if (provider === "smartrecruiters") {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(externalId) || !BOARD_RE.test(board)) return null;
    const json = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings/${externalId}`, fetcher);
    const sections = isObj(json) && isObj(json.jobAd) && isObj(json.jobAd.sections) ? json.jobAd.sections : null;
    if (!sections) return null;
    const text = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"]
      .map((k) => (isObj(sections[k]) ? sections[k] as Obj : null))
      .filter((x): x is Obj => !!x)
      .map((x) => `${str(x.title)}\n${htmlToText(typeof x.text === "string" ? x.text : "")}`.trim())
      .filter(Boolean).join("\n\n");
    return text || null;
  }
  const all = await fetchBoard(provider, board, company, fetcher);
  return all.find((p) => p.external_id === externalId)?.description ?? null;
}

async function getJson(url: string, fetcher: Fetcher): Promise<unknown> {
  let res: Response;
  try {
    res = await fetcher(url, {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    throw new BoardError("failed", (e as Error).name === "TimeoutError" ? "The board took too long to answer." : "Could not reach the board.");
  }
  if (res.url && !API_HOSTS.has(new URL(res.url).hostname)) throw new BoardError("failed", "The board redirected somewhere unexpected.");
  if (res.status === 404) throw new BoardError("not_found", "No public board with that name.");
  if (!res.ok) throw new BoardError("failed", `The board answered with an error (${res.status}).`);
  const text = await readLimited(res);
  try {
    return JSON.parse(text);
  } catch {
    throw new BoardError("failed", "The board did not return job data.");
  }
}

async function readLimited(res: Response): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > MAX_BYTES) throw new BoardError("failed", "The board is too large to read.");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new BoardError("failed", "The board is too large to read.");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function newestFirst(list: Posting[]): Posting[] {
  return [...list].sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""));
}

// ---------- parsers (exported for tests) ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const iso = (v: unknown): string | null => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
function httpsUrl(v: unknown): string {
  if (typeof v !== "string" || v.length > 2000) return "";
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : "";
  } catch {
    return "";
  }
}
function workplaceOf(v: unknown): Posting["workplace"] {
  const s = typeof v === "string" ? v.toLowerCase().replace(/[^a-z]/g, "") : "";
  if (s === "remote") return "remote";
  if (s === "hybrid") return "hybrid";
  if (s === "onsite") return "onsite";
  return "";
}
function money(min: unknown, max: unknown, currency: unknown, interval: unknown): string {
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x.toLocaleString("en-US") : "");
  const lo = n(min);
  const hi = n(max);
  if (!lo && !hi) return "";
  const range = lo && hi && lo !== hi ? `${lo} to ${hi}` : lo || hi;
  return [str(currency, 10), range, str(interval, 30)].filter(Boolean).join(" ").slice(0, 200);
}
/** Keep only well-formed postings with an id, a title and an https link. */
function keep(p: Posting): boolean {
  return Boolean(p.external_id && p.title && p.url && p.company);
}

export function parseGreenhouse(json: unknown, company: string): Posting[] {
  const jobs = isObj(json) && Array.isArray(json.jobs) ? json.jobs : null;
  if (!jobs) throw new BoardError("failed", "The board did not return job data.");
  return jobs.filter(isObj).map((j): Posting => {
    const meta = Array.isArray(j.metadata) ? j.metadata.filter(isObj) : [];
    const wp = meta.find((m) => /workplace|remote/i.test(str(m.name)));
    const depts = Array.isArray(j.departments) ? j.departments.filter(isObj).map((d) => str(d.name)).filter(Boolean) : [];
    return {
      external_id: String(j.id ?? "").slice(0, 200),
      title: str(j.title),
      company: str(j.company_name, 300) || company,
      location: isObj(j.location) ? str(j.location.name) : "",
      workplace: workplaceOf(wp?.value),
      employment_type: "",
      department: depts.join(", ").slice(0, 200),
      compensation: "",
      url: httpsUrl(j.absolute_url),
      // Greenhouse sends the description as entity-encoded HTML.
      description: htmlToText(htmlToText(typeof j.content === "string" ? j.content : "", { keepTags: true })),
      published_at: iso(j.first_published) ?? iso(j.updated_at),
    };
  }).filter(keep);
}

export function parseLever(json: unknown, company: string): Posting[] {
  if (!Array.isArray(json)) throw new BoardError("failed", "The board did not return job data.");
  return json.filter(isObj).map((j): Posting => {
    const c = isObj(j.categories) ? j.categories : {};
    const s = isObj(j.salaryRange) ? j.salaryRange : null;
    const lists = Array.isArray(j.lists) ? j.lists.filter(isObj) : [];
    const listText = lists.map((l) => `${str(l.text)}\n${htmlToText(typeof l.content === "string" ? l.content : "")}`).join("\n\n");
    const body = typeof j.descriptionPlain === "string" ? j.descriptionPlain : htmlToText(typeof j.description === "string" ? j.description : "");
    const extra = typeof j.additionalPlain === "string" ? j.additionalPlain : "";
    return {
      external_id: str(j.id, 200),
      title: str(j.text),
      company,
      location: str(c.location),
      workplace: workplaceOf(j.workplaceType),
      employment_type: str(c.commitment, 60),
      department: [...new Set([str(c.department), str(c.team)].filter(Boolean))].join(", ").slice(0, 200),
      compensation: s ? money(s.min, s.max, s.currency, s.interval) : str(j.salaryDescriptionPlain, 200),
      url: httpsUrl(j.hostedUrl) || httpsUrl(j.applyUrl),
      description: [body, listText, extra].map((x) => x.trim()).filter(Boolean).join("\n\n"),
      published_at: iso(j.createdAt),
    };
  }).filter(keep);
}

export function parseAshby(json: unknown, company: string): Posting[] {
  const jobs = isObj(json) && Array.isArray(json.jobs) ? json.jobs : null;
  if (!jobs) throw new BoardError("failed", "The board did not return job data.");
  return jobs.filter(isObj).filter((j) => j.isListed !== false).map((j): Posting => {
    const comp = isObj(j.compensation) ? j.compensation : null;
    const type = str(j.employmentType, 60).replace(/([a-z])([A-Z])/g, "$1 $2");
    const url = httpsUrl(j.jobUrl) || httpsUrl(j.applyUrl);
    return {
      external_id: (str(j.id, 200) || url).slice(0, 200),
      title: str(j.title),
      company,
      location: str(j.location),
      workplace: workplaceOf(j.workplaceType) || (j.isRemote === true ? "remote" : ""),
      employment_type: type,
      department: [...new Set([str(j.department), str(j.team)].filter(Boolean))].join(", ").slice(0, 200),
      compensation: comp ? str(comp.scrapeableCompensationSalarySummary ?? comp.compensationTierSummary, 200) : "",
      url,
      description: typeof j.descriptionPlain === "string" ? j.descriptionPlain.trim() : htmlToText(typeof j.descriptionHtml === "string" ? j.descriptionHtml : ""),
      published_at: iso(j.publishedAt),
    };
  }).filter(keep);
}

export function parseSmartRecruiters(json: unknown, board: string, company: string): Posting[] {
  const jobs = isObj(json) && Array.isArray(json.content) ? json.content : null;
  if (!jobs) throw new BoardError("failed", "The board did not return job data.");
  return jobs.filter(isObj).map((j): Posting => {
    const loc = isObj(j.location) ? j.location : {};
    const id = str(j.id, 100);
    const label = (v: unknown) => (isObj(v) ? str(v.label, 200) : "");
    return {
      external_id: id,
      title: str(j.name),
      company: (isObj(j.company) ? str(j.company.name, 300) : "") || company,
      location: str(loc.fullLocation) || [str(loc.city), str(loc.country).toUpperCase()].filter(Boolean).join(", "),
      workplace: loc.remote === true ? "remote" : loc.hybrid === true ? "hybrid" : "",
      employment_type: label(j.typeOfEmployment).slice(0, 60),
      department: label(j.department) || label(j.function),
      compensation: "",
      // The public posting page; the id alone is enough.
      url: /^[A-Za-z0-9-]+$/.test(id) ? `https://jobs.smartrecruiters.com/${encodeURIComponent(board)}/${id}` : "",
      description: "",
      published_at: iso(j.releasedDate),
    };
  }).filter(keep);
}

/** First part of the description, cut at a word, for the list. */
export function summaryOf(description: string): string {
  const flat = description.replace(/\s+/g, " ").trim();
  if (flat.length <= SUMMARY_CHARS) return flat;
  const cut = flat.slice(0, SUMMARY_CHARS - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), SUMMARY_CHARS - 60))}…`;
}
