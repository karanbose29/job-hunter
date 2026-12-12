/** Forwarded job-alert emails: all fixtures are synthetic (made-up companies, ids and addresses). */
import { describe, expect, it } from "vitest";
import {
  aliasFor, extractJobs, gmailVerification, isGmailForwardingConfirmation, jobLink, jobSender, normalizeInbound,
  type InboundEmail,
} from "@/lib/sources/inbound-email";
import { gmailFilterXml } from "@/lib/services/inbound-email";

const ALIAS = "jh_0a1b2c3d4e";
const TO = `${ALIAS}@inbound.job-hunter.tech`;
const email = (over: Partial<InboundEmail>): InboundEmail => ({
  recipients: [TO], from: "jobalerts-noreply@linkedin.com", subject: "", html: "", text: "", messageId: "m1", ...over,
});

const LINKEDIN = `
<table>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc%3D%3D&amp;refId=xyz&amp;lipi=urn%3Ali&amp;midToken=AQ1"><img src="https://media.example/logo1.png" alt=""></a></td>
      <td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc%3D%3D&amp;refId=xyz">Senior Data Analyst</a>
          <p>Acme Analytics &middot; Bengaluru, Karnataka, India (Hybrid)</p></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4098765432/?trk=eml-jymbii">Product Analyst</a>
          <p>Orbit Retail · India (Remote)</p></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=dup">View job</a></td></tr>
</table>
<p><a href="https://www.linkedin.com/comm/jobs/search?keywords=data%20analyst">See all jobs</a></p>
<p><a href="https://www.linkedin.com/comm/psettings/email-unsubscribe?lipi=x&amp;midToken=y">Unsubscribe</a>
   <a href="https://www.linkedin.com/help/linkedin/answer/67">Help</a>
   <a href="https://www.linkedin.com/comm/in/someone-made-up">Your profile</a>
   <a href="https://twitter.com/linkedin">Twitter</a></p>`;

const NAUKRI = `
<div><a href="https://click.naukri.com/r?u=https%3A%2F%2Fwww.naukri.com%2Fjob-listings-backend-engineer-zeta-labs-pune-3-to-6-years-101224500123%3Fsrc%3Djobalert%26sid%3D99">Backend Engineer</a>
  <div>Zeta Labs</div><div>3-6 Yrs · Pune</div></div>
<div><a href="https://www.naukri.com/job-listings-qa-lead-nimbus-soft-hyderabad-5-to-8-years-101224500777?src=jobalert">QA Lead</a>
  <div>Nimbus Soft · Hyderabad</div></div>
<div><a href="https://www.naukri.com/job-listings-qa-lead-nimbus-soft-hyderabad-5-to-8-years-101224500777?src=other">Apply</a></div>
<p><a href="https://www.naukri.com/mnjuser/profile">Update profile</a> <a href="https://www.naukri.com/unsubscribe?x=1">Unsubscribe</a></p>`;

describe("reading a webhook body", () => {
  it("reads a Brevo Inbound Parse body", () => {
    const [e] = normalizeInbound({ items: [{
      MessageId: "<abc@mail.example>", From: { Name: "LinkedIn", Address: "JobAlerts-NoReply@LinkedIn.com" },
      To: [{ Address: "candidate@gmail.example" }], Recipients: [TO], Subject: "New jobs", RawHtmlBody: "<p>x</p>", RawTextBody: "x",
    }] });
    expect(e).toMatchObject({ from: "jobalerts-noreply@linkedin.com", messageId: "abc@mail.example", subject: "New jobs", html: "<p>x</p>" });
    expect(aliasFor(e)).toBe(ALIAS);
  });

  it("reads a Resend email.received body, which carries no email body", () => {
    const [e] = normalizeInbound({ type: "email.received", data: {
      email_id: "56761188-7520-42d8-8898-ff6fc54ce618", from: "LinkedIn <jobalerts-noreply@linkedin.com>",
      to: ["candidate@gmail.example"], received_for: [TO], message_id: "<m-2@mail.example>", subject: "Jobs",
    } });
    expect(e).toMatchObject({ messageId: "m-2@mail.example", resendEmailId: "56761188-7520-42d8-8898-ff6fc54ce618", html: "" });
    expect(aliasFor(e)).toBe(ALIAS);
  });

  it("gives an email with no Message-ID a stable id, and ignores emails to other addresses", () => {
    const a = normalizeInbound({ to: TO, from: "x@linkedin.com", subject: "s", html: "<p>same</p>" })[0];
    const b = normalizeInbound({ to: TO, from: "x@linkedin.com", subject: "s", html: "<p>same</p>" })[0];
    expect(a.messageId).toMatch(/^sha256:/);
    expect(a.messageId).toBe(b.messageId);
    expect(aliasFor(email({ recipients: ["someone@job-hunter.tech", "jh_0a1b2c3d4e@inbound.job-hunter.tech.evil.example"] }))).toBeNull();
    expect(normalizeInbound("nonsense")).toEqual([]);
  });
});

