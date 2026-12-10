# Job Hunter (JH): Product Roadmap Summary

**Discussion snapshot:** 10 December 2026 (brainstormed with ChatGPT, imported by the founder)  
**Status:** Product planning. This document summarises the discussion; it does not authorise implementation or treat proposed features as built.  
**Purpose:** Align the product vision, target users, phased scope and decisions needed before a complete Claude implementation prompt.

## 1. Vision

Job Hunter is a candidate-first workspace for managing a job search across multiple sources: discover relevant opportunities, understand fit, prepare truthful applications, pursue referrals, track communication and complete next actions.

**Proposed promise:** Bring your opportunities, tailored applications, referrals and follow-ups into one organised workspace.

The goal is better decisions, less repetitive work and more meaningful hiring conversations. Application volume alone is not success. The candidate CRM is central to the product.

The long-term vision includes recruiter collaboration, work-sample matching and portable verified professional evidence. These are future directions, not prerequisites for the candidate launch.

### Product principles

- Launch a complete, reliable candidate journey that can justify payment; develop it internally in phases.
- Support both **Apply in JH** where authorised and **Continue on employer site** elsewhere.
- Respect platform access restrictions. A user login is not permission for unrestricted scraping or account automation.
- Keep candidates in control of claims, submissions, communication and sharing.
- Show evidence, uncertainty and timestamps rather than unsupported certainty scores.
- Make the dashboard useful to non-technical people; offer external-agent access through the same permissioned services later.
- Use freemium, meter expensive operations and build economics that do not depend on fundraising.
- Treat viral growth as a measurable hypothesis, not a guaranteed coefficient.

## 2. Target users and research

### Initial candidate audience

The founder's target is professionals with **5–10 years of experience**, particularly:

- Consulting and strategy professionals.
- Product managers.
- Digital marketers.

The product should require no agent-building expertise. Technical users may eventually connect their own agents through MCP. Active job seekers planning a move within 90 days were proposed as the first test cohort.

Consulting-to-industry moves were suggested as a narrower initial focus, but were **not confirmed**. Launch geography also remains unresolved. The interviews include India-focused searches and international or remote preferences; this does not establish global launch coverage.

### Evidence discussed

| Participant (anonymised) | Main needs reported | Implication and limitation |
| --- | --- | --- |
| Interviewee A | Role-specific CV wording, listing freshness and fewer dead ends | Prioritise truthful resume-to-role alignment. They explicitly distinguished this from skill-gap analysis; no paid commitment was recorded. |
| Interviewee B | Application automation, automatic follow-ups and timely alerts; substantial weekly effort | Stated willingness to pay ₹1,000/month for that bundle. This is not a purchase or validation of a different feature package. |
| Interviewee C | Unified communications, referrals, company context and less fragmentation across existing tools | Already uses an agent and has 3+ years of experience, so they are an adjacent user rather than a direct match to the original target. |

These summaries support several related needs, not proof that every participant wants every proposed feature. Recruiter pain points were supplied by the founder; direct recruiter interview evidence was not included in the three summaries.

### Future users

- Trusted contacts, mentors and career coaches collaborating with candidates.
- Recruiters and hiring teams managing real roles.
- Employers and credential issuers providing verified evidence, if incentives and demand are established.

## 3. Candidate experience and application tracking

Proposed initial navigation: **Jobs · Track · Network · Profile & Documents**, with an assistant available across the workspace. Skill-gap information begins inside job assessments rather than requiring a separate Skills tab.

### Core journey

1. Upload a CV and approve the extracted profile and preferences.
2. Review relevant opportunities, evidence of fit, gaps and unknowns.
3. Save a job and prepare a candidate-approved application package.
4. Apply through an authorised JH integration or continue on the employer's site.
5. Confirm submission and attach evidence where available.
6. Track replies, interviews, referrals and next actions.

### CRM design

**Stages:** Saved → Preparing → Applied → Interviewing → Offer → Closed.

Track outreach, referral status, follow-up tasks and time since response separately. Each card contains documents, contacts, notes, events, application identifiers and the next action.

| External event | JH behaviour |
| --- | --- |
| Candidate opens employer application | Create or update the application record; remain in Preparing |
| Candidate returns | Ask: Submitted / Still working / Didn't apply |
| Candidate confirms submission | Move to Applied, labelled as candidate-confirmed |
| Confirmation email is forwarded | Match it to the record and attach supporting evidence |
| Message could belong to multiple roles | Ask the candidate rather than guess |
| No reply arrives | Show elapsed time; do not infer rejection or recruiter review |

Documents are labelled “prepared for this application” until their actual submission is confirmed. Candidate-reported, email-supported and integration-confirmed events retain their provenance. Opening a page never counts as submission.

## 4. Features by phase

