"use client";

import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import type { Floor } from "shared-protocol/map";
import { useOfficeFloor } from "@/lib/officeFloor";
import { TILE_SIZE } from "web-shared/lib/types";
import { faceTone } from "web-shared/components/ui/Face";
import { TALK_REACH } from "@/lib/radar";
import type { Vec } from "@/lib/Navigation";

/** Where the dots come from: the room's word (lib/radar), or a made-up floor on a design page. */
export interface RadarSource {
  step(now: number): ReadonlyMap<string, Readonly<Vec>>;
  me(): Vec | null;
  /** Waves and pokes of the last few seconds, anyone's: played over the dots. */
  gestures(): readonly RadarGesture[];
}

/** A wave or a poke, from someone to someone, when it was sent (Date.now()). */
export interface RadarGesture {
  from: string;
  to: string;
  kind: "wave" | "poke";
  at: number;
}

export interface RadarPerson {
  id: string;
  name: string;
  status: string;
}

/** Screen pixels a floor tile takes: near enough that someone coming over is seen coming, far enough to see most of the office. */
const TILE = 7;
const SCALE = TILE / TILE_SIZE;
/** Dots, in screen pixels. */
const DOT = 4.5;
const ME = 5.5;
/** How long someone stays within reach before they count as with you: passing by asks nothing. */
const DWELL_MS = 700;
/**
 * How long someone who came over counts as with you: past that, sitting
 * beside you (a sofa, a table), they're simply there and the window stops
 * offering them. Someone already in reach as the window opens never counts.
 */
