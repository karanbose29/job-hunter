import { BASES, captureTab, getSite, matchPackage, offLimits, openShare } from "./lib.js";

const $ = (id) => document.getElementById(id);
let site = "production";
let data = null;
let chosen = null;
let request = 0;
const base = () => BASES[site];

/** An element with text set as text, never as HTML: titles and answers may contain anything. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function copyButton(text, what) {
  const button = el("button", { type: "button", textContent: "Copy" });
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
const copyItem = (tag, heading, text) =>
  el(tag, { className: "item" }, el("div", { className: "row" }, el("h2", { textContent: heading }), copyButton(text, heading)), el("p", { className: "text", textContent: text, tabIndex: 0 }));
const link = (text, path) => el("a", { textContent: text, href: base() + path, target: "_blank", rel: "noopener" });

// ---------- save the current page ----------

const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

function clipNote(text) {
  $("clip-note").textContent = text;
  $("clip-note").hidden = !text;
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

// ---------- ready packages ----------

function show(state, message = "") {
  $("status").textContent = message;
  $("status").hidden = !message;
  for (const id of ["signed-out", "empty", "ready"]) $(id).hidden = id !== state;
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
    show("empty", [message, "Nothing is ready yet. Prepare a job on Hunt and it appears here."].filter(Boolean).join(" "));
    return;
  }
  if (!data.packages.some((p) => p.id === chosen)) chosen = data.packages[0].id;
  $("pick").replaceChildren(...data.packages.map((p) => el("option", { value: p.id, textContent: `${p.title}, ${p.company}` })));
  show("ready", message);
  renderPackage();
  await followTab();
}

function renderPackage() {
  const p = data.packages.find((x) => x.id === chosen);
  $("pick").value = chosen;
  $("match").hidden = true;
  const review = `/hunt?view=ready&job=${p.id}`;
  const links = el("div", { className: "links" }, ...p.documents.map((d) => link(`Download ${d.label}`, d.path)), link("Open in Job Hunter", review));
  $("package").replaceChildren(
    ...(p.cover_note ? [copyItem("div", "Tailored cover note", p.cover_note)] : []),
    ...(p.tailored_summary ? [copyItem("div", "Tailored CV highlights", p.tailored_summary)] : []),
    ...(p.drafts ? [el("p", { className: "note" }, `${p.drafts} ${p.drafts === 1 ? "draft needs" : "drafts need"} your approval before you can copy ${p.drafts === 1 ? "it" : "them"}. `, link("Review", review))]
      : p.cover_note || p.tailored_summary ? [] : [el("p", { className: "note" }, "This application has nothing approved to copy yet. ", link("Prepare it", review))]),
    links,
  );
}

function renderAnswers() {
  const { answers, answersToFinish: left } = data;
  $("answers").hidden = answers.length + left === 0;
  $("answer-list").replaceChildren(...answers.map((a) => copyItem("li", a.question, a.answer)));
  $("answers-note").replaceChildren(left ? `${left} more ${left === 1 ? "answer needs" : "answers need"} checking or finishing. ` : "", ...(left ? [link("Saved answers", "/answers")] : []));
  $("answers-note").hidden = !left;
}

/** Choose the package for the page in front, when Chrome lets us see its address. */
async function followTab() {
  if (!data?.packages.length) return;
  const match = matchPackage(data.packages, (await activeTab())?.url);
  if (!match) { $("match").hidden = true; return; }
  if (match.id !== chosen) {
    chosen = match.id;
    renderPackage();
  }
  $("match").textContent = match.how === "page" ? "Chosen to match the page you are on." : "Chosen because it is on this site. Check it is the right job before copying.";
  $("match").hidden = false;
}

async function markApplied() {
  const p = data.packages.find((x) => x.id === chosen);
  $("applied").disabled = true;
  try {
    const res = await api("/api/extension/mark-applied", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId: p.id }) });
    await load(res.ok ? `${p.title}, ${p.company}: marked as applied. You can change it on Track.` : res.body?.error ?? "That did not save. Please try again.");
  } catch {
    show("ready", "That did not save. Check your connection and try again.");
  } finally {
    $("applied").disabled = false;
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
$("refresh").addEventListener("click", () => load());
$("applied").addEventListener("click", markApplied);
$("pick").addEventListener("change", (e) => { chosen = e.target.value; renderPackage(); });
$("site").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ site: e.target.value });
  await switchSite(e.target.value);
});

chrome.runtime.onMessage.addListener((m) => {
  if (m?.type === "tab-allowed") { clipNote(""); void followTab(); }
});
chrome.tabs.onActivated.addListener(() => { clipNote(""); void followTab(); });
chrome.tabs.onUpdated.addListener((_, change, tab) => {
  if (change.status !== "complete" || !tab.active) return;
  // Something may have changed on Job Hunter itself: signed in, approved a draft, moved a card.
  if (tab.url?.startsWith(`${base()}/`)) void load();
  else void followTab();
});

await switchSite(await getSite());
