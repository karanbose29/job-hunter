# Draft evals

Scores real drafts from Job Hunter's own AI against invented candidates and jobs, so a change to the instructions, checks or model can be judged before it goes live.

**It costs money.** A full run is 13 calls and stops before US$0.75, and all runs together stop before US$1.00 (kept in `evals/runs/spent.json`). It is not part of `npm test` or CI. The founder approved up to US$2 of Gemini on 14 Dec 2026, and US$1.00 in total for the Claude comparison on 18 Dec 2026; more needs approval.

## Run it

1. Put a key from the paid Job Hunter project in `.env.eval.local` (ignored by git): `EVAL_GEMINI_API_KEY=...`. For Claude, a key from the job-hunter-evals workspace: `EVAL_ANTHROPIC_API_KEY=...`
2. `npm run eval`

| Setting | What it does |
|---|---|
| `EVAL_ONLY=numbers,scope` | Only these cases |
| `EVAL_MODEL=claude-haiku-5-5` | Another model priced in `spend.ts` (also `claude-sonnet-5-5`). Claude gets the request sent for a candidate's own Anthropic key |
| `EVAL_EFFORT=medium` | Claude only: low (what the app sends today), medium or high |
| `EVAL_THINKING=minimal` | Gemini only: another amount of thinking, on the same model |
| `EVAL_MAX_USD=0.10` | A lower limit (never above 0.75) |
| `EVAL_SAVE_BASELINE=1` | Accept this run as the score to beat (`baseline.json`). Adding two runs together, as now, is steadier |

A run of the live model and setting fails if it has more problems for each draft than `baseline.json`; other models are only compared with it. Replies are kept in `evals/runs/` (ignored by git).

## Reading the score

- **problems:** wrong drafts: something the facts do not support, a changed number, wrong tense, a leaked fact id, capitals, a phrase copied from the job ad, or a guessed answer.
- **MISSED:** a problem the candidate would see no warning about. The one to bring down first.
- **false alarm?:** a warning on wording the scorer found nothing wrong with. Read it: the scorer can be the one that is wrong.
- **thin:** too few lines, or a letter that is too short or does not name the employer.

Replies vary from run to run, so a difference of one or two problems means little. The scorer uses plain rules and cannot see mistakes nobody has written down; a person still has to read drafts.

To score saved replies again after changing only the checks or the scorer, run `EVAL_RESCORE=1 npm run eval`. It is free.

## Results so far (14 Dec 2026, 24 drafts each unless noted)

| Version | Problems | Cost a draft |
|---|---|---|
| Thinking left to the model (minimal) | 17 | US$0.0016 |
| Medium thinking | 7 | US$0.0074 |
| Medium thinking, more wording rules | 11 | US$0.0085 |
| Medium thinking, "start with what I actually did" and the borrowed-phrase check | 4 | US$0.0073 |
| Current and finished work listed, wrong openings corrected (13 cases, 26 drafts) | 3 | US$0.0074 |

The instructions were tuned on these same cases, so expect real drafts to do somewhat worse. Add new cases before trusting a small gain.

## When a real draft goes wrong

Add an invented case to `cases.ts` that sets the same trap. Never copy a real CV, job application or draft here.

# CV reader eval (free, in CI)

`evals/cv-replay/fixtures.ts` holds 14 invented CVs in different layouts and file types, with what a person would take from each. `npm run eval:cv-replay` scores the reader on them (name, headline, dates, number of jobs, skills precision and recall) and fails below `evals/cv-replay/baseline.json`. It runs in `npm test`, so CI fails any change that makes the reader worse. Raise the baseline when the reader improves; never lower it to let a change through. No AI, no real CVs.

On 18 Dec 2026: name 100%, headline 100%, dates 64.3%, jobs found 64.3%, skills precision 96.7%, recall 93.5%, overall 86.5%. The reader finds no jobs in the CV with no headings, the European CV (MM/YYYY dates), the old Word file and the table layout, and takes the fresher's Projects heading for a job.

Each night `/api/cron/cv-replay` does the same with the CVs candidates uploaded, against the profile each first approved, and keeps only totals (/admin, Learning, CV replay).

`evals/cv-replay/hard-fixtures.ts` holds invented CVs the rules read badly, and ordinary ones with awkward dates. They test when a second read with the AI is offered (`tests/unit/cv-read-again.test.ts`) and do not count towards the scores above.
