# Chrome Web Store submission

Everything the Chrome Web Store dashboard asks for, ready to paste. The extension itself is in `extension/`; see its README for what it does.

## 1. Build the upload

```bash
npm run pack:extension
```

Writes `dist/job-hunter-extension-<version>.zip` (upload this) and `dist/store-icon-128.png` (the store icon). The store build leaves out the dev `key`, localhost access and the "Local Dev" setting, and pads the 128 px icon the way the store asks. `tests/unit/extension.test.ts` checks all of that.

Screenshots (1280 × 800, invented people, companies and jobs only), with the local app running:

```bash
STORE_SHOTS=1 npx playwright test e2e/store-screenshots.spec.ts
```

Writes `dist/store-screenshots/1-apply.png`, `2-copied.png` and `3-save.png`.

Raise `version` in `extension/manifest.json` before every new upload. The store refuses a version it already has.

## 2. Developer account (founder, once)

- Use a Google account that is **not** part of Hula Global's Google Workspace. hello@job-hunter.tech is an alias inside that Workspace, so it does not qualify.
- Turn on 2-Step Verification, register at https://chrome.google.com/webstore/devconsole, and pay the one-time registration fee (US$5, already approved).
- Publisher name: **Job Hunter**. Verify the contact email. Declare **non-trader** unless Job Hunter is selling to EU consumers (it is not today). Revisit this when paid plans start.

## 3. Store listing tab

- **Name** (from the manifest): Job Hunter: Job Tracker & Application Helper
- **Summary** (from the manifest, 132 characters at most): Save jobs from LinkedIn, Naukri or any job page to your tracker, then copy your approved cover note and answers into applications.
- **Category:** Productivity → Workflow & Planning (or Tools)
- **Language:** English (India). English (United States) also works.
- **Description:**

  > Job Hunter is a job tracker and application helper. Save jobs from LinkedIn, Naukri or any careers page, track every application from Saved to Offer, and apply in your own approved words.
  >
  > **Save a job in one click.** On any job page, click the Job Hunter icon and press Save to board, or right-click the page and choose Send job to Job Hunter. The page's link, title and job description (or the text you select) open in Job Hunter for you to check before saving.
  >
  > **See your fit before you save.** On a job's page, the panel compares the job description with your approved Job Hunter profile and shows your fit, the skills you have and the ones it asks for that you do not list. It uses fixed rules, not AI, and stores nothing. With too little of the description on the page, it says so instead of guessing.
  >
  > **Track every application.** Saved jobs land on your Job Hunter board: Saved, Ready, Applied, Follow up, Interviewing and Offer. Each application gets a follow-up date, so you know whom to chase and when.
  >
  > **Apply faster, in your own words.** On an application page, the panel shows the cover note, CV highlights and answers you have already approved in Job Hunter, such as notice period and current CTC. Press Copy and paste them into the form. When you have submitted it, press Mark as applied and the job moves to Applied on your tracker.
  >
  > **You stay in control.**
  > • It reads a page only after you click its icon or its right-click item there. Nothing runs in the background, and it never reads pages on its own.
  > • It never fills in or submits a form, and never applies for you.
  > • Only wording you approved, and answers you verified, can be copied.
  > • It never reads ChatGPT, Claude or Gemini pages.
  >
  > You need a Job Hunter account: https://job-hunter.tech
  > Privacy notice: https://job-hunter.tech/privacy

  Why these words: people search the store for "job tracker", "job application tracker" and "save jobs from LinkedIn", so the name, summary and first sentence use them as plain description. Do not add keyword lists or other products' names beyond the job boards the extension handles (`extension/lib.js`): the store's spam policy penalises keyword stuffing.

- **Store icon:** `dist/store-icon-128.png`
- **Screenshots:** the three files in `dist/store-screenshots/`, in order.
- **Small promo tile (440 × 280):** `dist/store-promo-440x280.png` (made by `pack:extension`).
- **Promo video:** YouTube links only. Leave it empty, or upload a short screen recording to YouTube as Unlisted and paste that link.
- **Official URL:** leave empty until job-hunter.tech is verified in Google Search Console with the publisher's Google account; then pick it from the list.
- **Homepage URL:** https://job-hunter.tech
- **Support URL:** https://job-hunter.tech until there is a help page.
- **Mature content:** off.

## 4. Privacy practices tab

**Single purpose**

> Check the job posting you are viewing against your Job Hunter profile, save it to your Job Hunter account, and copy the application wording and answers you approved in Job Hunter into application forms.

**Permission justifications**

