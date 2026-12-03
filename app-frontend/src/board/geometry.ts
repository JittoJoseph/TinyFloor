import { getStroke, type StrokeOptions } from "perfect-freehand";
import type { BoardSize } from "shared-protocol/board";
import { decodeInk } from "shared-protocol/inkPoints";
import { FONT, FONT_FAMILY, LINE_HEIGHT, MARKER, NOTE_FONT, NOTE_PAD, STROKE, type Box, type Shape } from "./model.ts";

/**
 * Where a shape is and what it covers: its box, whether a point is on it, and
 * the outline its ink is filled from. Worked out once per shape and kept,
 * keyed by what it's worked out from, so a shape that only moved keeps its
 * outline.
 */

/** perfect-freehand (MIT): ink that swells and thins with the hand, smoothed, not a chain of segments. */
const PEN: StrokeOptions = { thinning: 0.3, smoothing: 0.55, streamline: 0.12, simulatePressure: true };
/** A stylus says how hard it presses: that, not the speed, swells the line. */
const STYLUS: StrokeOptions = { thinning: 0.62, smoothing: 0.55, streamline: 0.12, simulatePressure: false };
const HIGHLIGHTER: StrokeOptions = { thinning: 0, smoothing: 0.6, streamline: 0.2, simulatePressure: false };
/** Ink thins with speed, so a pen draws a little wider than its size to keep the weight on average. */
const WEIGHT = 1.45;

export const inkWidth = (size: BoardSize, marker: boolean) => STROKE[size] * (marker ? MARKER * 2.2 : WEIGHT);

/**
 * A stroke's outline to fill, from its points: x, y pairs, or with a stylus
 * x, y, pressure triples.
 */
export function inkPath(points: readonly number[], size: BoardSize, marker: boolean, done: boolean, pen = false): Path2D {
  const width = inkWidth(size, marker);
  const dims = pen ? 3 : 2;
  const input: number[][] = [];
  for (let i = 0; i + dims - 1 < points.length; i += dims) input.push(pen ? [points[i], points[i + 1], points[i + 2]] : [points[i], points[i + 1]]);
  if (!input.length) return new Path2D();
  if (input.length === 1 || (input.length === 2 && input[0][0] === input[1][0] && input[0][1] === input[1][1])) {
    const dot = new Path2D();
    dot.arc(input[0][0], input[0][1], width / 2, 0, Math.PI * 2);
    return dot;
  }
  const options = marker ? HIGHLIGHTER : pen ? STYLUS : PEN;
  const outline = getStroke(pen ? input : through(input as [number, number][]), { ...options, size: width, last: done });
  return new Path2D(svgPath(outline));
}

/**
 * Kept by what they're worked out from: a stroke that only moved has the same
 * packed points, so it keeps its outline. Kept to at most this many strokes,
 * and this much of their packed points (what they're worked out from grows
 * with it): a few long scribbles don't hold as much as thousands of dashes.
 */
const MOST_KEPT = 8000;
const MOST_KEPT_CHARS = 4_000_000;
interface Kept<T> {
  map: Map<string, T>;
  chars: number;
}
const unpacked: Kept<number[]> = { map: new Map(), chars: 0 };
const outlines: Kept<Path2D> = { map: new Map(), chars: 0 };
function remember<T>(kept: Kept<T>, key: string, make: () => T): T {
  let value = kept.map.get(key);
  if (value === undefined) {
    value = make();
    kept.map.set(key, value);
    kept.chars += key.length;
    while (kept.map.size > MOST_KEPT || (kept.chars > MOST_KEPT_CHARS && kept.map.size > 1)) {
      const oldest = kept.map.keys().next().value!;
      kept.map.delete(oldest);
      kept.chars -= oldest.length;
    }
  }
  return value;
}

/** A finished stroke's points, from its origin, unpacked. */
export const inkPointsOf = (shape: { points: string; pen: boolean }) => remember(unpacked, `${shape.pen ? "p" : ""}${shape.points}`, () => decodeInk(shape.points, shape.pen));

