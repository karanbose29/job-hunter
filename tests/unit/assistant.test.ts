import { describe, expect, it } from "vitest";
import { ACTION_KEY, draftRows, inShow, referralSuggestions, shortcuts, type AskFact, type CheckFact, mergeSteps, pillText, readShow, showCounts, suggestions, urgentLine, type AssistantApp, type Remembered, type WatchRole } from "@/lib/assistant";
import { addDays, indiaLocalInput, todayInIndia } from "@/lib/dates";
import { matchBucket } from "@/lib/fit/bucket";
import type { Criterion, Match } from "@/lib/fit/match";
import type { NextStep } from "@/lib/next-steps";
import { indiaDateTime } from "@/lib/services/applications";
import { gapsIn } from "@/lib/prep/drafts";
import { buildReferralAsk, buildReferralCheckIn, type GraphContact } from "@/lib/referrals";

const NOW = new Date("2026-12-17T06:30:00Z"); // 12:00 in India
const TODAY = "2026-12-17";
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * 864e5 - hours * 3600e3).toISOString();
const ahead = (days: number, hours = 0) => new Date(NOW.getTime() + days * 864e5 + hours * 3600e3).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const app = (n: number, over: Partial<AssistantApp> = {}): AssistantApp => {
  const a = {
    id: id(n), stage: "applied" as const, follow_up_from: ago(8), stage_changed_at: ago(8), next_action_due: null, interview_at: null,
    awaiting_confirmation: false, job: { id: id(100 + n), title: `Role ${n}`, company: "Acme" },
    followUps: 0, contacts: 1, drafts: 0, approved: 0, ...over,
  };
  // As the database works it out: the chosen date, else 7 days after follow_up_from in India.
  return { ...a, follow_up_due_on: over.follow_up_due_on ?? addDays(todayInIndia(new Date(a.follow_up_from)), 7) };
};
const run = (apps: AssistantApp[], remembered: Remembered[] = [], watch: WatchRole[] = []) => suggestions(apps, watch, remembered, NOW, TODAY);
const types = (apps: AssistantApp[], remembered: Remembered[] = []) => run(apps, remembered).map((s) => s.type);

describe("follow-ups", () => {
  it("suggests one 7 days after applying, with plain wording about what is recorded", () => {
    expect(types([app(1, { follow_up_from: ago(6) })])).toEqual([]);
    // Counted in India's calendar days: applied on the 10th, due on the 17th whatever the hour.
    expect(types([app(1, { follow_up_from: ago(6, 23) })])).toEqual(["follow_up"]);
    const [s] = run([app(1)]);
    expect(s).toMatchObject({ type: "follow_up", priority: "high", done: "I've followed up", href: `/jobs/${id(101)}?tab=prepare#messages` });
    expect(s.reason).toBe("Applied 8 days ago. No response recorded in Job Hunter.");
    expect(s.reason).not.toMatch(/ignor/i);
  });

  it("restarts from the last follow-up (follow_up_from) and says so", () => {
    expect(types([app(1, { followUps: 1, follow_up_from: ago(3) })])).toEqual([]);
    expect(run([app(1, { followUps: 1, follow_up_from: ago(9) })])[0].reason).toBe("Followed up 9 days ago. No response recorded in Job Hunter.");
  });

  it("follows the follow-up date the candidate chose, earlier or later than 7 days", () => {
    expect(types([app(1, { follow_up_from: ago(2), follow_up_due_on: TODAY })])).toEqual(["follow_up"]);
    expect(types([app(1, { follow_up_from: ago(20), follow_up_due_on: "2026-12-18" })])).toEqual([]);
  });

  it("waits for a date set on the card, such as a date the recruiter promised", () => {
    expect(types([app(1, { next_action_due: "2026-12-20" })])).toEqual([]);
    expect(types([app(1, { next_action_due: TODAY })])).toEqual(["follow_up"]);
  });

  it("suggests Ghosted after 2 follow-ups with no response recorded", () => {
    const [s] = run([app(1, { followUps: 2 })]);
    expect(s).toMatchObject({ type: "ghosted", what: "Move to Ghosted?", done: null });
    expect(s.reason).toBe("2 follow-ups sent, and no response recorded in Job Hunter.");
  });

  it("asks for a contact first when nobody is linked; dismissing that goes on to the follow-up, snoozing puts both off", () => {
    const lone = app(1, { contacts: 0 });
    const [s] = run([lone]);
    expect(s).toMatchObject({ type: "find_contact", href: `/jobs/${id(101)}?tab=activity#people-h` });
    expect(types([lone], [{ action_key: s.key, status: "dismissed", snooze_until: null }])).toEqual(["follow_up"]);
    expect(types([lone], [{ action_key: s.key, status: "snoozed", snooze_until: ahead(2) }])).toEqual([]);
  });

  it("is not suggested for closed or other stages", () => {
    expect(types([app(1, { stage: "closed" }), app(2, { stage: "on_hold" }), app(3, { stage: "offer" }), app(4, { stage: "saved" })])).toEqual([]);
  });
});