| Permission | Justification |
|---|---|
| `activeTab` | When the user clicks the toolbar icon or the right-click item on a job page, the extension reads that one tab's address, title and job description to show how well the job fits the user's profile and so it can be saved to Job Hunter, and compares the address with the user's ready applications to pick the right one. No other tab is read, and nothing is read without that click. |
| `scripting` | Used together with activeTab, only after the user's click, to read the selected text or the job description (from the page's schema.org JobPosting data, a known job board's description box, or the part of the page worded like a job posting) on that one tab. No script is injected into any page in advance or in the background. |
| `sidePanel` | The extension's interface is a side panel next to the job or application page, so the user can copy approved wording while filling in the form. |
| `contextMenus` | Adds one right-click item, "Send job to Job Hunter", as a second way to save the page the user is on. |
| `storage` | Remembers the user's one setting (which Job Hunter site the panel connects to) in the browser. No page content or personal data is stored by the extension. |
| Host permission `https://job-hunter.tech/*` | The panel sends the job in view to be compared with the user's profile, loads the user's ready applications and verified answers from their own Job Hunter account, and records "Mark as applied", using their normal Job Hunter sign-in. It talks to no other server. |

**Remote code:** No, I am not using remote code. (All JavaScript is in the package; the panel only fetches JSON from job-hunter.tech.)

**Data usage** — tick what the extension handles:

- **Personally identifiable information:** yes. The panel shows the user's own approved cover note and CV highlights, which contain their name and work history, from their Job Hunter account.
- **Financial and payment information:** yes. Verified answers can include current and expected salary (CTC), shown to the user to copy. (No payment details.)
- **Website content:** yes. When the user opens the panel or presses Refresh on a job posting, presses Check my fit, or saves a job, the page's title, address and job description or selected text are sent to Job Hunter. A fit check stores none of it.
- **Web history:** no. Only the address of a job posting the user opens the panel on, checks or saves is sent, to see whether it is already on their board. Other pages' addresses are not sent, and no list of visited pages is kept.
- Health, authentication information, personal communications, location, user activity: no.

Certify all three: not sold or transferred to third parties outside the approved uses; not used or transferred for purposes unrelated to the item's single purpose; not used or transferred to determine creditworthiness or for lending.

**Privacy policy URL:** https://job-hunter.tech/privacy (its "If you use our Chrome extension" section matches the answers above).

## 5. Distribution tab

- **Visibility:** start with **Unlisted** for the beta: only people with the store link can install it, and it goes through the same review as Public. You can switch to **Public** later in this tab.
- **Regions:** all regions, or India only for the beta.
- Submit for review. Most reviews take a few days; new developers can take longer.

## 6. After the first upload

1. The dashboard shows the item's **ID** (32 letters). Set it on Vercel as `CHROME_STORE_EXTENSION_ID` (Production) and redeploy. Until then the store copy's panel cannot load packages: the server accepts only the extension ids it knows (`src/lib/same-origin.ts`).
2. Optional: to give your unpacked copy the same ID, open Package → View public key, and put that key (one line, without the BEGIN/END lines) in `extension/manifest.json` as `key`. Then update `EXTENSION_ORIGINS` to the new ID. Until you do, the unpacked copy keeps its current ID, which the server also accepts.
3. Link the store page from Job Hunter (the extension's install instructions) once it is approved.

## Getting found in store search

The store ranks by how well the name, summary and description match the search, and by active users, ratings, uninstalls and trust signals. On 20 Dec 2026 the item showed first for its full name but not in the first 10 for "job hunter" or "job application tracker".

- **Verified site:** verify job-hunter.tech in Google Search Console with the publisher account, then pick it as **Official URL** on the Store listing tab. The listing then shows the domain with a verified badge.
- **Installs and ratings from the store copy:** beta testers on the zip do not count. Ask them to remove it and install from the store link on job-hunter.tech/extension, and to leave a rating if it helped.
- **Fuller listing:** use all 5 screenshots and add the marquee promo tile (1400 × 560).
- **Name changes go through review:** the name and summary come from `manifest.json`, so changing them needs a new version uploaded and reviewed.

## Beta testers, before the store approves it

Send people to **https://job-hunter.tech/extension** (also in the account menu as "Chrome extension", and linked from Save jobs). It needs no sign-in. It offers the beta zip, served at `/downloads/job-hunter-extension.zip`, with the install steps. The zip is rebuilt from `extension/` before every deploy and dev start (`prebuild` and `predev` in package.json), so it always matches the code.

- **Install walkthrough:** set `EXTENSION_DEMO_URL` on Vercel to the Supademo share link (`https://app.supademo.com/demo/...`) and redeploy; the page embeds it. Other sites are ignored.
- **When the store copy is live:** set `CHROME_STORE_LIVE=1` (with `CHROME_STORE_EXTENSION_ID` already set) and redeploy. The page then shows "Add to Chrome from the Chrome Web Store" and stops offering the zip.

To make the zip by hand:

`node scripts/pack-extension.mjs --beta` writes `dist/job-hunter-extension-<version>-beta.zip`: the store build, but keeping the dev `key`, so it has the id the server already accepts. Testers load it unpacked:

1. Download the zip and unzip it into a folder they will keep (Chrome loads it from there each time).
2. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked**, and choose that folder.
3. Pin Job Hunter from the puzzle-piece menu, and sign in at job-hunter.tech.

It works in desktop Chrome, Edge and Brave, not on phones. It does not update by itself. Once the store copy is live, testers should remove this one and install from the store.