/** A finished stroke's outline. */
export function inkPathOf(shape: { points: string; pen: boolean; size: BoardSize; marker: boolean }): Path2D {
  return remember(outlines, `${shape.size}${shape.marker ? "m" : ""}${shape.pen ? "p" : ""}${shape.points}`, () =>
    inkPath(inkPointsOf(shape), shape.size, shape.marker, true, shape.pen),
  );
}

/** Whether a stroke's outline is worked out already: working one out costs far more than filling it. */
export function hasInkPath(shape: { points: string; pen: boolean; size: BoardSize; marker: boolean }): boolean {
  return outlines.map.has(`${shape.size}${shape.marker ? "m" : ""}${shape.pen ? "p" : ""}${shape.points}`);
}

/** Between filled-in points, no farther apart than this (on the board). */
const STEP = 3;
const MOST_STEPS = 24;

/**
 * The points as drawn, with more filled in between along a curve through every
 * one (centripetal Catmull-Rom): a quick hand gives few points far apart, and
 * joined straight, a loop came out a polygon.
 */
function through(points: [number, number][]): [number, number][] {
  if (points.length < 3) return points;
  const out: [number, number][] = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const gap = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(1, Math.min(MOST_STEPS, Math.ceil(gap / STEP)));
    for (let step = 1; step <= steps; step++) out.push(catmullRom(p0, p1, p2, p3, step / steps));
  }
  return out;
}