describe("Ready packages (stored stage 'preparing')", () => {
  it("flags one left for 3 days or more, saying what is waiting", () => {
    expect(types([app(1, { stage: "preparing", stage_changed_at: ago(2) })])).toEqual([]);
    expect(run([app(1, { stage: "preparing", stage_changed_at: ago(3), drafts: 2 })])[0]).toMatchObject({ type: "stalled_ready", what: "Check 2 drafts", reason: "In Ready for 3 days." });
    expect(run([app(1, { stage: "preparing", stage_changed_at: ago(5), approved: 1 })])[0].what).toBe("Apply on the employer's site");
    expect(run([app(1, { stage: "preparing", stage_changed_at: ago(5) })])[0].what).toBe("Prepare it, or close it");
  });
  it("leaves alone one the candidate is being asked about", () => {
    expect(types([app(1, { stage: "preparing", stage_changed_at: ago(9), awaiting_confirmation: true })])).toEqual([]);
  });
});

describe("interviews", () => {
  const iv = (over: Partial<AssistantApp>) => app(1, { stage: "interviewing", ...over });
  it("asks for the date when none is set", () => expect(types([iv({})])).toEqual(["interview_date"]));
  it("reminds to prepare in the week before, urgently in the last 2 days", () => {
    expect(types([iv({ interview_at: ahead(8) })])).toEqual([]);
    expect(run([iv({ interview_at: ahead(5) })])[0]).toMatchObject({ type: "interview_prep", priority: "high" });
    const [soon] = run([iv({ interview_at: ahead(1) })]);
    expect(soon).toMatchObject({ type: "interview_prep", priority: "urgent", reason: "Interview on Fri, 18 Dec, 12:00 pm." });
  });
  it("suggests a thank-you note in the 24 hours after, then nothing", () => {
    expect(run([iv({ interview_at: ago(0, 3) })])[0]).toMatchObject({ type: "thank_you", priority: "urgent", href: `/jobs/${id(101)}?tab=prepare#messages` });
    expect(types([iv({ interview_at: ago(1, 1) })])).toEqual([]);
  });
});

describe("remembered choices", () => {
  const key = (r: ReturnType<typeof run>) => r[0].key;
  it("hides a snoozed suggestion until the snooze ends, and dismissed or done ones for good", () => {
    const k = key(run([app(1)]));
    expect(types([app(1)], [{ action_key: k, status: "snoozed", snooze_until: ahead(1) }])).toEqual([]);
    expect(types([app(1)], [{ action_key: k, status: "snoozed", snooze_until: ago(0, 1) }])).toEqual(["follow_up"]);
    expect(types([app(1)], [{ action_key: k, status: "dismissed", snooze_until: null }])).toEqual([]);
  });
  it("shows a new suggestion once its moment moves on (a new follow-up clock)", () => {
    const k = key(run([app(1)]));
    expect(types([app(1, { follow_up_from: ago(10) })], [{ action_key: k, status: "dismissed", snooze_until: null }])).toEqual(["follow_up"]);
  });
  it("makes keys that the form check accepts", () => {
    const all = run([app(1), app(2, { stage: "interviewing", interview_at: ahead(1) }), app(3, { stage: "preparing", stage_changed_at: ago(4) })]);
    for (const s of all) expect(ACTION_KEY.test(s.key), s.key).toBe(true);
    expect(ACTION_KEY.test("follow_up:not-an-id")).toBe(false);
    expect(ACTION_KEY.test(`other:${id(1)}`)).toBe(false);
  });
});

