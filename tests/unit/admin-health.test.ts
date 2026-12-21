import { describe, expect, it } from "vitest";
import { missingDbChanges, type AdminReads } from "@/lib/admin-health";

const ok: AdminReads = {
  accounts: { error: null, first: { user_id: "u", cv_used: 0, cv_bonus: 0, is_test: false } },
  summary: { error: null, data: { accounts: 1, paused: false } },
  log: { error: null },
  bank: { error: null },
};

describe("/admin warning when the database is behind", () => {
  it("says nothing when every part reads fine", () => {
    expect(missingDbChanges(ok)).toEqual([]);
  });
  it("says nothing when there are no accounts yet", () => {
    expect(missingDbChanges({ ...ok, accounts: { error: null, first: null } })).toEqual([]);
  });
  it("names every part when the admin controls and role title bank migrations are missing", () => {
    expect(missingDbChanges({
      accounts: { error: null, first: { user_id: "u", runs_used: 0 } },
      summary: { error: null, data: { accounts: 1 } },
      log: { error: { message: "function admin_list_log does not exist" } },
      bank: { error: { message: "function admin_list_role_titles does not exist" } },
    })).toEqual([
      "the pause switch (admin controls)",
      "free CV build counts (admin controls)",
      "marking test accounts (test accounts)",
      "recent changes (admin controls)",
      "role titles to review (role title bank)",
    ]);
  });
  it("names test accounts when that migration is missing", () => {
    expect(missingDbChanges({ ...ok, accounts: { error: null, first: { user_id: "u", cv_used: 0, cv_bonus: 0 } } })).toEqual(["marking test accounts (test accounts)"]);
  });
  it("names the bin when its migration is missing", () => {
    expect(missingDbChanges({ ...ok, bin: { error: { message: "function admin_list_bin does not exist" } } })).toEqual(["the bin (admin bin)"]);
  });
  it("names the totals when they fail to load", () => {
    expect(missingDbChanges({ ...ok, summary: { error: { message: "x" }, data: null } })).toEqual(["the totals at the top"]);
  });
});
