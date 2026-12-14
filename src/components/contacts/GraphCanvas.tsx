"use client";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { labelsThatFit, layoutGraph, relax, type LayoutNode, type Point } from "@/lib/referral-layout";
import type { CompanyPath, GraphContact } from "@/lib/referrals";

export type Selection = { kind: "company"; key: string } | { kind: "contact"; id: string } | null;

/** More than this and the picture says nothing; the list beside it has everyone. */
const PEOPLE_MAX = 180;
const peopleEach = (width: number) => (width < 600 ? 4 : 10);
const companiesFor = (width: number) => (width < 600 ? 12 : 36);

type Node = LayoutNode & { id: string; label: string; path?: CompanyPath; contact?: GraphContact };
type View = { x: number; y: number; k: number };

function buildNodes(paths: CompanyPath[], width: number): { nodes: Node[]; companies: number; people: number } {
  const shown = paths.slice(0, companiesFor(width));
  const nodes: Node[] = [{ id: "you", kind: "you", r: 24, label: "You" }];
  for (const path of shown) nodes.push({ id: path.key, kind: "company", r: Math.min(30, 12 + 4 * Math.sqrt(path.roles.length)), label: path.name, known: path.best !== null, path });
  let people = 0;
  shown.forEach((path, i) => {
    for (const contact of path.contacts.slice(0, Math.min(peopleEach(width), PEOPLE_MAX - people))) {
      nodes.push({ id: contact.id, kind: "contact", r: 8, label: contact.name, company: i + 1, contact });
      people++;
    }
  });
  return { nodes, companies: shown.length, people };
}

const clampZoom = (k: number) => Math.min(4, Math.max(0.2, k));
const short = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s);

/**
 * You, the companies you are looking at, and the people you know there. Drag to move around or to
 * move a dot; pinch, the buttons, or Ctrl/⌘ and scroll to zoom. It is a picture of the list beside
 * it, which has the same people and works from the keyboard.
 */
export default function GraphCanvas({ paths, selected, onSelect }: { paths: CompanyPath[]; selected: Selection; onSelect: (s: Selection) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className="graph">
      {/* Laid out again when the companies change or the space turns from narrow to wide, not on every resize. */}
      {size && size.w > 0 && <Scene key={`${size.w < 600}|${paths.map((p) => p.key).join("|")}`} size={size} paths={paths} selected={selected} onSelect={onSelect} />}
    </div>
  );
}