const crit = (topic: Criterion["topic"], result: Criterion["result"]): Criterion => ({ topic, result, note: "" });
const match = (level: Match["level"], to_check: number, skills: Criterion["result"] = "meets"): Match =>
  ({ method: "preferences_v3", level, to_check, criteria: [crit("Role", "meets"), crit("Pay", to_check ? "unknown" : "meets"), crit("Skills", skills)] });

describe("match buckets", () => {
  it("sorts the rule-based match into categories, with no score", () => {
    expect(matchBucket(match("meets", 0))).toBe("priority");
    expect(matchBucket(match("meets", 0, "unknown"))).toBe("priority");
    expect(matchBucket(match("meets", 0, "misses"))).toBe("worth_exploring");
    expect(matchBucket(match("partly", 0))).toBe("worth_exploring");
    expect(matchBucket(match("partly", 1))).toBe("worth_exploring");
    expect(matchBucket(match("meets", 1))).toBe("needs_clarification");
    expect(matchBucket(match("misses", 0))).toBe("skip");
  });

  it("shows new roles at watched companies, leaving out ones outside the preferences or older than a week", () => {
    const role = (n: number, m: Match | null, seen = ago(1)): WatchRole => ({ foundId: id(n), title: `PM ${n}`, company: "Razorpay", match: m, first_seen_at: seen });
    const out = run([], [], [role(1, match("meets", 0)), role(2, match("meets", 1)), role(3, match("misses", 0)), role(4, match("meets", 0), ago(8)), role(5, null)]);
    expect(out.map((s) => [s.foundJobId, s.priority, s.reason])).toEqual([
      [id(1), "high", "On your watchlist. Matches your preferences."],
      [id(2), "normal", "On your watchlist. Check the details."],
    ]);
  });
});

describe("the dashboard list", () => {
  it("orders urgent first, then the existing next steps, then the rest, without showing a card twice", () => {
    const sugg = run([app(1), app(2, { stage: "interviewing", interview_at: ahead(1) }), app(3, { stage: "preparing", stage_changed_at: ago(4), drafts: 1 })]);
    const step = (sid: string): NextStep => ({ id: sid, what: sid, about: "", action: "", href: "" });
    const next = [step("task-1"), step(`review-${id(3)}`), step(`apply-${id(9)}`), step(`follow-${id(1)}`)];
    expect(mergeSteps(next, sugg).map((s) => s.id)).toEqual([
      `interview_prep-${id(2)}`, "task-1", `apply-${id(9)}`, `follow_up-${id(1)}`, `stalled_ready-${id(3)}`,
    ]);
  });
});

describe("interview times in India's time", () => {
  it("reads a datetime-local value as India's time and writes it back the same", () => {
    expect(indiaDateTime("2026-12-19T15:00")).toBe("2026-12-19T09:30:00.000Z");
    expect(indiaDateTime("")).toBeNull();
    expect(indiaDateTime("2026-02-30T10:00")).toBe("invalid");
    expect(indiaDateTime("tomorrow")).toBe("invalid");
    expect(indiaLocalInput("2026-12-19T09:30:00.000Z")).toBe("2026-12-19T15:00");
  });
});

