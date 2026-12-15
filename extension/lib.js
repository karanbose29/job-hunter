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
export function shareUrl(base, { url = "", title = "", text = "", company = "", place = "" }) {
  // Company and place only when the page's listing data named them; the app reads the tab title otherwise.
  const known = Object.fromEntries(Object.entries({ company: company.trim().slice(0, 200), place: place.trim().slice(0, 200) }).filter(([, v]) => v));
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
 * engines) or, failing that, from the description box of a known job board. Nothing else on
 * the page is read. Self-contained: Chrome copies this function into the page on its own.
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
  const BOXES = ["#job-details", ".jobs-description__content", ".show-more-less-html__markup", "[class*='dang-inner-html']", "[class*='job-desc']"];
  const fromBox = () => {
    for (const sel of BOXES) {
      const el = document.querySelector(sel);
      const text = el && (el.innerText ?? el.textContent ?? "").trim();
      if (text && text.length > 200) return text;
    }
    return "";
  };
  return { url: location.href, title: document.title, text: selected || fromData() || fromBox(), company, place };
}

/**
 * The tab's address, title and description (see readPage). Chrome allows this only for a tab on
 * which the candidate clicked the toolbar icon or our right-click item ("activeTab"); otherwise it throws.
 */
export async function captureTab(tab) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
  return result;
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
