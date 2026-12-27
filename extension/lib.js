// Shared by the background worker and the side panel. No page is read here except by
// readPage(), which captureTab() runs only when the candidate clicks.

export const BASES = { production: "https://job-hunter.tech", local: "http://localhost:3000" };

/** Which Job Hunter to talk to: "production" unless the candidate chose local. */
export async function getSite() {
  const { site } = await chrome.storage.local.get("site");
  return site in BASES ? site : "production";
}
export const getBase = async () => BASES[await getSite()];

const URL_MAX = 5500; // The sign-in page carries a /share address of up to 6,000 characters.

/** Job Hunter's share page for a job: the candidate checks the details there and saves it. */
export function shareUrl(base, { url = "", title = "", text = "", company = "", place = "", role = "" }) {
  // Role (the job's title), company and place only when the page named them; the app reads the tab title otherwise.
  const known = Object.fromEntries(Object.entries({ role: role.trim().slice(0, 200), company: company.trim().slice(0, 200), place: place.trim().slice(0, 200) }).filter(([, v]) => v));
  const build = (t) => `${base}/share?${new URLSearchParams({ url: url.slice(0, 2000), title: title.slice(0, 300), ...known, text: t })}`;
  let t = text.trim().slice(0, 4000).toWellFormed();
  while (t && build(t).length > URL_MAX) t = t.slice(0, Math.floor(t.length * 0.9)).toWellFormed();
  return build(t);
}

export const isWebPage = (url) => /^https?:\/\//i.test(url ?? "");

const AI_SITES = ["chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com"];

/** Pages that are never read or sent, even on a click: AI chats, Job Hunter itself, and Chrome's own pages. */
export function offLimits(url) {
  const u = parse(url);
  return !u || !isWebPage(url) || Object.values(BASES).includes(u.origin) || AI_SITES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
}

/**
 * Runs inside the page, on the candidate's click only: the address, the title, and the selected
 * text or, with nothing selected, the job's description. The description comes from the
 * page's own job listing data (schema.org JobPosting, which most job boards publish for search
 * engines) or, failing that, from the description box of a known job board, or else from the part
 * of the page that is worded like a job posting. The job's title and employer come from the same
 * listing data or, on LinkedIn and Greenhouse, from the job's heading on screen.
 * `isJob` says whether the page looks like one job's posting: the panel sends nothing by itself
 * from any other page. Self-contained: Chrome copies this function into the page on its own.
 */
