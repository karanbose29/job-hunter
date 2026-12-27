import { BASES, captureTab, getSite, isWebPage, matchPackage, offLimits, openShare, previewRequest } from "./lib.js";

const $ = (id) => document.getElementById(id);
let site = "production";
let data = null;
let chosen = null;
let matched = null; // { id, how } for the page in front, or null
let request = 0;
const base = () => BASES[site];

/** An element with text set as text, never as HTML: titles and answers may contain anything. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function copyButton(text, what) {
  const button = el("button", { type: "button", className: "small", textContent: "Copy" });
  button.setAttribute("aria-label", `Copy ${what}`);
  let timer;
  button.addEventListener("click", async () => {
    const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
    button.textContent = ok ? "Copied!" : "Try again";
    button.setAttribute("aria-label", ok ? `Copied ${what}` : `Copy ${what} again`);
    button.classList.toggle("copied", ok);
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = "Copy";
      button.setAttribute("aria-label", `Copy ${what}`);
      button.classList.remove("copied");
    }, 2000);
  });
  return button;
}
/** One copyable line: its heading, the first lines of its text (all of it on request), and Copy. */
function copyItem(tag, heading, text) {
  const body = el("p", { className: "text", textContent: text });
  const parts = [el("h3", { textContent: heading }), body];
  if (text.length > 90 || text.includes("\n")) {
    const more = el("button", { type: "button", className: "more", textContent: "Show all" });
    more.setAttribute("aria-label", `Show all of ${heading}`);
    more.addEventListener("click", () => {
      const full = body.classList.toggle("full");
      more.textContent = full ? "Show less" : "Show all";
      more.setAttribute("aria-label", `${full ? "Show less" : "Show all"} of ${heading}`);
    });
    parts.push(more);
  }
  return el(tag, { className: "item" }, el("div", { className: "item-text" }, ...parts), copyButton(text, heading));
}
const link = (text, path) => el("a", { textContent: text, href: base() + path, target: "_blank", rel: "noopener" });

// ---------- save the current page ----------

const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

function clipNote(text) {
  $("clip-note").textContent = text;
  $("clip-note").hidden = !text;
}

/** The card at the top: the page in front, as far as Chrome lets the panel see it. Its title and address only. */
async function showPage() {
  const tab = await activeTab();
  let title = "Open a job's page", site = "Then click the Job Hunter icon in the toolbar.", letter = "?";
  if (tab?.url && isWebPage(tab.url)) {
    const host = new URL(tab.url).hostname.replace(/^www\./, "");
    if (offLimits(tab.url)) site = "This page is never read. Open a job's page instead.";
    else { title = tab.title || host; site = host; letter = host[0]; }
  }
  $("page-title").textContent = title;
  $("page-site").textContent = site;
  $("page-letter").textContent = letter;
}

async function clip() {
  clipNote("");
  const tab = await activeTab();
  if (!tab) return;
  // Known only where the candidate has clicked; a page Chrome still hides from us fails below.
  if (tab.url && offLimits(tab.url)) {
    clipNote("Open a job's page in this tab first. AI chats and Job Hunter's own pages are never read.");
    return;
  }
  let page;
  try {
    page = await captureTab(tab);
  } catch {
    // Chrome shows an extension nothing of a page until it is clicked on that page.
    clipNote("Chrome needs your OK for this page first: click the Job Hunter icon in the toolbar, then press this again. Or right-click the page and choose “Send job to Job Hunter”.");
    return;
  }
  await openShare(tab, page);
}

// ---------- fit preview ----------

let check = 0; // The newest fit check; an answer to an older one is for another page and is dropped.

function hideFit() {
  check++;
  $("fit").hidden = true;
  $("fit").replaceChildren();
}

/** The preview card: the same plain-rules score as Jobs and Hunt, with the skills behind it. */
function renderFit(f) {
  const kind = { "Strong match": "strong", "Partial match": "partial", "Low match": "low" }[f.bucket] ?? "";
  const parts = [el("p", { className: "fit-head" },
    el("strong", { textContent: f.percentage === null ? "Fit: open to check" : `Fit: ${f.percentage}%` }),
    ...(f.bucket ? [el("span", { className: `badge ${kind}`, textContent: f.bucket })] : []))];
  if (f.fitStatus === "insufficient_text") parts.push(el("p", { className: "hint", textContent: "Too little of the job description is on this page to score it. Open the full description, or select it, and check again." }));
  if (f.matchedSkills.length) parts.push(el("p", { textContent: "Your skills it asks for:" }), el("div", { className: "fit-skills" }, ...f.matchedSkills.map((s) => el("span", { textContent: s }))));
  if (f.missingSkills.length) parts.push(el("p", { textContent: "Skills it names that your profile does not list:" }), el("div", { className: "fit-skills missing" }, ...f.missingSkills.map((s) => el("span", { textContent: s }))));
  if (f.percentage !== null && f.gapNotes.length) parts.push(el("p", { textContent: "Not shown in your profile yet:" }), el("ul", {}, ...f.gapNotes.slice(0, 3).map((g) => el("li", { textContent: g }))));
  if (f.alreadySaved) parts.push(el("p", { className: "note", textContent: "This job is already on your board." }));
  $("fit").replaceChildren(...parts);
  $("fit").hidden = false;
}