The proposed sequence is a recommendation, not a committed schedule. The earlier estimate of roughly **10–14 weeks to paid candidate launch** assumed a full-time experienced engineer using Claude Code, founder product leadership and part-time design/QA. Access approvals and operating requirements may change it.

### Phase 0: Scope, feasibility and commercial validation

**Outcome:** A buildable promise and a defined launch package.

- Confirm launch audience, geography and source coverage.
- Document read, display, submission and status permissions for each source.
- Define user journeys, acceptance cases, architecture and exclusions.
- ~~Establish a dedicated JH repository~~ (done: this repo) and infrastructure separate from Hula.
- Model free and paid costs; test the exact paid package.
- Agree spending ceiling, owners and launch capacity.

**Exit:** Critical integrations are evidenced, relevant-job coverage is adequate, and design partners commit to the defined test workflow.

### Phase 1: Profile, documents and candidate CRM

**Outcome:** A private workspace for real application tracking.

- Authentication, recovery, export and deletion.
- CV parsing, editable profile and candidate-approved claims.
- Base documents and version history.
- Application board, contacts, notes, tasks and reminders.
- External-application record creation and return confirmation.
- User isolation, audit history, monitoring and backups.

**Exit:** Design partners use it for a week; isolation and recovery tests pass; no false submissions or duplicate records.

### Phase 2: Jobs and application preparation

**Outcome:** Useful shortlists and faster, truthful preparation.

- Approved-source ingestion, deduplication and search.
- Explained matching, hard constraints, transferable experience and stretch opportunities.
- Freshness evidence and configurable alerts.
- CV-to-job wording alignment and candidate-approved revisions.
- Cover letters, reusable answers and outreach drafts.
- Basic sourced company checks.

**Exit:** Suggested tests include 70% of top-five recommendations rated worth considering, measured preparation-time improvement and no fabricated qualifications in the reviewed acceptance set. Thresholds remain proposals.

### Phase 3: Tracking automation and paid-launch readiness

**Outcome:** A complete candidate workflow suitable for a paid release.

- Private email forwarding and application-message matching.
- Suggested status updates and ambiguity review.
- Reminders and weekly digest.
- Direct submission only for approved integrations.
- Billing, cancellation, usage limits, onboarding and support.
- Tested restoration, retry handling, load capacity and cost accounting.

**Proposed launch gate:** 20 users complete the journey, 10 use it across two consecutive weeks, five purchase the actual package, no critical security/data-loss defects, and sustainable variable costs. These thresholds do not establish product-market fit.

**Commercial approach:** Free profile/manual tracking with limited AI usage; paid allowances for tailoring, matching, supported alerts, email-assisted tracking and research. Final prices and limits remain open.

### Phase 4: Referrals and collaboration

**Outcome:** Useful introductions and measurable organic acquisition.

- Candidate-added contacts and permitted selective imports.
- Company-contact mapping with relationship context.
- Referral tracking and secure, revocable application briefs.
- Recipient can view and help without mandatory signup.
- Optional mentor/coach collaboration and user-initiated sharing.

**Exit:** Useful introductions and recipient activation are measured; sharing remains private by default and does not generate contact-book spam.

**Measure:** Invitations, unique recipients, response, introductions, signup, activation and repeat sharing. Ten invitations are not ten activated users.

### Phase 5: Approved integrations and agent access

**Outcome:** Less manual work through reliable, authorised connections.

- Email and calendar connections after required approval/security work.
- Job-board and employer ATS connectors for explicitly permitted actions.
- Selective contact enrichment where licensed and economical.
- Built-in assistant for recommendations, drafting and task management.
- MCP access for external agents using the same scoped services.

**Exit per connector:** Permissions documented; revocation, outage and retry handling tested; costs understood; no duplicated sends/submissions; clear fallback.

Feasibility starts in Phase 0. Shipping is staged, not dependent on every connector being ready. Sending, submitting and sharing require action-specific approval.

### Phase 6: Recruiter workspace

**Outcome:** A validated employer workflow and potential second revenue stream.

- Begin with candidate-approved briefs, information requests and interview invitations.
- Then add organisation verification, roles, candidate pipeline and team permissions.
- Requirement-level evidence, a Needs review queue and reviewed bulk communication.
- Scheduling, decision history and substantive-response reporting.

**Entry:** Suggested minimum of three hiring teams committed to live-role pilots with authorised data access.

**Exit:** Repeated recruiter use, measurable workflow improvement and a paid continuation. Do not automatically reject people solely on AI scores or reward bulk rejection volume as recruiting quality.

### Phase 7: Work-sample and project matching

**Outcome:** Test whether demonstrated work improves hiring conversations.