export function readPage() {
  const selected = String(getSelection() ?? "").trim();
  const fromHtml = (html) => {
    // An inert document: nothing in it loads or runs.
    const plain = (h) => new DOMParser().parseFromString(h, "text/html").body.textContent ?? "";
    let source = String(html);
    // Some sites publish the description with its tags escaped (&lt;p&gt;).
    if (!/<[a-z]/i.test(source) && /&lt;(p|br|li|ul|div|h[1-6])\b/i.test(source)) source = plain(source);
    // In HTML a line break in the source is only a space; in plain text it is a real one.
    if (/<(br|p|li|div|h[1-6])\b/i.test(source)) source = source.replace(/\s+/g, " ");
    const lined = source.replace(/<(br|\/p|\/li|\/div|\/h[1-6]|\/ul|\/ol|\/section|\/tr|\/dt|\/dd)\b[^>]*>/gi, "\n").replace(/<li\b[^>]*>/gi, "\n• ");
    return plain(lined).replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n+/g, "\n").replace(/•\s+/g, "• ").trim();
  };
  // An element's text as the candidate sees it, its list items marked "• " as fromHtml marks them:
  // the fit check reads requirements from those marks.
  const shown = (el) => {
    const lines = (e) => String(e.innerText ?? e.textContent ?? "").split("\n").map((l) => l.trim());
    const items = new Set([...(el.querySelectorAll ? el.querySelectorAll("li") : [])].map((li) => lines(li).find(Boolean)).filter(Boolean));
    return lines(el).map((l) => (items.has(l) && !/^[•●▪◦‣*·–-]/.test(l) ? `• ${l}` : l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  // The page's JobPosting listing data, if it publishes one.
  const posting = (() => {
    const isPosting = (t) => t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"));
    const find = (d) => {
      if (!d || typeof d !== "object") return null;
      if (Array.isArray(d)) { for (const x of d) { const f = find(x); if (f) return f; } return null; }
      if (isPosting(d["@type"])) return d;
      return find(d["@graph"]);
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { const p = find(JSON.parse(s.textContent ?? "")); if (p) return p; } catch { /* not valid JSON: skip it */ }
    }
    return null;
  })();
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  // The same listing data written as attributes in the page (microdata), as SmartRecruiters does.
  const marked = (() => {
    const root = document.querySelector("[itemtype*='schema.org/JobPosting']");
    if (!root) return null;
    const value = (sel) => { const e = root.querySelector(sel); return e ? str(e.getAttribute("content")) || shown(e) : ""; };
    return {
      role: value("[itemprop='title']"), company: value("[itemprop='hiringOrganization'] [itemprop='name']"), place: value("[itemprop='addressLocality']"),
      text: [...root.querySelectorAll("[itemprop='description'], [itemprop='responsibilities'], [itemprop='qualifications']")]
        .filter((e, _, all) => !all.some((o) => o !== e && o.contains(e))).map(shown).filter(Boolean).join("\n\n"),
    };
  })();
  const fromData = () => (posting && posting.description ? fromHtml(posting.description) : marked ? marked.text : "");
  // Greenhouse's own pages publish no listing data; their tab title names the job and the employer.
  const greenhouse = (() => {
    if (!/^https?:\/\/[^/]*\bgreenhouse\.io\//i.test(location.href)) return null;
    const m = document.title.match(/^Job Application for (.+) at (.+)$/);
    const where = document.querySelector(".job__location, .location");
    return { role: m ? m[1].trim() : "", company: m ? m[2].trim() : "", place: where ? shown(where).split("\n")[0] : "" };
  })();
  const org = posting && posting.hiringOrganization;
  // Recruiters and confidential postings often name no employer, or name the job board itself.
  const company = (() => { const n = str(typeof org === "string" ? org : org && org.name); return /^(?:confidential|naukri(?:\.com)?|linkedin)$/i.test(n) ? "" : n; })();
  const place = (() => {
    const list = posting ? [posting.jobLocation].flat().filter(Boolean) : [];
    const towns = list.map((l) => str(l.address && (typeof l.address === "string" ? l.address : l.address.addressLocality))).filter(Boolean);
    const remote = posting && /TELECOMMUTE/i.test(str(posting.jobLocationType));
    return [...new Set([...towns, ...(remote ? ["Remote"] : [])])].join(", ");
  })();
  // On LinkedIn, the job in view as the candidate sees it: its heading and employer. LinkedIn's tab
  // title names the job only on some layouts (not beside a search list, /jobs/search or
  // /jobs/collections with currentJobId), and its layouts differ by window width and by whether the
  // candidate is signed in. So: known names first, then the job's own card in the list (found by the
  // job's number in the address), then the page's heading and the company link beside it.
  const linkedin = (() => {
    let u;
    try { u = new URL(location.href); } catch { return null; }
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
    const id = (u.searchParams.get("currentJobId") ?? u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})/)?.[1] ?? "").replace(/\D/g, "");
    const words = (el) => (el ? String(el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "");
    const fits = (s) => (s.length > 1 && s.length <= 200 ? s : "");
    const pick = (root, sels) => {
      for (const sel of sels) { const t = fits(words(root && root.querySelector(sel))); if (t) return t; }
      return "";
    };
    const top = {
      role: pick(document, [".job-details-jobs-unified-top-card__job-title", ".jobs-unified-top-card__job-title", ".top-card-layout__title", ".topcard__title", "[class*='top-card'] h1", "[class*='top-card'] h2"]),
      company: pick(document, [".job-details-jobs-unified-top-card__company-name", ".jobs-unified-top-card__company-name", ".topcard__org-name-link", "[class*='top-card'] [class*='company-name']", "[class*='top-card'] a[href*='/company/']"]),
    };
    const card = id ? document.querySelector(`[data-job-id="${id}"], [data-occludable-job-id="${id}"]`) : null;
    const listed = {
      // A card's title link repeats the title for screen readers; the shown part is in <strong> or aria-hidden.
      role: pick(card, [".job-card-list__title--link strong", ".job-card-list__title--link [aria-hidden='true']", ".artdeco-entity-lockup__title strong", ".artdeco-entity-lockup__title [aria-hidden='true']", ".job-card-list__title", ".artdeco-entity-lockup__title"]),
      company: pick(card, [".artdeco-entity-lockup__subtitle", ".job-card-container__primary-description", ".job-card-container__company-name", "a[href*='/company/']"]),
    };
    const heading = (() => {
      const h = document.querySelector("main h1") ?? document.querySelector("h1");
      let near = h, company = "";
      for (let i = 0; near && i < 6 && !company; i++, near = near.parentElement) company = fits(words(near.querySelector("a[href*='/company/']")));
      return { role: fits(words(h)), company };
    })();
    const og = document.querySelector("meta[property='og:title']");
    const shareTitle = og ? str(og.getAttribute("content")) : "";
    // Title and company come from the same place when they can, so one job's title never meets another's employer.
    const both = [top, listed, heading].find((x) => x.role && x.company);
    const role = both ? both.role : top.role || listed.role || heading.role;
    return { role, company: both ? both.company : top.company || listed.company, shareTitle };
  })();
  const BOXES = [
    "#job-details", ".jobs-description__content", ".show-more-less-html__markup", ".description__text", // LinkedIn
    "[class*='dang-inner-html']", "[class*='job-desc']", // Naukri, and others that name it so
    "#jobDescriptionText", // Indeed
    ".job__description", // Greenhouse
    "[data-automation-id='jobPostingDescription']", // Workday
    ".ashby-job-posting-description", // Ashby
  ];
  const fromBox = () => {
    for (const sel of BOXES) {
      const el = document.querySelector(sel);
      const text = el ? shown(el) : "";
      if (text.length > 200) return text;
    }
    return "";
  };
  // Any other careers page: the smallest part of it that holds the wording of a job posting. Not on
  // LinkedIn, where a page holds many jobs and people's posts.
  const fromWording = () => {
    if (linkedin) return "";
    const WORDS = [/\bresponsibilities\b/i, /\brequirements\b/i, /\bqualifications?\b/i, /\bwhat you(?:['’]ll| will)\b/i, /\babout the (?:role|job)\b/i, /\bjob description\b/i, /\b(?:key|required) skills\b/i, /\byears(?: of|['’])? (?:[\w-]+ )?experience\b/i];
    const raw = (el) => String(el.innerText ?? "");
    const count = (el) => { const t = raw(el); return t.length > 200 ? WORDS.filter((w) => w.test(t)).length : 0; };
    let el = document.querySelector("main, [role='main']") ?? document.body;
    if (el && count(el) < 2) el = document.body;
    const all = el ? count(el) : 0;
    if (all < 2) return "";
    for (let next = el; next;) { el = next; next = [...el.children].find((c) => count(c) === all); }
    return shown(el);
  };
  // Workday's listing data runs the whole description into one line; the box on screen keeps its bullets.
  const data = fromData();
  const known = data.includes("\n") ? data : fromBox() || data;
  const description = known || fromWording();
  const jobAddress = /job|career|vacanc|position|opening|requisition|hiring/i.test(location.href.split(/[?#]/)[0]);
  const isJob = Boolean(posting || marked || known || (description && jobAddress));
  // The job's title, when the page names it apart from the tab title: its listing data, or LinkedIn's heading.
  const role = str(posting && posting.title) || (marked ? marked.role : "") || (linkedin ? linkedin.role : "") || (greenhouse ? greenhouse.role : "");
  const employer = company || (marked ? marked.company : "") || (linkedin ? linkedin.company : "") || (greenhouse ? greenhouse.company : "");
  // With nothing else naming the job, LinkedIn's share title ("Acme hiring Analyst in Pune | LinkedIn") does.
  const title = !role && linkedin && linkedin.shareTitle ? linkedin.shareTitle : document.title;
  return { url: location.href, title, text: selected || description, description, company: employer, place: place || (marked ? marked.place : "") || (greenhouse ? greenhouse.place : ""), role, isJob };
}

/**
 * The tab's address, title and description (see readPage). Chrome allows this only for a tab on
 * which the candidate clicked the toolbar icon or our right-click item ("activeTab"); otherwise it throws.
 */
export async function captureTab(tab) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
  return result;
}

/**
 * What the fit preview is sent about a page readPage() read: its job title, employer, place and
 * description, line breaks kept. A few selected words are not a posting: the description is used then.
 */
export function previewRequest(page) {
  const s = (v, n) => String(v ?? "").trim().slice(0, n);
  const text = String(page.text ?? "");
  return {
    title: s(page.role || page.title, 300), company: s(page.company, 300), location: s(page.place, 300), salaryText: "",
    descriptionText: (text.trim().length < 200 && page.description ? page.description : text).replace(/\r\n?/g, "\n").slice(0, 30000), jobUrl: s(page.url, 2000),
  };
}

export async function openShare(tab, page) {
  await chrome.tabs.create({ url: shareUrl(await getBase(), page), index: tab.index + 1, windowId: tab.windowId });
}

const parse = (u) => { try { return new URL(u); } catch { return null; } };
const host = (u) => u.hostname.replace(/^www\./, "");
/** Long numbers and UUIDs in an address: the job's own id on most boards. */
const jobIds = (u) => (u.pathname + u.search).match(/[0-9a-f]{8}-[0-9a-f-]{27}|\d{6,}/gi) ?? [];

/**
 * The package for the page being viewed: "page" when the address is that job's, "site" when only
 * the site is the same (it may be another job there), or null.
 */
export function matchPackage(packages, tabUrl) {
  const tab = parse(tabUrl);
  if (!tab || !isWebPage(tabUrl)) return null;
  let site = null;
  for (const p of packages) {
    const job = parse(p.external_url);
    if (!job || host(job) !== host(tab)) continue;
    const ids = jobIds(job);
    const path = job.pathname.replace(/\/$/, "");
    const samePath = path !== "" && `${tab.pathname}/`.startsWith(`${path}/`);
    if (ids.length ? jobIds(tab).some((id) => ids.includes(id)) : samePath) return { id: p.id, how: "page" };
    site ??= { id: p.id, how: "site" };
  }
  return site;
}