describe("the briefing's chips, urgent line and Hunt pill", () => {
  const step = (sid: string, over: Partial<NextStep> = {}): NextStep => ({ id: sid, what: `Do ${sid}`, about: "", action: "", href: "", ...over });
  const all = () => [...run([
    app(1, { contacts: 0 }), app(2, { followUps: 2 }), app(3, { stage: "preparing", stage_changed_at: ago(4) }),
    app(4, { stage: "interviewing", interview_at: ahead(1) }),
  ], [], [{ foundId: id(9), title: "PM", company: "CRED", match: match("meets", 0), first_seen_at: ago(1) }]), step("task-1")];

  it("groups suggestions under each chip, with everything under Today", () => {
    const steps = all();
    expect(showCounts(steps)).toEqual({ today: 6, waiting: 2, stalled: 2, watch: 1 });
    expect(steps.filter((s) => inShow(s, "waiting")).map((s) => "type" in s && s.type)).toEqual(["find_contact", "ghosted"]);
    expect(steps.filter((s) => inShow(s, "stalled")).map((s) => "type" in s && s.type)).toEqual(["ghosted", "stalled_ready"]);
    expect(inShow(step("task-1"), "waiting")).toBe(false);
    expect(readShow("stalled")).toBe("stalled");
    expect(readShow("anything")).toBe("today");
  });

  it("marks urgent rows with the interview time, and overdue tasks", () => {
    const [prep] = run([app(4, { stage: "interviewing", interview_at: ahead(1) })]);
    expect(urgentLine(prep)).toBe("Urgent · Fri, 18 Dec, 12:00 pm");
    expect(urgentLine(step("t", { overdue: true }))).toBe("Overdue");
    expect(urgentLine(step("t"))).toBeNull();
  });

  it("says how many things are due and the most pressing, or nothing", () => {
    expect(pillText([])).toBeNull();
    expect(pillText([step("a")])).toBe("1 thing needs you today · Do a");
    expect(pillText(mergeSteps([step("task-1")], run([app(4, { stage: "interviewing", interview_at: ahead(1) })])))).toBe("2 things need you today · Prepare for your interview");
  });
});

describe("rows that offer a draft", () => {
  it("are the follow-up and thank-you suggestions only", () => {
    const steps = run([app(1, { followUps: 1, contacts: 1 }), app(2, { contacts: 0 }), app(3, { stage: "interviewing", interview_at: ago(1) })]);
    expect(draftRows([...steps, { id: "task-1", what: "", about: "", action: "", href: "" }]).map((r) => [r.kind, r.applicationId])).toEqual(
      expect.arrayContaining([["follow_up", id(1)], ["thank_you", id(3)]]),
    );
    expect(draftRows(steps)).toHaveLength(2);
    expect(draftRows(steps)[0].job).toEqual(expect.objectContaining({ id: expect.any(String), title: expect.any(String) }));
  });
});

describe("dashboard shortcuts", () => {
  const labels = (xs: { label: string }[]) => xs.map((x) => x.label);
  const busy = () => run([
    app(1, { stage: "interviewing", interview_at: ago(0.5) }),
    app(2, { followUps: 1, contacts: 1 }),
    app(3, { stage: "interviewing", stage_changed_at: ago(2) }),
  ]);

  it("offers what is due, at most four, with Add a job always last", () => {
    const steps = busy();
    expect(steps[0]).toMatchObject({ type: "thank_you" });
    const chips = shortcuts(steps, true, 12);
    expect(labels(chips)).toEqual(["Prepare your best match", "Draft a follow-up", "Add your interview time", "Add a job"]);
    expect(chips[1].href).toBe(`/dashboard?open=follow_up-${id(2)}#row-follow_up-${id(2)}`);
    expect(chips[2].href).toBe(`/jobs/${id(103)}?tab=activity#interview`);
  });

  it("never repeats the first row, or one the list does not show", () => {
    expect(labels(shortcuts(run([app(2, { followUps: 1, contacts: 1 })]), true, 12))).toEqual(["Prepare your best match", "Add a job"]);
    expect(labels(shortcuts(busy(), false, 2))).toEqual(["Draft a follow-up", "Add a job"]);
  });

  it("leaves only Add a job on a quiet day", () => {
    expect(shortcuts([], false, 12)).toEqual([{ label: "Add a job", href: "/jobs/new" }]);
  });
});

