import { PATH_LABEL, type Strength } from "@/lib/referrals";

const TONE: Record<Strength, string> = { 3: "tag-ok", 2: "tag-warn", 1: "" };

/** How warm a way in is, in words as well as colour. */
export function PathTag({ strength }: { strength: Strength | null }) {
  return strength === null ? <span className="tag">No one yet</span> : <span className={`tag ${TONE[strength]}`}>{PATH_LABEL[strength]}</span>;
}
