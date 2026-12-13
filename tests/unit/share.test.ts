import { describe, expect, it } from "vitest";
import { afterSignIn, readShared } from "@/lib/share";

// Synthetic share wordings in the shapes apps commonly use; no real postings.
describe("Share to Job Hunter: reading what was shared", () => {
  it("reads 'job at Company: Title' with a link in the text", () => {
    expect(readShared({ text: "Check out this job at Acme Pay: Senior Product Manager\nhttps://www.example.com/jobs/view/123?ref=share" })).toEqual({
      title: "Senior Product Manager", company: "Acme Pay", source_url: "https://www.example.com/jobs/view/123?ref=share", description: "",
    });
  });

  it("reads 'Title job at Company in City' and 'Company is hiring a Title'", () => {
    expect(readShared({ text: "Product Manager job at Acme Pay in Bengaluru https://example.com/j/1" })).toMatchObject({ title: "Product Manager", company: "Acme Pay" });
    expect(readShared({ text: "Acme Pay is hiring a Program Manager https://example.com/j/2" })).toMatchObject({ title: "Program Manager", company: "Acme Pay" });
    expect(readShared({ title: "Data Analyst - Acme Pay - Pune", url: "https://example.com/j/3" })).toMatchObject({ title: "Data Analyst", company: "Acme Pay", source_url: "https://example.com/j/3" });
  });

  it("prefers the url field, and drops a trailing source name", () => {
    expect(readShared({ title: "Product Manager at Acme Pay on LinkedIn", text: "see https://example.com/other", url: "https://example.com/right" }))
      .toEqual({ title: "Product Manager", company: "Acme Pay", source_url: "https://example.com/right", description: "" });
  });

  it("leaves the company blank when it cannot be told, and ignores unsafe links", () => {
    expect(readShared({ text: "Great role for you https://user:pw@example.com/x" })).toEqual({ title: "Great role for you", company: "", source_url: "", description: "" });
    expect(readShared({ text: "javascript:alert(1)" }).source_url).toBe("");
    expect(readShared({})).toEqual({ title: "", company: "", source_url: "", description: "" });
  });

  it("keeps a long selection as the description and names the job from the page title", () => {
    const text = "Responsibilities - own the roadmap\n" + "Work with design at Example Corp and engineering. ".repeat(8);
    expect(readShared({ title: "(3) Product Manager | Acme Pay | LinkedIn", text, url: "https://example.com/j/4" }))
      .toEqual({ title: "Product Manager", company: "Acme Pay", source_url: "https://example.com/j/4", description: text.trim() });
    // A short selection still helps name the job, and with no title a long text is all there is to go on.
    expect(readShared({ title: "Careers", text: "Data Analyst at Acme Pay" })).toMatchObject({ title: "Data Analyst", company: "Acme Pay", description: "" });
    expect(readShared({ text: "Data Analyst at Acme Pay\n" + "x ".repeat(200) })).toMatchObject({ title: "Data Analyst", description: "" });
    expect(readShared({ title: "Job Application for Data Analyst at Acme Pay" })).toMatchObject({ title: "Data Analyst", company: "Acme Pay" });
  });

  it("returns to the share page only, after signing in", () => {
    expect(afterSignIn("/share?text=hi&url=https%3A%2F%2Fexample.com")).toBe("/share?text=hi&url=https%3A%2F%2Fexample.com");
    expect(afterSignIn("/share")).toBe("/share");
    expect(afterSignIn("/share?url=https://example.com/j/1")).toBe("/share?url=https://example.com/j/1");
    for (const bad of ["https://evil.example/share", "//evil.example", "/share/../account", "/sharex", "/track", "\\share", "/share?x=1\nLocation: evil", 5, null]) {
      expect(afterSignIn(bad)).toBeNull();
    }
  });
});