function catmullRom(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], t: number): [number, number] {
  const knot = (a: [number, number], b: [number, number]) => Math.max(Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])), 1e-4);
  const t1 = knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const mix = (a: [number, number], b: [number, number], ta: number, tb: number): [number, number] => {
    const k = tb === ta ? 0 : (u - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
  const a1 = mix(p0, p1, 0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, 0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

/** An outline as an SVG path, its corners rounded through their midpoints (perfect-freehand's own way). */
function svgPath(outline: number[][]): string {
  if (outline.length < 4) return "";
  const average = (a: number, b: number) => (a + b) / 2;
  const c = outline[2];
  let [a, b] = outline;
  let path = `M${a[0].toFixed(2)},${a[1].toFixed(2)} Q${b[0].toFixed(2)},${b[1].toFixed(2)} ${average(b[0], c[0]).toFixed(2)},${average(b[1], c[1]).toFixed(2)} T`;
  for (let i = 2; i < outline.length - 1; i++) {
    a = outline[i];
    b = outline[i + 1];
    path += `${average(a[0], b[0]).toFixed(2)},${average(a[1], b[1]).toFixed(2)} `;
  }
  return `${path}Z`;
}

/**
 * A stroke's points with the ones that add nothing left out (Ramer-Douglas-
 * Peucker): kept within `tolerance` of the line as drawn, a long scribble
 * goes from thousands of points to a few hundred.
 */
export function simplify(points: number[], tolerance: number, dims = 2): number[] {
  const count = Math.floor(points.length / dims);
  if (count < 3) return points.slice();
  const keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  const stack: [number, number][] = [[0, count - 1]];
  const squared = tolerance * tolerance;
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let at = -1;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistanceSquared(points[i * dims], points[i * dims + 1], points[first * dims], points[first * dims + 1], points[last * dims], points[last * dims + 1]);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at >= 0 && worst > squared) {
      keep[at] = 1;
      stack.push([first, at], [at, last]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) if (keep[i]) for (let k = 0; k < dims; k++) out.push(points[i * dims + k]);
  return out;
}

/** How far a point is from a segment, squared. */
export function segmentDistanceSquared(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  let t = length ? ((px - ax) * dx + (py - ay) * dy) / length : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

/** Text worked out into lines, for its box and for painting. */
export interface TextLayout {
  lines: string[];
  width: number;
  height: number;
  font: number;
}

let measurer: CanvasRenderingContext2D | null = null;
const measure = (text: string, font: number) => {
  measurer ??= document.createElement("canvas").getContext("2d")!;
  measurer.font = fontOf(font);
  return measurer.measureText(text).width;
};
export const fontOf = (size: number) => `500 ${size}px ${FONT_FAMILY}`;

/** Lines of text at a size, wrapped at `width` when it has one. */
export function layoutText(text: string, font: number, width: number): TextLayout {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!width) {
      lines.push(paragraph);
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      const next = line + word;
      if (line && measure(next.trimEnd(), font) > width) {
        lines.push(line.trimEnd());
        line = word.trimStart();
      } else {
        line = next;
      }
      // One word longer than the line, wherever it falls (the first of a paragraph too): broken where it has to be.
      while (measure(line, font) > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut), font) > width) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  const widest = Math.max(1, ...lines.map((line) => measure(line, font)));
  return { lines, width: width || widest, height: lines.length * font * LINE_HEIGHT, font };
}

const layouts = new WeakMap<Shape, TextLayout>();
/** A text's or a note's lines; a note's text gets smaller until it fits the note. */
export function layoutOf(shape: Shape): TextLayout {
  let layout = layouts.get(shape);
  if (layout) return layout;
  if (shape.kind === "sticky") {
    const inner = shape.w - NOTE_PAD * 2;
    let font = NOTE_FONT;
    layout = layoutText(shape.text, font, inner);
    while (layout.height > inner && font > 9) {
      font -= 1;
      layout = layoutText(shape.text, font, inner);
    }
  } else if (shape.kind === "text") {
    layout = layoutText(shape.text || " ", FONT[shape.size], shape.w);
  } else {
    layout = { lines: [], width: 0, height: 0, font: 0 };
  }
  layouts.set(shape, layout);
  return layout;
}

/** How far a line's arrowhead reaches back along it. */
export const arrowHead = (size: BoardSize) => 8 + STROKE[size] * 2.2;

const boxes = new WeakMap<Shape, Box>();
/** What a shape covers on the board, its line's width included. */
export function boundsOf(shape: Shape): Box {
  let box = boxes.get(shape);
  if (box) return box;
  switch (shape.kind) {
    case "ink": {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const points = inkPointsOf(shape);
      const dims = shape.pen ? 3 : 2;
      for (let i = 0; i + 1 < points.length; i += dims) {
        minX = Math.min(minX, points[i]);
        maxX = Math.max(maxX, points[i]);
        minY = Math.min(minY, points[i + 1]);
        maxY = Math.max(maxY, points[i + 1]);
      }
      const pad = inkWidth(shape.size, shape.marker) / 2 + 1;
      box = { x: shape.x + minX - pad, y: shape.y + minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
      break;
    }
    case "rect":
    case "ellipse": {
      const pad = STROKE[shape.size] / 2;
      box = { x: shape.x - pad, y: shape.y - pad, w: shape.w + pad * 2, h: shape.h + pad * 2 };
      break;
    }
    case "arrow":
    case "line": {
      const pad = STROKE[shape.size] / 2 + (shape.kind === "arrow" ? arrowHead(shape.size) : 0);
      const x = Math.min(0, shape.dx);
      const y = Math.min(0, shape.dy);
      box = { x: shape.x + x - pad, y: shape.y + y - pad, w: Math.abs(shape.dx) + pad * 2, h: Math.abs(shape.dy) + pad * 2 };
      break;
    }
    case "text": {
      const layout = layoutOf(shape);
      box = { x: shape.x, y: shape.y, w: layout.width, h: layout.height };
      break;
    }
    case "sticky":
      // Its shadow too.
      box = { x: shape.x, y: shape.y, w: shape.w, h: shape.w + 3 };
      break;
  }
  boxes.set(shape, box);
  return box;
}

/** The box a shape's handles go round: the shape itself, not its line's width. */
export function frameOf(shape: Shape): Box {
  switch (shape.kind) {
    case "rect":
    case "ellipse":
      return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
    case "arrow":
    case "line":
      return { x: shape.x + Math.min(0, shape.dx), y: shape.y + Math.min(0, shape.dy), w: Math.abs(shape.dx), h: Math.abs(shape.dy) };
    default:
      return boundsOf(shape);
  }
}

/** Whether a point on the board is on a shape, within `slack`. */
export function hits(shape: Shape, x: number, y: number, slack: number): boolean {
  const box = boundsOf(shape);
  if (x < box.x - slack || y < box.y - slack || x > box.x + box.w + slack || y > box.y + box.h + slack) return false;
  switch (shape.kind) {
    case "ink": {
      const reach = inkWidth(shape.size, shape.marker) / 2 + slack;
      const r2 = reach * reach;
      const px = x - shape.x;
      const py = y - shape.y;
      const p = inkPointsOf(shape);
      const d = shape.pen ? 3 : 2;
      if (p.length === d) return (px - p[0]) ** 2 + (py - p[1]) ** 2 <= r2;
      for (let i = 0; i + d + 1 < p.length; i += d) if (segmentDistanceSquared(px, py, p[i], p[i + 1], p[i + d], p[i + d + 1]) <= r2) return true;
      return false;
    }
    case "rect": {
      const edge = STROKE[shape.size] / 2 + slack;
      const inside = x >= shape.x && y >= shape.y && x <= shape.x + shape.w && y <= shape.y + shape.h;
      if (shape.fill && inside) return true;
      const nearX = x >= shape.x - edge && x <= shape.x + shape.w + edge;
      const nearY = y >= shape.y - edge && y <= shape.y + shape.h + edge;
      return (
        (nearY && (Math.abs(x - shape.x) <= edge || Math.abs(x - shape.x - shape.w) <= edge)) ||
        (nearX && (Math.abs(y - shape.y) <= edge || Math.abs(y - shape.y - shape.h) <= edge))
      );
    }
    case "ellipse": {
      const rx = shape.w / 2;
      const ry = shape.h / 2;
      const nx = (x - shape.x - rx) / rx;
      const ny = (y - shape.y - ry) / ry;
      const d = Math.sqrt(nx * nx + ny * ny);
      if (shape.fill && d <= 1) return true;
      const edge = (STROKE[shape.size] / 2 + slack) / Math.min(rx, ry);
      return Math.abs(d - 1) <= edge;
    }
    case "arrow":
    case "line": {
      const reach = STROKE[shape.size] / 2 + slack;
      return segmentDistanceSquared(x, y, shape.x, shape.y, shape.x + shape.dx, shape.y + shape.dy) <= reach * reach;
    }
    default:
      return true;
  }
}

/** Whether a shape is touched by a box drawn round things to pick them: any of its line inside, or the box inside a filled one. */
export function touchedBy(shape: Shape, box: Box): boolean {
  const bounds = boundsOf(shape);
  if (bounds.x > box.x + box.w || bounds.y > box.y + box.h || bounds.x + bounds.w < box.x || bounds.y + bounds.h < box.y) return false;
  if (bounds.x >= box.x && bounds.y >= box.y && bounds.x + bounds.w <= box.x + box.w && bounds.y + bounds.h <= box.y + box.h) return true;
  const segments: number[] = [];
  switch (shape.kind) {
    case "ink": {
      const points = inkPointsOf(shape);
      const d = shape.pen ? 3 : 2;
      for (let i = 0; i + 1 < points.length; i += d) segments.push(points[i] + shape.x, points[i + 1] + shape.y);
      if (segments.length === 2) segments.push(segments[0], segments[1]);
      break;
    }
    case "arrow":
    case "line":
      segments.push(shape.x, shape.y, shape.x + shape.dx, shape.y + shape.dy);
      break;
    case "rect":
    case "ellipse": {
      if (shape.fill) return true;
      const { x, y, w, h } = shape;
      if (box.x > x && box.y > y && box.x + box.w < x + w && box.y + box.h < y + h) return false;
      if (shape.kind === "ellipse") {
        for (let i = 0; i <= 32; i++) {
          const a = (i / 32) * Math.PI * 2;
          segments.push(x + w / 2 + (Math.cos(a) * w) / 2, y + h / 2 + (Math.sin(a) * h) / 2);
        }
        break;
      }
      segments.push(x, y, x + w, y, x + w, y + h, x, y + h, x, y);
      break;
    }
    default:
      return true;
  }
  for (let i = 0; i + 3 < segments.length; i += 2) {
    if (segmentTouchesBox(segments[i], segments[i + 1], segments[i + 2], segments[i + 3], box)) return true;
  }
  return false;
}

/** Whether a segment passes through a box (Liang-Barsky). */
function segmentTouchesBox(x0: number, y0: number, x1: number, y1: number, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const edges: [number, number][] = [
    [-dx, x0 - box.x],
    [dx, box.x + box.w - x0],
    [-dy, y0 - box.y],
    [dy, box.y + box.h - y0],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return true;
}
