import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NO_RULES, RULE_SECTIONS, type ReaderRules, type RuleSection } from "@/lib/cv/parse";

/**
 * The rules an admin approved on /admin (Learning), for the CV reader. Read fresh each time a CV is
 * read: the tables are small, and with no cache a rule approved or turned off applies to the very
 * next upload on every server. If they cannot be read, the reader keeps its built-in rules.
 */
export async function loadReaderRules(supabase: Pick<SupabaseClient, "from">): Promise<ReaderRules> {
  try {
    const [h, s] = await Promise.all([
      supabase.from("parser_heading_aliases").select("alias_normalized, canonical_section").eq("is_active", true).limit(2000),
      supabase.from("skill_dictionary_rules").select("display_label, skill_normalized, rule_action").eq("is_active", true).limit(5000),
    ]);
    if (h.error || s.error) {
      console.error("[reader rules not read]", (h.error ?? s.error)!.message.slice(0, 200));
      return NO_RULES;
    }
    const headings: Record<string, RuleSection> = {};
    for (const r of (h.data ?? []) as { alias_normalized: string; canonical_section: string }[]) {
      if ((RULE_SECTIONS as readonly string[]).includes(r.canonical_section)) headings[r.alias_normalized] = r.canonical_section as RuleSection;
    }
    const skills = (s.data ?? []) as { display_label: string; skill_normalized: string; rule_action: string }[];
    return {
      headings,
      skills: {
        add: skills.filter((r) => r.rule_action === "add").map((r) => r.display_label),
        suppress: skills.filter((r) => r.rule_action === "suppress").map((r) => r.skill_normalized),
      },
    };
  } catch (e) {
    console.error("[reader rules not read]", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return NO_RULES;
  }
}