/**
 * Check the page in front. By itself (auto) when the candidate opens the panel, clicks the toolbar
 * icon or presses Refresh: then only a page that looks like one job's posting is sent, and a page
 * that cannot be read is left alone without a message.
 */
async function checkFit({ auto = false } = {}) {
  clipNote("");
  hideFit();
  const mine = check;
  const tab = await activeTab();
  if (!tab || mine !== check) return;
  if (auto && (!tab.url || offLimits(tab.url))) return;
  if (tab.url && offLimits(tab.url)) {
    clipNote("Open a job's page in this tab first. AI chats and Job Hunter's own pages are never read.");
    return;
  }
  let page;
  try {
    page = await captureTab(tab);
  } catch {
    if (!auto && mine === check) clipNote("Chrome needs your OK for this page first: click the Job Hunter icon in the toolbar, then press this again.");
    return;
  }
  if (mine !== check || (auto && !page.isJob)) return;
  $("fit").replaceChildren(el("p", { className: "hint", textContent: "Checking your fit…" }));
  $("fit").hidden = false;
  try {
    const res = await api("/api/extension/preview-fit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(previewRequest(page)) });
    if (mine !== check) return;
    if (res.ok) return renderFit(res.body);
    hideFit();
    clipNote(res.status === 401 ? "Sign in to Job Hunter to check your fit." : res.body?.error ?? "Could not check your fit. Please try again.");
  } catch {
    if (mine !== check) return;
    hideFit();
    clipNote(`Could not reach ${new URL(base()).host}. Check your connection and try again.`);
  }
}

// ---------- ready packages ----------

function show(state, message = "") {
  $("status").textContent = message;
  $("status").hidden = !message;
  for (const id of ["signed-out", "empty", "ready"]) $(id).hidden = id !== state;
  if (state !== "ready") $("ready-count").textContent = "";
  if (state !== "ready" && state !== "empty") $("answers").hidden = true;
}

async function api(path, init = {}) {
  const res = await fetch(base() + path, { credentials: "include", cache: "no-store", ...init });
  const body = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && body !== null, body };
}

/** Read the packages again. The message, if any, stays above the list. */
async function load(message = "") {
  const mine = ++request;
  if (!data) show(null, "Loading…");
  let res;
  try {
    res = await api("/api/extension/ready-packages");
  } catch {
    res = { status: 0, ok: false };
  }
  if (mine !== request) return; // A newer request (or another site) has taken over.
  if (!res.ok) {
    data = null;
    if (res.status === 401) show("signed-out", "Sign in to copy your approved applications here.");
    else show(null, `Could not reach ${new URL(base()).host}. Check your connection, then press Refresh.`);
    return;
  }
  data = res.body;
  renderAnswers();
  if (data.packages.length === 0) {
    show("empty", [message, "Nothing is ready yet. Here is how a job gets here:"].filter(Boolean).join(" "));
    return;
  }
  if (!data.packages.some((p) => p.id === chosen)) chosen = data.packages[0].id;
  $("ready-count").textContent = String(data.packages.length);
  show("ready", message);
  matched = null;
  renderApps();
  await followTab();
}

const chevron = () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("chevron");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m6 9 6 6 6-6");
  svg.append(path);
  return svg;
};

/** Every ready application as a card. The chosen one is open, with what can be copied from it. */
function renderApps(focus = false) {
  $("ready").replaceChildren(...data.packages.map((p) => {
    const open = p.id === chosen;
    const head = el("button", { type: "button", className: "app-head" },
      el("span", { className: "app-name" }, el("strong", { textContent: p.title }), el("span", { textContent: p.company })));
    head.setAttribute("aria-expanded", String(open));
    if (matched?.id === p.id) head.append(el("span", { className: matched.how === "page" ? "chip" : "chip site", textContent: matched.how === "page" ? "This page" : "This site" }));
    head.append(chevron());
    head.addEventListener("click", () => { if (!open) { chosen = p.id; renderApps(true); } });
    const card = el("li", { className: open ? "app open" : "app" }, head);
    if (open) card.append(appBody(p));
    return card;
  }));
  if (focus) $("ready").querySelector(".app.open .app-head")?.focus();
}