describe("Gmail forwarding confirmation", () => {
  const confirm = email({
    from: "forwarding-noreply@google.com",
    subject: "(#987654321) Gmail Forwarding Confirmation - Receive Mail from candidate@gmail.example",
    text: `candidate@gmail.example has requested to automatically forward mail to your email address ${TO}.\n\nConfirmation code: 987654321\n\nTo allow candidate@gmail.example to automatically forward mail to your address, please click the link below to confirm the request:\n\nhttps://mail-settings.google.com/mail/vf-%5BANGjdJ_made-up%5D-AbC123xyz.\n\nIf you click the link and it appears to be broken, please copy and paste it into a new browser window.`,
  });

  it("finds the 9-digit code and Google's confirmation link", () => {
    expect(isGmailForwardingConfirmation(confirm)).toBe(true);
    expect(gmailVerification(confirm)).toEqual({ code: "987654321", url: "https://mail-settings.google.com/mail/vf-%5BANGjdJ_made-up%5D-AbC123xyz" });
  });

  it("reads the code from the subject and the link from HTML when there is no text part", () => {
    const html = email({ ...confirm, text: "", html: `<p>Code below.</p><a href="https://mail-settings.google.com/mail/vf-abc?x=1&amp;y=2">confirm</a>` });
    expect(gmailVerification(html)).toEqual({ code: "987654321", url: "https://mail-settings.google.com/mail/vf-abc?x=1&y=2" });
  });

  it("never takes a link to any other site", () => {
    const fake = email({ ...confirm, text: "Confirmation code: 111222333 https://mail-settings.google.com.evil.example/mail/x https://evil.example/mail-settings.google.com/mail/" });
    expect(gmailVerification(fake)).toEqual({ code: "111222333", url: null });
  });
});

describe("which emails are job alerts", () => {
  it("accepts job portals and applicant systems, and subdomains of them", () => {
    expect(jobSender(email({ from: "jobalerts-noreply@linkedin.com" }))).toBe("jobalerts-noreply@linkedin.com");
    expect(jobSender(email({ from: "alerts@mail.naukri.com" }))).toBe("alerts@mail.naukri.com");
    expect(jobSender(email({ from: "no-reply@greenhouse.io" }))).toBe("no-reply@greenhouse.io");
  });

  it("finds the original sender of an email forwarded by hand", () => {
    const fwd = email({ from: "candidate@gmail.example", text: "---------- Forwarded message ---------\nFrom: LinkedIn <jobalerts-noreply@linkedin.com>\nDate: Fri\nSubject: jobs" });
    expect(jobSender(fwd)).toBe("jobalerts-noreply@linkedin.com");
  });

  it("rejects other senders, even with job links inside, and look-alike domains", () => {
    expect(jobSender(email({ from: "deals@shop.example", html: LINKEDIN }))).toBeNull();
    expect(jobSender(email({ from: "jobs@linkedin.com.evil.example" }))).toBeNull();
    expect(jobSender(email({ from: "jobs@notlinkedin.com" }))).toBeNull();
  });
});