- Verified project briefs with skills, rubric, time limit and compensation.
- Submission permissions, feedback and interview invitations.
- Candidate-controlled portfolio sharing.
- Start with synthetic or public problems and a few employers.

**Exit:** Candidates find the effort worthwhile; employers deliver feedback; projects lead to meaningful conversations without becoming unpaid production-work extraction. No generic social feed is planned.

### Phase 8: Career intelligence and verified evidence

**Outcome:** More useful career recommendations and portable, issuer-backed claims.

- Longitudinal profile and recurring skill-gap analysis.
- Outcomes-informed recommendations and relevant learning suggestions.
- Employer/issuer verification, sharing, corrections, disputes and revocation.

**Entry:** Sustainable candidate economics, participating issuers/employers and demonstrated demand. Distinguish candidate-stated, evidence-attached and issuer-verified information.

## 5. Architecture, trust and economics

**Proposed stack:** TypeScript/React/Next.js, dedicated Supabase, durable background queue/worker, provider-independent AI services and separately permissioned integration adapters. Responsive web first; native mobile timing remains open.

Use one application with shared services. The dashboard assistant and MCP clients should not have separate permission systems. Treat CVs, job descriptions and messages as untrusted inputs.

### Trust boundaries

- Domain age does not prove company legitimacy.
- A live listing does not prove active hiring.
- Silence does not prove recruiter inaction.
- CV wording improvements do not guarantee ATS passage.
- Replace the proposed toxicity score with attributed workplace evidence and uncertainty.
- External review data, contact imports and platform access need appropriate permissions.

### Economics

Freemium is the founder's stated direction. The proposed ₹999/month test price and earlier $100–300/month infrastructure allowance are planning hypotheses, not approved prices or a complete budget. Licensed data, support, engineering and security-assessment costs may be material.

Track paid-user contribution after AI, data, messaging, payments, variable infrastructure and attributable support. Include free-user costs. Avoid unlimited expensive research and indiscriminate enrichment.

## 6. Open questions and decision register

| Decision | Current position / question | When needed |
| --- | --- | --- |
| Launch geography | India first, selected international markets, or both? | Phase 0 |
| Initial segment | All three role groups or one focused cohort? | Phase 0 |
| Application routes | Both Apply in JH and Continue on employer site accepted; exact supported integrations remain open | Phase 0 |
| Job coverage | Which permitted sources supply enough relevant vacancies? | Phase 0 |
| Budget and team | Who owns engineering, QA, operations and support; what is the spend ceiling? | Phase 0 |
| Paid package | Which delivered features justify payment without universal auto-apply? | Phases 0–3 |
| Pricing and caps | Monthly subscription or search package; free/paid usage allowances? | Before paid launch |
| Email automation | Is forwarding sufficient initially; when is full inbox sync viable? | Phases 0–3 |
| Follow-ups | Which sends require approval, and what limits and stop rules apply? | Before sending automation |
| Referral data | Which sources and selected imports are permitted and valuable? | Before Phase 4 |
| Trust information | What evidence can support company checks and workplace context? | Phase 2 onward |
| Recruiter demand | Which employers will pilot and pay for a specific workflow? | Before Phase 6 |
| Work samples | Who pays, who owns submissions, and how is feedback enforced? | Before Phase 7 |
| Verification | Which issuers participate and who funds verification? | Before Phase 8 |
| Mobile and WhatsApp | When do usage and demand justify native apps and extra notification channels? | After core validation |
| Launch timing | Agree dates after feasibility; the earlier grant-driven target is not evidence of readiness | Phase 0 |

### Established direction versus recommendations

**Founder-stated:** candidate CRM; experienced professional audience; multi-source workspace; both application routes; freemium; useful paid product; platform compliance; eventual recruiter and project features; support for non-technical and agent-using customers.

**Recommendations awaiting final scope approval:** paid launch after Phase 3; the four-area navigation; specific pipeline stages; forwarding before broad inbox sync; referrals before full recruiter ATS; proposed stack, staffing assumptions, timing and acceptance thresholds.

**Not established:** product implementation, actual paid conversion, universal integrations, high viral coefficient, recruiter-side willingness to pay or achieved beta-user targets.

## 7. Next step before the Claude build prompt

Resolve the Phase 0 decisions and produce a concrete implementation brief for Phases 1–3. Include later phases as architectural context and explicit exclusions. The Claude prompt should require evidence for integration capabilities, synthetic development fixtures, meaningful acceptance tests, cost controls and accurate reporting of built versus proposed functionality.

**Primary success measures:** relevant opportunities acted on, time saved, tracking accuracy, repeat use during an active search, paid conversion/retention, contribution margin and referrals that produce activated users.

*Basis: this conversation and the interview summaries already reviewed. This is a discussion summary, not a new market, pricing or legal verification exercise.*
