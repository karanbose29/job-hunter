import type { Fact } from "@/lib/profile";
import { groupExperience, sectionOf, type Section } from "@/lib/profile-display";

type F = Pick<Fact, "id" | "kind" | "text">;

/** A role heading (title, employer, dates) shown as one line, standing for the heading facts it came from. */
export type FactRow = { heading: { text: string; ids: string[] } | null; items: { id: string; text: string }[] };
export type FactBlock = { title: string; rows: FactRow[] };

const TITLES: Record<Section, string> = {
  summary: "Summary", experience: "Experience", education: "Education and certifications", skills: "Skills",
};
const ORDER: Section[] = ["summary", "experience", "education", "skills"];

/**
 * Facts laid out like the profile page, for choosing which to share: experience under its roles,
 * the rest under their section. Every fact appears exactly once, either as an item or in a heading.
 */
export function factBlocks(facts: F[]): FactBlock[] {
  const item = (f: F) => ({ id: f.id, text: f.text });
  return ORDER.flatMap((s): FactBlock[] => {
    const of = facts.filter((f) => sectionOf(f.kind) === s);
    if (of.length === 0) return [];
    if (s !== "experience") return [{ title: TITLES[s], rows: [{ heading: null, items: of.map(item) }] }];
    const rows = groupExperience(of).map((g): FactRow => {
      if (!g.head.length) return { heading: null, items: g.lines.map(item) };
      const r = g.role;
      const text = r ? [r.title, r.where, r.dates].filter(Boolean).join(" · ") : g.head.map((f) => f.text).join(" · ");
      return { heading: { text, ids: g.head.map((f) => f.id) }, items: g.lines.map(item) };
    });
    return [{ title: TITLES[s], rows }];
  });
}
