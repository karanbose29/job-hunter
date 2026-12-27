# Job Hunter for Chrome

A side panel that saves the job you are viewing to Job Hunter, and lets you copy your approved cover note, CV highlights and answers into any application form. You fill in and submit the form yourself.

## Load it

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked**.
3. Select this `extension/` folder, then pin Job Hunter from the puzzle-piece menu.

It needs Chrome 116 or later. After changing a file here, press the reload arrow on its card in `chrome://extensions`.

## Use it

- **Check your fit:** on the job's page, click the Job Hunter icon. The panel checks by itself when it opens, on each click of the icon and on **Refresh**; **Check my fit** does it again, and also works on a page the panel did not take for a job. It shows the same fit score as Jobs and Hunt (plain rules, no AI, no credits), the skills of yours the job asks for, skills it names that your profile does not list, and whether the job is already on your board. With too little of the description on the page it says "Fit: open to check". Nothing is saved.
- **Save a job:** on the job's page, click the Job Hunter icon. The panel shows the page's title and site; press **Save to board**. Or right-click the page and choose **Send job to Job Hunter**. The job's description goes with it, and its title, company and location when the page's job listing data names them (on LinkedIn, the job's heading and company on screen, in every layout: the job's own page, the job open beside a search list, and narrow windows) (up to about 4,000 characters; fewer in Hindi and other non-Latin scripts). If the wrong text comes through, select the description first: what you select is sent instead. You check the details in Job Hunter before saving.
- **Apply:** click the icon on the application page. If it is a Ready job's page, that application opens, marked "This page"; otherwise open it from the list. Copy what you need, submit the form, then press **Mark as applied**.

Click the icon once on each new page you want to save or have recognised: Chrome shows the extension nothing about a page until you do.

Only approved wording and verified answers appear. Drafts and unchecked answers link to Job Hunter for review.

## Local development

Open the panel's settings (the gear, top right) and choose **Local Dev**. Sign in at `http://localhost:3000`, not `http://127.0.0.1:3000`: Chrome keeps a separate sign-in for each address.

## Limits kept on purpose

- No content scripts, no access to all sites, nothing read in the background. The page's address and title are shown in the panel only for a tab where you clicked the icon (Chrome shows nothing else), and stay in the panel. Only when you open the panel, click the icon or press **Refresh**, **Check my fit** or **Save to board** (or the right-click item) does it read the text you selected or, with nothing selected, the job's description (from the job listing data the page publishes for search engines, a known job board's description box, or else the part of the page worded like a job posting), and the job's title, company and place (from that listing data or, on LinkedIn and Greenhouse, the job's heading). A page that does not look like a job posting is not sent unless you press a button.
- ChatGPT, Claude and Gemini pages are never read.
- It never fills in or submits a form.

There is no build step for loading it unpacked. `npm run pack:extension` makes the Chrome Web Store upload (no dev key, no localhost); see [docs/CHROME_WEB_STORE.md](../docs/CHROME_WEB_STORE.md). `lib.js` holds the shared helpers, `background.js` the toolbar icon and right-click item, and `sidepanel.*` the panel. `manifest.json` has a public `key` that keeps the extension's id the same on every computer; the server accepts only that id. Tests: `tests/unit/extension.test.ts`, `tests/integration/extension.test.ts`, `e2e/extension.spec.ts`.

`background.js` opens the panel from the icon's click event instead of `openPanelOnActionClick: true`. With that setting Chrome opens the panel but does not let it see the page, so **Save to board** could not work.