function Scene({ size, paths, selected, onSelect }: {
  size: { w: number; h: number }; paths: CompanyPath[]; selected: Selection; onSelect: (s: Selection) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [aspect] = useState(() => Math.min(1.7, Math.max(0.75, size.w / size.h)));
  const { nodes, companies, people } = useMemo(() => buildNodes(paths, size.w), [paths, size.w]);
  const [points, setPoints] = useState<Point[]>(() => layoutGraph(nodes, aspect));
  const [pinned, setPinned] = useState<ReadonlySet<number>>(new Set());
  const [moved, setMoved] = useState<View | null>(null); // null: everything fitted to the space
  const [hover, setHover] = useState<number | null>(null);
  const touches = useRef(new Map<number, Point>());
  const gesture = useRef<{ node: number | null; from: Point; view: View; far: boolean; pinch?: { gap: number; mid: Point } } | null>(null);

  const fitted = useMemo((): View => {
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    const [l, r, t, b] = [Math.min(...xs) - 60, Math.max(...xs) + 60, Math.min(...ys) - 45, Math.max(...ys) + 55];
    const k = Math.min(1.5, size.w / (r - l), size.h / (b - t));
    return { k, x: size.w / 2 - ((l + r) / 2) * k, y: size.h / 2 - ((t + b) / 2) * k };
  }, [points, size]);
  const view = moved ?? fitted;

  const zoomAt = (at: Point, by: number) => {
    const k = clampZoom(view.k * by);
    setMoved({ k, x: at.x - ((at.x - view.x) / view.k) * k, y: at.y - ((at.y - view.y) / view.k) * k });
  };
  const place = (e: { clientX: number; clientY: number }): Point => {
    const box = svg.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  // Added by hand because React listens for the wheel passively, and a pinch would zoom the page.
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return; // plain scrolling still moves the page
    e.preventDefault();
    zoomAt(place(e), Math.exp(-e.deltaY * 0.01));
  });
  useEffect(() => {
    const el = svg.current!;
    const listen = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", listen, { passive: false });
    return () => el.removeEventListener("wheel", listen);
  }, []);

  const pinchOf = () => {
    const [a, b] = [...touches.current.values()];
    return { gap: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  function down(e: ReactPointerEvent<SVGElement>) {
    if (e.button !== 0) return;
    svg.current!.setPointerCapture(e.pointerId);
    const at = place(e);
    touches.current.set(e.pointerId, at);
    const hit = (e.target as Element).closest("[data-n]")?.getAttribute("data-n");
    gesture.current = { node: hit ? Number(hit) : null, from: at, view, far: false };
    if (touches.current.size === 2) gesture.current = { node: null, from: at, view, far: true, pinch: pinchOf() };
  }
  function move(e: ReactPointerEvent<SVGElement>) {
    const g = gesture.current;
    if (!g || !touches.current.has(e.pointerId)) return;
    const at = place(e);
    touches.current.set(e.pointerId, at);
    if (g.pinch && touches.current.size === 2) {
      const now = pinchOf(), k = clampZoom(g.view.k * (now.gap / g.pinch.gap));
      setMoved({ k, x: now.mid.x - ((g.pinch.mid.x - g.view.x) / g.view.k) * k, y: now.mid.y - ((g.pinch.mid.y - g.view.y) / g.view.k) * k });
      return;
    }
    if (g.pinch) return; // one finger left of two
    if (!g.far && Math.hypot(at.x - g.from.x, at.y - g.from.y) < 5) return;
    g.far = true;
    const node = g.node;
    if (node === null || node === 0) { setMoved({ ...g.view, x: g.view.x + at.x - g.from.x, y: g.view.y + at.y - g.from.y }); return; }
    // The dot follows the pointer and stays where it is put; its neighbours make room.
    setMoved((m) => m ?? g.view);
    const held = new Set(pinned).add(node);
    setPinned(held);
    setPoints((ps) => relax(nodes, ps.map((p, i) => (i === node ? { x: (at.x - g.view.x) / g.view.k, y: (at.y - g.view.y) / g.view.k } : p)), { ticks: 3, heat: 0.5, aspect, pinned: held }));
  }
  function up(e: ReactPointerEvent<SVGElement>) {
    touches.current.delete(e.pointerId);
    const g = gesture.current;
    if (touches.current.size > 0) return;
    gesture.current = null;
    if (!g || g.far || e.type === "pointercancel") return;
    const n = g.node === null ? null : nodes[g.node];
    onSelect(!n || n.kind === "you" ? null : n.kind === "company" ? { kind: "company", key: n.id } : { kind: "contact", id: n.id });
  }

  const picked = selected ? nodes.findIndex((n) => (selected.kind === "company" ? n.kind === "company" && n.id === selected.key : n.kind === "contact" && n.id === selected.id)) : -1;
  const focus = hover ?? (picked > 0 ? picked : null);
  const near = (i: number) => {
    if (focus === null || i === 0 || i === focus) return true;
    const f = nodes[focus], n = nodes[i];
    return f.kind === "contact" ? f.company === i : f.kind === "company" ? n.company === focus : true;
  };
  const px = (p: Point) => ({ x: p.x * view.k + view.x, y: p.y * view.k + view.y });
  // Dots shrink less than the distances between them, so they can still be tapped when zoomed out.
  const grow = Math.max(0.75, Math.min(1.6, view.k));
  const at = points.map(px);
  const below = (i: number) => nodes[i].r * grow + 13;
  const labels = labelsThatFit(nodes.flatMap((n, i) => (n.kind === "you" ? [] : [{ id: i, x: at[i].x, y: at[i].y + below(i), width: short(n.label).length * 6.6, always: i === focus, overDots: n.kind === "company" }])), nodes.map((n, i) => ({ ...at[i], r: n.r * grow })));
  const everyone = paths.reduce((n, p) => n + p.contacts.length, 0);
  const partial = companies < paths.length || people < everyone;

  return (
    <>
      {/* Handlers are here, not on the shapes: once a press is captured, its moves and release go to this element. */}
      <svg ref={svg} width={size.w} height={size.h} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="img" aria-label={`Graph of ${paths.length} ${paths.length === 1 ? "company" : "companies"} and the people you know there. The list on this page has the same people.`}>
      <g onPointerOver={(e) => { const n = e.pointerType === "mouse" && (e.target as Element).closest("[data-n]")?.getAttribute("data-n"); setHover(n ? Number(n) : null); }} onPointerOut={() => setHover(null)}>
        <g className="graph-lines">
          {nodes.map((n, i) => n.kind === "contact" && (
            <g key={n.id} opacity={near(i) ? 1 : 0.2} className={`graph-s${n.contact!.strength}`}>
              <line x1={at[0].x} y1={at[0].y} x2={at[i].x} y2={at[i].y} />
              <line x1={at[i].x} y1={at[i].y} x2={at[n.company!].x} y2={at[n.company!].y} />
            </g>
          ))}
        </g>
        {nodes.map((n, i) => {
          const r = n.r * grow;
          return (
            <g key={n.id} data-n={i} transform={`translate(${at[i].x} ${at[i].y})`} opacity={near(i) ? 1 : 0.25} className={`graph-node graph-${n.kind}${n.contact ? ` graph-s${n.contact.strength}` : ""}${n.kind === "company" && !n.known ? " graph-unknown" : ""}${i === picked ? " graph-picked" : ""}`}>
              <title>{n.path ? `${n.label}: ${n.path.roles.length} ${n.path.roles.length === 1 ? "role" : "roles"}, ${n.path.contacts.length} you know` : n.label}</title>
              <circle r={Math.max(r, 16)} fill="transparent" stroke="none" />
              {n.kind === "company" ? <rect x={-r} y={-r} width={2 * r} height={2 * r} rx={6} /> : <circle r={r} />}
              {n.kind === "you" && <text dy="0.35em">You</text>}
              {n.kind === "company" && <text dy="0.35em">{n.path!.roles.length}</text>}
            </g>
          );
        })}
      </g>
        {/* Names last, so no dot covers one. */}
        {nodes.map((n, i) => labels.has(i) && <text key={n.id} className="graph-label" x={at[i].x} y={at[i].y + below(i)} opacity={near(i) ? 1 : 0.25}>{short(n.label)}</text>)}
      </svg>
      <div className="graph-zoom" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom out" onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1 / 1.4)}>−</button>
        <button type="button" aria-label="Zoom in" onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1.4)}>+</button>
        <button type="button" onClick={() => setMoved(null)}>Fit</button>
      </div>
      {partial && <p className="graph-note">Showing {companies} of {paths.length} companies, {people} of {everyone} people</p>}
    </>
  );
}
