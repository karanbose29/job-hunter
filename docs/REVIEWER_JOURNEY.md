# Hosted reviewer journey

A checklist for exercising the whole product on https://job-hunter.tech with a **synthetic**
account. Run it after the closure stack is live (HANDOFF.md), and again after any release that
changes a step. Record the date, the `version` from `/health`, and any failure in AUDIT_STATUS.md.

Use only the synthetic files in `fixtures/` and a fresh mailbox you control
(for example a plus address on the founder's alias, `hello+review<date>@job-hunter.tech`; check it arrives before relying on it. `reviewer+` addresses are not delivered: the domain has no `reviewer` mailbox). Never use a
real CV. Delete the account at the end (step 14); that also checks deletion.

| # | Step | Expected |
|---|---|---|
| 0 | Open `/health` | `{"ok":true,"checks":{"auth":true,"database":true}}` and the `version` of the commit you expect |
| 1 | Sign up with email and password | "Check your email"; confirmation email arrives from hello@job-hunter.tech within a minute |
| 2 | Follow the confirmation link | Signed in; Profile page |
| 3 | Sign out; "Forgot password"; follow the email; set a new password | Old password fails, new one works; the link works only once |
| 4 | Upload `fixtures/synthetic-cv.pdf`, then `synthetic-cv.docx` | Draft profile from the CV text; corrupt or macro files are refused with a clear message |
| 5 | Or: "Fill in by hand" | Empty draft to type into |
| 6 | Review and approve the profile | "Free period ends" date 30 days ahead on Track |
| 7 | Add `fixtures/sample-job.txt` as a job | Card in Saved |
| 8 | Run the fit check | Strengths cite profile lines; "5+ years" shown as unknown; gaps listed; the injected line in the job text is ignored |
| 9 | Choose facts, "Create request", copy it into your own AI app, paste the reply back | Reply must contain the request id; invented numbers, "Led" and fake certifications are flagged or blocked |
| 10 | Approve a faithful suggestion; download Word and text | The .docx opens; the letter is signed from the profile |
| 11 | "Continue on employer site" | New tab opens; card stays Preparing; "Did you submit?" asks; "Still working" hides it and the card shows "Confirm I submitted" |
| 12 | Confirm | Card in Applied, "Submission confirmed by you"; no document is marked used until you mark one |
| 13 | Second synthetic account: open the first account's job URL | 404 |
| 14 | Account → Download export, then Delete (type DELETE) | JSON with every table and working CV links; after deletion, signing in fails and the home page says the data was deleted |

**Mobile and keyboard (same account, before step 14):** on a phone-width window (375 px) Track,
the job page and the profile are usable without sideways scrolling. Using only Tab, Shift+Tab,
Enter and Space you can sign in, add a job, move a card and answer "Did you submit?"; focus is
always visible.

**Running it:** creating a synthetic account on production needs the founder's go-ahead for that
run. Claude can drive it in a browser; email links come from the founder's inbox, so the founder
forwards or clicks them.