function appBody(p) {
  const review = `/hunt?view=ready&job=${p.id}`;
  const parts = [];
  // "This page" on the card says enough; the same site may be another job, so that gets a warning.
  if (matched?.id === p.id && matched.how === "site") parts.push(el("p", { className: "note", textContent: "Chosen because it is on this site. Check it is the right job before copying." }));
  if (p.cover_note) parts.push(copyItem("div", "Tailored cover note", p.cover_note));
  if (p.tailored_summary) parts.push(copyItem("div", "Tailored CV highlights", p.tailored_summary));
  if (p.drafts) parts.push(el("p", { className: "note" }, `${p.drafts} ${p.drafts === 1 ? "draft needs" : "drafts need"} your approval before you can copy ${p.drafts === 1 ? "it" : "them"}. `, link("Review", review)));
  else if (!p.cover_note && !p.tailored_summary) parts.push(el("p", { className: "note" }, "This application has nothing approved to copy yet. ", link("Prepare it", review)));
  parts.push(el("div", { className: "app-links" }, ...p.documents.map((d) => link(`Download ${d.label}`, d.path)), link("Open in Job Hunter", review)));
  const applied = el("button", { type: "button", className: "small", textContent: "Mark as applied" });
  applied.addEventListener("click", () => markApplied(p, applied));
  parts.push(el("div", { className: "app-foot" }, el("p", { textContent: "Submitted the form yourself?" }), applied));
  return el("div", { className: "app-body" }, ...parts);
}

function renderAnswers() {
  const { answers, answersToFinish: left } = data;
  $("answers").hidden = answers.length + left === 0;
  $("answer-list").replaceChildren(...answers.map((a) => copyItem("li", a.question, a.answer)));
  $("answers-note").replaceChildren(left ? `${left} more ${left === 1 ? "answer needs" : "answers need"} checking or finishing. ` : "", ...(left ? [link("Saved answers", "/answers")] : []));
  $("answers-note").hidden = !left;
}

/** Open the application for the page in front, when Chrome lets us see its address. */
async function followTab() {
  void showPage();
  if (!data?.packages.length) return;
  const match = matchPackage(data.packages, (await activeTab())?.url);
  if (match?.id === matched?.id && match?.how === matched?.how && (!match || match.id === chosen)) return;
  matched = match;
  if (match) chosen = match.id;
  renderApps();
}

async function markApplied(p, button) {
  button.disabled = true;
  try {
    const res = await api("/api/extension/mark-applied", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId: p.id }) });
    await load(res.ok ? `${p.title}, ${p.company}: marked as applied. You can change it on Track.` : res.body?.error ?? "That did not save. Please try again.");
  } catch {
    show("ready", "That did not save. Check your connection and try again.");
  } finally {
    button.disabled = false;
  }
}

function switchSite(next) {
  site = next;
  data = null;
  chosen = null;
  $("site").value = site;
  $("sign-in").href = `${base()}/login`;
  $("open-hunt").href = `${base()}/hunt`;
  return load();
}

$("clip").addEventListener("click", clip);
$("check-fit").addEventListener("click", () => checkFit());
$("refresh").addEventListener("click", () => { void load(); void checkFit({ auto: true }); });
$("settings-toggle").addEventListener("click", (e) => {
  const open = $("settings").hidden;
  $("settings").hidden = !open;
  e.currentTarget.setAttribute("aria-expanded", String(open));
});
$("site").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ site: e.target.value });
  await switchSite(e.target.value);
});

chrome.runtime.onMessage.addListener((m) => {
  if (m?.type === "tab-allowed") { void followTab(); void checkFit({ auto: true }); }
});
chrome.tabs.onActivated.addListener(() => { clipNote(""); hideFit(); void followTab(); });
chrome.tabs.onUpdated.addListener((_, change, tab) => {
  // Boards such as LinkedIn change the job without loading a new page: never leave the last job's fit showing.
  if (change.url && tab.active) hideFit();
  if (change.status !== "complete" || !tab.active) return;
  // Something may have changed on Job Hunter itself: signed in, approved a draft, moved a card.
  if (tab.url?.startsWith(`${base()}/`)) void load();
  else { hideFit(); void followTab(); }
});

void showPage();
const ready = switchSite(await getSite());
void checkFit({ auto: true });
await ready;
