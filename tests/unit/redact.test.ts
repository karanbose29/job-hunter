import { describe, expect, it } from "vitest";
import { redact, redactPath } from "@/lib/redact";

describe("log redaction", () => {
  it("removes row contents, emails, ids, tokens, keys and query strings", () => {
    const msg = 'update job: new row violates check constraint "x". Failing row contains (5f0c2a8e-1111-4222-8333-944445555666, Priya, priya@example.com, secret CV text).';
    const out = redact(msg);
    expect(out).toBe('update job: new row violates check constraint "x". Failing row contains (redacted).');
    expect(redact("user priya@example.com failed")).toBe("user [email] failed");
    expect(redact("bad token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF_123")).toBe("bad token [token]");
    expect(redact("key sb_secret_abcDEF123 and re_AbC_123")).toBe("key [key] and [key]");
    expect(redact('duplicate key: Key (user_id, path)=(abc, abc/cv.pdf) already exists')).toBe("duplicate key: Key (redacted) already exists");
    expect(redact("x".repeat(1000))).toHaveLength(300);
  });

  it("keeps a path's shape without its ids or query", () => {
    expect(redactPath("/jobs/5f0c2a8e-1111-4222-8333-944445555666/documents/5f0c2a8e-1111-4222-8333-944445555667?format=docx")).toBe("/jobs/[id]/documents/[id]");
  });
});