describe("job links", () => {
  it("keeps only job pages, with tracking removed", () => {
    expect(jobLink("https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=a&refId=b")).toEqual({ external_id: "linkedin:4012345678", url: "https://www.linkedin.com/jobs/view/4012345678/" });
    expect(jobLink("https://job-boards.greenhouse.io/acmeco/jobs/7012345?gh_src=x")).toMatchObject({ external_id: "greenhouse:acmeco:7012345", url: "https://job-boards.greenhouse.io/acmeco/jobs/7012345" });
    expect(jobLink("https://jobs.lever.co/acme/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b/apply?lever-source=x")).toMatchObject({ url: "https://jobs.lever.co/acme/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b" });
    expect(jobLink("https://www.instahyre.com/job-312345-data-engineer-at-made-up-co-bangalore/?utm_source=x")).toMatchObject({ external_id: "instahyre:312345", url: "https://www.instahyre.com/job-312345-data-engineer-at-made-up-co-bangalore/" });
  });

  it("follows a redirect that carries its destination, and rejects everything else", () => {
    expect(jobLink("https://click.example/r?url=https%3A%2F%2Fwww.linkedin.com%2Fjobs%2Fview%2F4012345678%2F")?.external_id).toBe("linkedin:4012345678");
    for (const u of [
      "https://www.linkedin.com/comm/psettings/email-unsubscribe?x=1", "https://www.linkedin.com/in/someone",
      "https://www.linkedin.com/jobs/search?keywords=x", "https://www.naukri.com/mnjuser/profile",
      "https://linkedin.com.evil.example/jobs/view/4012345678/", "javascript:alert(1)", "not a url",
    ]) expect(jobLink(u)).toBeNull();
  });
});

describe("extracting jobs from alerts", () => {
  it("reads a LinkedIn alert: titles, companies and places, each job once, no footer links", () => {
    expect(extractJobs(email({ html: LINKEDIN }))).toEqual([
      { external_id: "linkedin:4012345678", title: "Senior Data Analyst", company: "Acme Analytics", location: "Bengaluru, Karnataka, India", workplace: "hybrid", url: "https://www.linkedin.com/jobs/view/4012345678/", summary: "" },
      { external_id: "linkedin:4098765432", title: "Product Analyst", company: "Orbit Retail", location: "India", workplace: "remote", url: "https://www.linkedin.com/jobs/view/4098765432/", summary: "" },
    ]);
  });

  it("reads a Naukri alert, unwrapping its click-tracking link", () => {
    const jobs = extractJobs(email({ from: "info@naukri.com", html: NAUKRI }));
    expect(jobs.map((j) => [j.external_id, j.title, j.company, j.url])).toEqual([
      ["naukri:101224500123", "Backend Engineer", "Zeta Labs", "https://www.naukri.com/job-listings-backend-engineer-zeta-labs-pune-3-to-6-years-101224500123"],
      ["naukri:101224500777", "QA Lead", "Nimbus Soft", "https://www.naukri.com/job-listings-qa-lead-nimbus-soft-hyderabad-5-to-8-years-101224500777"],
    ]);
    expect(jobs[1].location).toBe("Hyderabad");
  });

  it("reads a plain-text alert, and names the company from an applicant-system link", () => {
    const text = "New jobs for you\n\nPlatform Engineer\nhttps://jobs.lever.co/made-up-co/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b?lever-origin=x\n\nManage alerts: https://jobs.lever.co/settings";
    expect(extractJobs(email({ from: "no-reply@lever.co", text }))).toEqual([{
      external_id: "lever:made-up-co:0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b", title: "Platform Engineer", company: "Made Up Co",
      location: null, workplace: null, url: "https://jobs.lever.co/made-up-co/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b", summary: "",
    }]);
  });

  it("skips a job link that has no title, and stops at 100 jobs", () => {
    expect(extractJobs(email({ html: `<a href="https://www.linkedin.com/jobs/view/4012345678/">View job</a>` }))).toEqual([]);
    const many = Array.from({ length: 150 }, (_, i) => `<a href="https://www.linkedin.com/jobs/view/${4000000000 + i}/">Analyst ${i}</a>`).join("<br>");
    expect(extractJobs(email({ html: many }))).toHaveLength(100);
  });
});

describe("Gmail filter file", () => {
  it("forwards the listed senders to the candidate's address, escaped", () => {
    const xml = gmailFilterXml(TO, ["a@linkedin.com", "b@naukri.com"], new Date("2026-12-13T10:00:00Z"));
    expect(xml).toContain(`<apps:property name='from' value='a@linkedin.com OR b@naukri.com'/>`);
    expect(xml).toContain(`<apps:property name='forwardTo' value='${TO}'/>`);
    expect(xml).toContain("<updated>2026-12-13T10:00:00Z</updated>");
    expect(gmailFilterXml("x'><evil@e.example", [])).toContain("x&apos;&gt;&lt;evil@e.example");
  });
});
