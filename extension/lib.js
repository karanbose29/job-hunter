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
 * engines) or, failing that, from the description box of a known job board. The job's title and
 * employer come from the same listing data or, on LinkedIn, from the job's heading on screen.
 * Nothing else on the page is read. Self-contained: Chrome copies this function into the page on its own.
 */
export function readPage() {
  const selected = String(getSelection() ?? "").trim();
  const fromHtml = (html) => {
    const lined = String(html).replace(/<(br|\/p|\/li|\/div|\/h[1-6]|\/ul|\/ol)\b[^>]*>/gi, "\n").replace(/<li\b[^>]*>/gi, "\n• ");
    // An inert document: nothing in it loads or runs.
    const text = new DOMParser().parseFromString(lined, "text/html").body.textContent ?? "";
    return text.replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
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
  const fromData = () => (posting && posting.description ? fromHtml(posting.description) : "");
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
  const BOXES = ["#job-details", ".jobs-description__content", ".show-more-less-html__markup", ".description__text", "[class*='dang-inner-html']", "[class*='job-desc']"];
  const fromBox = () => {
    for (const sel of BOXES) {
      const el = document.querySelector(sel);
      const text = el && (el.innerText ?? el.textContent ?? "").trim();
      if (text && text.length > 200) return text;
    }
    return "";
  };
  // The job's title, when the page names it apart from the tab title: its listing data, or LinkedIn's heading.
  const role = str(posting && posting.title) || (linkedin ? linkedin.role : "");
  const employer = company || (linkedin ? linkedin.company : "");
  // With nothing else naming the job, LinkedIn's share title ("Acme hiring Analyst in Pune | LinkedIn") does.
  const title = !role && linkedin && linkedin.shareTitle ? linkedin.shareTitle : document.title;
  return { url: location.href, title, text: selected || fromData() || fromBox(), company: employer, place, role };
}

/**
 * The tab's address, title and description (see readPage). Chrome allows this only for a tab on
 * which the candidate clicked the toolbar icon or our right-click item ("activeTab"); otherwise it throws.
 */
export async function captureTab(tab) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
  return result;
}

/** What the fit preview is sent about a page readPage() read: its job title, employer, place and description, line breaks kept. */
export function previewRequest(page) {
  const s = (v, n) => String(v ?? "").trim().slice(0, n);
  return {
    title: s(page.role || page.title, 300), company: s(page.company, 300), location: s(page.place, 300), salaryText: "",
    descriptionText: String(page.text ?? "").replace(/\r\n?/g, "\n").slice(0, 30000), jobUrl: s(page.url, 2000),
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
