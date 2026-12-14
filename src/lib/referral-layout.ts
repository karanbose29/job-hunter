/**
 * Where each dot of the referral graph goes: a small force layout with no library. The same graph
 * always comes out the same way. You are fixed in the middle; companies sit on a ring around you,
 * those you know someone at closer in, with their people between you and them.
 */
export type LayoutNode = {
  kind: "you" | "company" | "contact";
  /** Half the node's width, in graph units. */
  r: number;
  /** For a contact, the index of their company's node. */
  company?: number;
  /** For a company, whether the candidate knows someone there. */
  known?: boolean;
};
export type Point = { x: number; y: number };

const NEAR = 210, FAR = 330;

/** Starting places: companies evenly around the ring, their people fanned out on the side facing you. */
function start(nodes: LayoutNode[], aspect: number): Point[] {
  const rings = [true, false].map((known) => nodes.flatMap((n, i) => (n.kind === "company" && !!n.known === known ? [i] : [])));
  const angle = new Map<number, number>();
  rings.forEach((ring, k) => ring.forEach((i, at) => angle.set(i, -Math.PI / 2 + ((at + k * 0.5) / ring.length) * 2 * Math.PI)));
  const seen = new Map<number, number>();
  return nodes.map((n, i) => {
    if (n.kind === "you") return { x: 0, y: 0 };
    if (n.kind === "company") { const a = angle.get(i)!, d = n.known ? NEAR : FAR; return { x: Math.cos(a) * d * aspect, y: Math.sin(a) * d }; }
    const nth = seen.get(n.company!) ?? 0;
    seen.set(n.company!, nth + 1);
    const a = angle.get(n.company!)! + (nth % 2 ? 1 : -1) * Math.ceil(nth / 2) * 0.12;
    return { x: Math.cos(a) * NEAR * 0.6 * aspect, y: Math.sin(a) * NEAR * 0.6 };
  });
}

/** Move every node a little, `ticks` times. Nodes in `pinned` stay where they are. */
export function relax(nodes: LayoutNode[], from: Point[], opts: { ticks: number; heat: number; aspect: number; pinned?: ReadonlySet<number> }): Point[] {
  const p = from.map((q) => ({ ...q }));
  const pull = (i: number, j: number, length: number, k: number, move: Point[]) => {
    const dx = p[j].x - p[i].x, dy = p[j].y - p[i].y, d = Math.hypot(dx, dy) || 1, f = ((d - length) / d) * k;
    move[i].x += dx * f; move[i].y += dy * f;
    move[j].x -= dx * f; move[j].y -= dy * f;
  };
  for (let t = 0; t < opts.ticks; t++) {
    const heat = opts.heat * (1 - t / opts.ticks);
    const move = p.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        // Two nodes in one spot part sideways, so they never divide by nothing.
        const dx = p[j].x - p[i].x || 0.01 * (j - i), dy = p[j].y - p[i].y, d = Math.hypot(dx, dy) || 0.01;
        const room = nodes[i].r + nodes[j].r + (nodes[i].kind === "contact" || nodes[j].kind === "contact" ? 10 : 34);
        const f = (900 / (d * d) + (d < room ? (room - d) * 0.4 : 0)) / d;
        move[i].x -= dx * f; move[i].y -= dy * f;
        move[j].x += dx * f; move[j].y += dy * f;
      }
      const n = nodes[i];
      if (n.kind === "contact") {
        pull(i, n.company!, nodes[n.company!].r + 46, 0.12, move);
        pull(i, 0, 120, 0.02, move);
      } else if (n.kind === "company") {
        const x = p[i].x / opts.aspect, d = Math.hypot(x, p[i].y) || 1, f = ((n.known ? NEAR : FAR) / d - 1) * 0.08;
        move[i].x += p[i].x * f; move[i].y += p[i].y * f;
      }
    }
    for (let i = 0; i < p.length; i++) {
      if (nodes[i].kind === "you" || opts.pinned?.has(i)) continue;
      const d = Math.hypot(move[i].x, move[i].y), most = 24; // no jumps
      const s = heat * (d > most ? most / d : 1);
      p[i].x += move[i].x * s; p[i].y += move[i].y * s;
    }
  }
  return p;
}

export const layoutGraph = (nodes: LayoutNode[], aspect = 1): Point[] => relax(nodes, start(nodes, aspect), { ticks: 260, heat: 1, aspect });

export type Label = { id: number; x: number; y: number; width: number; always?: boolean; /** Shown even over a dot: companies, which everything hangs on. */ overDots?: boolean };
/** Which labels fit without covering one another or a dot. Earlier ones win; `always` ones show regardless. */
export function labelsThatFit(labels: Label[], dots: (Point & { r: number })[] = [], height = 15): Set<number> {
  const placed: Label[] = [], shown = new Set<number>();
  for (const l of [...labels].sort((a, b) => Number(!!b.always) - Number(!!a.always))) {
    if (!l.always && placed.some((o) => Math.abs(o.x - l.x) < (o.width + l.width) / 2 + 4 && Math.abs(o.y - l.y) < height)) continue;
    // y is the baseline, so the middle of the words is a little above it.
    if (!l.always && !l.overDots && dots.some((d) => Math.abs(d.x - l.x) < d.r + l.width / 2 && Math.abs(d.y - (l.y - 4)) < d.r + 5)) continue;
    placed.push(l);
    shown.add(l.id);
  }
  return shown;
}