const WITH_MS = 20_000;
/** How long a wave or a poke plays over the dots. */
export const GESTURE_MS = 2400;
const EMOJI_FONT = `"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
/** A dot this near the pointer is the one it's on. */
const HIT = 10;
/** Someone heading your way from within this far gets their name, for a while after: you see who's coming. */
const COMING = 12 * TILE_SIZE;
const COMING_NAMED_MS = 2500;

/**
 * The floor plan, drawn the way a plan is: on plain ground, each wall a single
 * line along its middle, and what people sit and stand round (desks, tables,
 * sofas) a fainter outline. The floor's walls are a tile or two thick (a wall's
 * face takes two), so they're thinned to one tile first, and each wall tile
 * joined to the next; corners come out cut on the diagonal.
 */
const plans = new WeakMap<Floor, Plan>();
type Plan = { w: number; h: number; lines: Array<[number, number, number, number]>; furniture: Array<[number, number, number, number]> };
/** Each floor's plan, worked out once: Campus, or the office's own (officeFloor). */
function planOf(floor: Floor): Plan {
  let plan = plans.get(floor);
  if (!plan) plans.set(floor, (plan = makePlan(floor)));
  return plan;
}

function makePlan(FLOOR: Floor): Plan {
  const [w, h] = FLOOR.shell.size;
  const wall = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = FLOOR.shell.rows[y] ?? "";
    for (let x = 0; x < w; x++) if (FLOOR.shell.legend[row[x] ?? " "]?.kind === "wall") wall[y * w + x] = 1;
  }
  const lines = wallLines(thin(wall, w, h), w, h);
  // The desks and tables people gather round, by what you can't walk through of them; no seats.
  const furniture: Array<[number, number, number, number]> = [];
  for (const piece of FLOOR.pieces) {
    if (!/desk|table/.test(piece.item)) continue;
    for (const [x, y, fw, fh] of FLOOR.colliders[piece.item] ?? []) furniture.push([piece.x + x, piece.y + y, fw, fh]);
  }
  return { w, h, lines, furniture };
}

/** Thins walls to one tile wide, keeping them joined (Zhang and Suen's thinning). */
function thin(cells: Uint8Array, w: number, h: number): Uint8Array {
  const grid = cells.slice();
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : grid[y * w + x]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const pass of [0, 1]) {
      const drop: number[] = [];
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          if (!grid[y * w + x]) continue;
          // The eight round it, clockwise from above.
          const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
          const filled = p.reduce((sum, one) => sum + one, 0);
          if (filled < 2 || filled > 6) continue;
          let turns = 0;
          for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) turns++;
          if (turns !== 1) continue;
          const [n, , e, , s, , west] = p;
          if (pass === 0 ? n * e * s || e * s * west : n * e * west || n * s * west) continue;
          drop.push(y * w + x);
        }
      for (const i of drop) grid[i] = 0;
      if (drop.length) changed = true;
    }
  }
  return grid;
}

/** Each thinned wall tile joined to the next, as lines from middle to middle; a corner thinning stepped across is cut on the diagonal. */
function wallLines(grid: Uint8Array, w: number, h: number): Array<[number, number, number, number]> {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && grid[y * w + x] === 1;
  const lines: Array<[number, number, number, number]> = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (at(x + 1, y)) lines.push([x, y, x + 1, y]);
      if (at(x, y + 1)) lines.push([x, y, x, y + 1]);
      if (at(x + 1, y + 1) && !at(x + 1, y) && !at(x, y + 1)) lines.push([x, y, x + 1, y + 1]);
      if (at(x - 1, y + 1) && !at(x - 1, y) && !at(x, y + 1)) lines.push([x, y, x - 1, y + 1]);
    }
  return lines;
}

interface Colors {
  ground: string;
  wall: string;
  thing: string;
  ink: string;
  halo: string;
  ok: string;
  okSoft: string;
  okLine: string;
  /** Your reach's ring, with no one in it. */
  reach: string;
  font: string;
}

function readColors(el: HTMLElement): Colors {
  const style = getComputedStyle(el);
  const v = (name: string) => style.getPropertyValue(name).trim();
  const ink = v("--ui-foreground");
  const ground = v("--ui-card");
  const ok = v("--ui-ok");
  const mix = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
  return {
    ground,
    wall: mix(ink, 34, ground),
    thing: mix(ink, 17, ground),
    ink,
    halo: ground,
    ok,
    okSoft: mix(ok, 10, "transparent"),
    okLine: mix(ok, 70, "transparent"),
    reach: mix(ink, 30, "transparent"),
    font: style.fontFamily,
  };
}

/** The plan drawn once, at the screen's density, for each frame to copy from: transparent, over the plain ground. */
function paintPlan(doc: Document, colors: Colors, dpr: number, PLAN: Plan): HTMLCanvasElement {
  const canvas = doc.createElement("canvas");
  const unit = TILE * dpr;
  canvas.width = Math.ceil(PLAN.w * unit);
  canvas.height = Math.ceil(PLAN.h * unit);
  const ctx = canvas.getContext("2d")!;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // What people sit round, under the walls: a hairline round each.
  const k = SCALE * dpr;
  ctx.strokeStyle = colors.thing;
  ctx.lineWidth = dpr;
  for (const [x, y, w, h] of PLAN.furniture) {
    ctx.beginPath();
    ctx.roundRect(Math.round(x * k) + dpr / 2, Math.round(y * k) + dpr / 2, Math.max(Math.round(w * k) - dpr, 2 * dpr), Math.max(Math.round(h * k) - dpr, 2 * dpr), dpr);
    ctx.stroke();
  }
  // The walls, through the middle of their tiles.
  ctx.strokeStyle = colors.wall;
  ctx.lineWidth = 1.25 * dpr;
  ctx.beginPath();
  const mid = (n: number) => (n + 0.5) * unit;
  for (const [x1, y1, x2, y2] of PLAN.lines) {
    ctx.moveTo(mid(x1), mid(y1));
    ctx.lineTo(mid(x2), mid(y2));
  }
  ctx.stroke();
  return canvas;
}

/**
 * The office from above, around you: its rooms and walls, everyone a dot in
 * their own colour, and you in the middle with the reach you can talk across
 * drawn round you. Someone coming over is seen coming; whoever's within reach
 * a moment counts as with you (`onNear`). Drawn on the frames of the window
 * it's in, so it keeps going while the page's tab is hidden.
 */
export function RadarMap({
  source,
  selfId,
  people,
  marked,
  selected,
  cover = 0,
  onSelect,
  onNear,
}: {
  source: RadarSource;
  selfId: string | null;
  people: ReadonlyMap<string, RadarPerson>;
  /** Someone the window is about right now (asking to talk, waving): their name stays up. */
  marked?: string | null;
  selected: string | null;
  /** How much of the map's foot is covered (the tray): the view centres in what's left. */
  cover?: number;
  onSelect: (id: string | null) => void;
  onNear: (id: string | null) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // The floor's plan: drawn again from the start when an admin publishes a new layout.
  const floor = useOfficeFloor();
  // What the frames read, kept current without starting the loop again.
  const live = useRef({ people, marked, selected, cover, onSelect, onNear, selfId, source });
  useEffect(() => {
    live.current = { people, marked, selected, cover, onSelect, onNear, selfId, source };
  });

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const doc = canvas.ownerDocument;
    const view = doc.defaultView!;
    const ctx = canvas.getContext("2d")!;
    let colors = readColors(canvas);
    let dpr = view.devicePixelRatio || 1;
    // The plan's drawn once and copied from; a graphics reset (the GPU starting over) wipes it, so it's drawn again after one.
    let replan = false;
    const lost = () => (replan = true);
    let plan = paintPlan(doc, colors, dpr, planOf(floor));
    plan.addEventListener("contextrestored", lost);
    canvas.addEventListener("contextrestored", lost);
    let width = 0;
    let height = 0;
    let camera: Vec | null = null;
    let lift = 0;
    let hover: string | null = null;
    const shown = new Map<string, Vec>();
    const within = new Map<string, number>();
    // Who's been seen out of your reach since, and when each who then came into it counted as with you.
    const outside = new Set<string>();
    const arrived = new Map<string, number>();
    // How far each was, a moment ago, and till when they're named for coming your way.
    const coming = new Map<string, { away: number; at: number; until: number }>();
    let near: string | null = null;
    let frame = 0;
    // What the canvas shows now, and whether it has to be drawn again whatever it shows (resized, restyled, replanned).
    let painted = "";
    let dirty = true;

    const size = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const ratio = view.devicePixelRatio || 1;
      if (ratio !== dpr) {
        dpr = ratio;
        replan = true;
      }
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      dirty = true;
    };
    size();
    const resize = new view.ResizeObserver(size);
    resize.observe(canvas);
    // The theme changing (light, dark) repaints the plan in it.
    const theme = new view.MutationObserver(() => {
      colors = readColors(canvas);
      replan = true;
      dirty = true;
    });
    theme.observe(doc.documentElement, { attributes: true, attributeFilter: ["class"] });

    const label = (text: string, x: number, y: number, strong: boolean) => {
      ctx.font = `${strong ? 600 : 500} 11px ${colors.font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.lineJoin = "round";
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.halo;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = colors.ink;
      ctx.fillText(text, x, y);
    };

    const draw = (now: number) => {
      frame = view.requestAnimationFrame(draw);
      const { people, marked, selected, cover, selfId, source, onNear } = live.current;
      // The window's styles are still coming (a new window links the page's again): nothing to draw in yet.
      if (!colors.ground) {
        colors = readColors(canvas);
        if (!colors.ground) return;
        replan = true;
      }
      // Lost and not back yet: drawn again once it is (if the event for that doesn't come, this does).
      if (plan.getContext("2d")?.isContextLost?.()) replan = true;
      else if (replan) {
        replan = false;
        plan = paintPlan(doc, colors, dpr, planOf(floor));
        plan.addEventListener("contextrestored", lost);
        dirty = true;
      }
      const dots = source.step(now);
      const me = source.me();
      if (!me || !width) return;
      // The view follows you, easing after a walk rather than jumping with it.
      camera = camera ? { x: camera.x + (me.x - camera.x) * 0.18, y: camera.y + (me.y - camera.y) * 0.18 } : { ...me };
      // A tray along the foot lifts the view, so you and whoever it's about stay in sight above it.
      lift += (cover / 2 - lift) * 0.16;
      const ox = width / 2 - camera.x * SCALE;
      const oy = height / 2 - lift - camera.y * SCALE;

      // Who's come over: into your reach from out of it, a moment ago or more, and not long since.
      let nearest: string | null = null;
      let nearestAway = Infinity;
      let anyone = false;
      for (const [id, at] of dots) {
        if (id === selfId || !people.has(id)) continue;
        const away = Math.hypot(at.x - me.x, at.y - me.y);
        const was = coming.get(id);
        if (!was) coming.set(id, { away, at: now, until: 0 });
        else if (now - was.at > 300) {
          if (away < COMING && away < was.away - 6) was.until = now + COMING_NAMED_MS;
          was.away = away;
          was.at = now;
        }
        if (away > TALK_REACH) {
          within.delete(id);
          arrived.delete(id);
          outside.add(id);
          continue;
        }
        anyone = true;
        const since = within.get(id) ?? now;
        within.set(id, since);
        if (now - since >= DWELL_MS && outside.delete(id)) arrived.set(id, now);
        const came = arrived.get(id);
        if (came !== undefined && now - came < WITH_MS && away < nearestAway) {
          nearest = id;
          nearestAway = away;
        }
      }
      if (nearest !== near) {
        near = nearest;
        // Shown in the same frame, as a press is (below).
        flushSync(() => onNear(nearest));
      }

      const mx = ox + me.x * SCALE;
      const my = oy + me.y * SCALE;

      // Everyone else: in view, a dot where they are; out of it, a smaller one at the edge, the way to them.
      shown.clear();
      const marks: Array<{ id: string; x: number; y: number; out: boolean; alpha: number }> = [];
      const labels: Array<[string, number, number, boolean]> = [];
      const inset = 8;
      for (const [id, at] of dots) {
        const person = people.get(id);
        if (id === selfId || !person) continue;
        let x = ox + at.x * SCALE;
        let y = oy + at.y * SCALE;
        const out = x < inset || y < inset || x > width - inset || y > height - inset;
        if (out) {
          // Along the line from you to them, to where it meets the edge.
          const dx = x - mx;
          const dy = y - my;
          const t = Math.min(dx ? (dx > 0 ? width - inset - mx : inset - mx) / dx : Infinity, dy ? (dy > 0 ? height - inset - my : inset - my) / dy : Infinity);
          x = mx + dx * t;
          y = my + dy * t;
        }
        shown.set(id, { x, y });
        marks.push({ id, x, y, out, alpha: out ? 0.55 : person.status === "away" ? 0.5 : 1 });
        const named = id === near || id === selected || id === hover || id === marked || now < (coming.get(id)?.until ?? 0);
        // Off at the edge, only whoever the window is about keeps a name, kept inside the window.
        if (named && (!out || id === marked)) {
          // Over them, unless that's over you: then under them.
          const over = y - DOT - 3;
          const onYou = Math.abs(x - mx) < 30 && over > my - ME - 2 && over - 12 < my + ME + 2;
          labels.push([person.name.split(" ")[0], Math.min(width - 28, Math.max(28, x)), Math.max(16, onYou ? y + DOT + 15 : over), id === marked || id === selected]);
        }
      }
      const clock = Date.now();
      const waving = source.gestures().filter((gesture) => clock - gesture.at >= 0 && clock - gesture.at <= GESTURE_MS);

      // Nothing to draw that isn't already there (no one moving, the view settled, no wave
      // playing): the frame's left as it is, which keeps an idle window nearly free.
      const scene = [
        width,
        height,
        ox.toFixed(1),
        oy.toFixed(1),
        anyone,
        selfId,
        ...marks.map((one) => `${one.id}:${one.x.toFixed(1)},${one.y.toFixed(1)},${one.alpha}`),
        ...labels.map((one) => one.join(",")),
      ].join("|");
      if (!dirty && !waving.length && scene === painted) return;
      painted = scene;
      // A wave still playing draws again next frame, and the one after it ends, so none of it is left behind.
      dirty = waving.length > 0;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = colors.ground;
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(plan, ox, oy, plan.width / dpr, plan.height / dpr);

      // Your reach: green with someone in it.
      ctx.beginPath();
      ctx.arc(mx, my, TALK_REACH * SCALE, 0, Math.PI * 2);
      if (anyone) {
        ctx.fillStyle = colors.okSoft;
        ctx.fill();
      }
      // Dashed, as a reach is: it's where you can be heard, not a wall.
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = anyone ? colors.okLine : colors.reach;
      ctx.stroke();
      ctx.setLineDash([]);

      for (const one of marks) {
        ctx.globalAlpha = one.alpha;
        ctx.beginPath();
        ctx.arc(one.x, one.y, one.out ? 3.5 : DOT, 0, Math.PI * 2);
        ctx.fillStyle = faceTone(one.id);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = colors.halo;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // You, on top: a size up, ringed in ink.
      if (selfId) {
        ctx.beginPath();
        ctx.arc(mx, my, ME, 0, Math.PI * 2);
        ctx.fillStyle = faceTone(selfId);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = colors.ink;
        ctx.stroke();
      }
      for (const [text, x, y, strong] of labels) label(text, x, y, strong);

      // Waves and pokes, over whoever sent them: the hand rocking, and a ripple round whoever it's to.
      const placeOf = (id: string): Vec | null => (id === selfId ? { x: mx, y: my } : (shown.get(id) ?? null));
      for (const gesture of waving) {
        const age = clock - gesture.at;
        const from = placeOf(gesture.from);
        const to = placeOf(gesture.to);
        const t = age / GESTURE_MS;
        const fade = Math.min(1, t / 0.1, (1 - t) / 0.2);
        if (to) {
          ctx.globalAlpha = (1 - t) * 0.9;
          ctx.beginPath();
          ctx.arc(to.x, to.y, DOT + 2 + t * 10, 0, Math.PI * 2);
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = faceTone(gesture.from);
          ctx.stroke();
        }
        if (!from) continue;
        ctx.save();
        ctx.globalAlpha = fade;
        const pop = 0.7 + 0.3 * Math.min(1, t / 0.12);
        ctx.font = `${Math.round(20 * pop)}px ${EMOJI_FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        if (gesture.kind === "wave") {
          // Beside them, from the wrist, side to side, settling as it ends.
          ctx.translate(from.x + DOT + 10, from.y + 6);
          ctx.rotate(Math.sin(age / 105) * 0.45 * (1 - t * 0.6));
          ctx.fillText("👋", 0, 4);
        } else if (to) {
          // Pointing at them, jabbing twice.
          const angle = Math.atan2(to.y - from.y, to.x - from.x);
          const jab = 7 + Math.abs(Math.sin(t * Math.PI * 2)) * 6;
          ctx.translate(from.x + Math.cos(angle) * jab, from.y + Math.sin(angle) * jab);
          ctx.rotate(angle);
          if (Math.cos(angle) < 0) ctx.scale(1, -1);
          ctx.textBaseline = "middle";
          ctx.fillText("👉", 0, 0);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    };
    frame = view.requestAnimationFrame(draw);

    const at = (event: PointerEvent): string | null => {
      const box = canvas.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      let best: string | null = null;
      let bestAway = HIT;
      for (const [id, dot] of shown) {
        const away = Math.hypot(dot.x - px, dot.y - py);
        if (away < bestAway) {
          best = id;
          bestAway = away;
        }
      }
      return best;
    };
    const move = (event: PointerEvent) => {
      hover = at(event);
      canvas.style.cursor = hover ? "pointer" : "";
    };
    const leave = () => {
      hover = null;
    };
    // Picked as it's pressed, and drawn there and then: left to React's own pace, the
    // work waits on the page's tab, which is in the background while the window's in use.
    const press = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const id = at(event);
      flushSync(() => live.current.onSelect(id));
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("pointerdown", press);

    return () => {
      view.cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      canvas.removeEventListener("contextrestored", lost);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("pointerdown", press);
    };
  }, [floor]);

  return <canvas ref={ref} aria-hidden className="absolute inset-0 size-full touch-none" />;
}