describe("referral rows", () => {
  const person = (n: number, over: Partial<GraphContact> = {}): GraphContact => ({
    id: id(500 + n), name: `Person ${n} Shah`, title: "", company: "Swiggy", email: "", profile_url: "", how_we_know: "", strength: 2, ...over,
  });
  const role = { id: id(201), title: "Senior PM", company: "Swiggy", roleId: null, url: null };
  const ask = (over: Partial<AskFact> = {}): AskFact => ({ applicationId: id(1), stage: "saved", job: role, known: [person(1)], people: [], ...over });
  const check = (on: string, over: Partial<CheckFact> = {}): CheckFact => ({ linkId: id(900), applicationId: id(1), job: role, contact: person(1), on, ...over });
  const rows = (asks: AskFact[], checks: CheckFact[] = []) => referralSuggestions({ asks, checks }, TODAY);

  it("asks the closest person there, one row per job", () => {
    const [r, ...rest] = rows([ask({ known: [person(1, { strength: 1 }), person(2, { strength: 3 }), person(3, { strength: 3, name: "Aarti Rao" })] })]);
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ type: "referral_ask", key: `referral_ask:${id(1)}`, priority: "normal", what: "Ask Aarti Rao about this role", about: "Senior PM, Swiggy" });
    expect(r.ask).toMatchObject({ kind: "ask", jobId: id(201) });
    expect(ACTION_KEY.test(r.key)).toBe(true);
    expect(rows([ask({ known: [person(2, { how_we_know: "We studied together at IIM." })] })])[0].reason)
      .toBe("Person works at Swiggy (We studied together at IIM). No one there has been asked about this job yet.");
  });

  it("stops once anyone is asked, after applying, and skips people who said no", () => {
    expect(rows([ask({ people: [{ contactId: id(999), status: "asked" }] })])).toEqual([]);
    expect(rows([ask({ people: [{ contactId: id(999), status: "referred" }] })])).toEqual([]);
    expect(rows([ask({ stage: "applied" })])).toEqual([]);
    expect(rows([ask({ known: [] })])).toEqual([]);
    expect(rows([ask({ people: [{ contactId: id(501), status: "declined" }] })])).toEqual([]);
    expect(rows([ask({ known: [person(1), person(2)], people: [{ contactId: id(501), status: "declined" }, { contactId: id(502), status: "not_asked" }] })])[0].what).toBe("Ask Person 2 Shah about this role");
  });

  it("checks in a week after asking, keyed to that day", () => {
    expect(rows([], [check("2026-12-11")])).toEqual([]);
    const [r] = rows([], [check("2026-12-10")]);
    expect(r).toMatchObject({ type: "referral_checkin", key: `referral_checkin:${id(1)}:2026-12-10`, what: "Check in with Person 1 Shah", reason: "You asked Person 7 days ago. No answer recorded in Job Hunter." });
    expect(ACTION_KEY.test(r.key)).toBe(true);
    expect(inShow(r, "waiting")).toBe(true);
  });

  it("sits below pressing rows and above stalled cards, and can be snoozed", () => {
    const people = { asks: [ask()], checks: [] };
    const all = suggestions([app(2), app(3, { stage: "preparing", stage_changed_at: ago(5) })], [], [], NOW, TODAY, people);
    expect(all.map((s) => s.type)).toEqual(["follow_up", "referral_ask", "stalled_ready"]);
    const snoozed = suggestions([], [], [{ action_key: `referral_ask:${id(1)}`, status: "snoozed", snooze_until: ahead(2) }], NOW, TODAY, people);
    expect(snoozed).toEqual([]);
  });

  it("has nothing to fill in when the details are known", () => {
    const profile = { full_name: "Asha Rao", phone: "", facts: [{ id: "f1", kind: "achievement", text: "Led checkout at Meesho" }] };
    const c = person(1, { how_we_know: "Worked together at Lumen" });
    for (const ch of ["linkedin", "email"] as const) {
      expect(gapsIn(buildReferralCheckIn(c, role, profile as never, ch).body)).toEqual([]);
      expect(gapsIn(buildReferralAsk(c, role, profile as never, ch).body)).toEqual([]);
    }
    expect(buildReferralCheckIn(c, role, profile as never, "email").subject).toBe("Senior PM at Swiggy: checking in");
  });
});
