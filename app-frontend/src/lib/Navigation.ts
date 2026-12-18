import { FLOOR, isValidTile } from "shared-protocol/map";
import { pixelToTile, tileToPixel, TILE_SIZE, MOVEMENT_SPEED, RUN_SPEED, RUN_STRIDE } from "web-shared/lib/types";

export interface Vec {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const STRAIGHT = 10;
const DIAGONAL = 14;
const TURN = 1;
const DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
];

function heapPush(heap: number[], node: number, f: Int32Array) {
  heap.push(node);
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (f[heap[p]] <= f[heap[i]]) break;
    [heap[p], heap[i]] = [heap[i], heap[p]];
    i = p;
  }
}

function heapPop(heap: number[], f: Int32Array): number {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l;
      if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r;
      if (m === i) break;
      [heap[m], heap[i]] = [heap[i], heap[m]];
      i = m;
    }
  }
  return top;
}

/** How far apart a straight line is checked for walls, in pixels. */
const LINE_STEP = TILE_SIZE / 8;
/** How far out from the line the ground must be clear: a character's half-width and a little. */
const MARGIN = TILE_SIZE * 0.3;
const BODY = [
  [0, 0],
  [-MARGIN, -MARGIN],
  [MARGIN, -MARGIN],
  [-MARGIN, MARGIN],
  [MARGIN, MARGIN],
] as const;

function heuristic(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return STRAIGHT * Math.max(dx, dy) + (DIAGONAL - STRAIGHT) * Math.min(dx, dy);
}

export class NavGrid {
  private walkable = new Uint8Array(0);
  /** The floor's size in tiles, as it was when last worked out: an office's grounds are its own. */
  width = 0;
  height = 0;

  constructor(solids: Rect[]) {
    this.rebuild(solids);
  }

  /** Works out again where you can walk, for what's solid now, on the floor as it is now. */
  rebuild(solids: Rect[]) {
    [this.width, this.height] = FLOOR.shell.size;
    if (this.walkable.length !== this.width * this.height) this.walkable = new Uint8Array(this.width * this.height);
    this.walkable.fill(0);
    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = 0; tx < this.width; tx++) if (isValidTile(tx, ty)) this.walkable[ty * this.width + tx] = 1;
    }
    // Walkable where you could stand: nothing solid over the tile's middle (as MapManager.checkCollisionAt has it).
    // Each solid strikes out the tiles whose middles it covers, so this is quick however many pieces there are.
    const half = TILE_SIZE / 2;
    for (const r of solids) {
      const x0 = Math.max(0, Math.floor((r.x - half) / TILE_SIZE) + 1);
      const x1 = Math.min(this.width - 1, Math.ceil((r.x + r.width - half) / TILE_SIZE) - 1);
      const y0 = Math.max(0, Math.floor((r.y - half) / TILE_SIZE) + 1);
      const y1 = Math.min(this.height - 1, Math.ceil((r.y + r.height - half) / TILE_SIZE) - 1);
      for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) this.walkable[ty * this.width + tx] = 0;
    }
  }

  isWalkable(tx: number, ty: number): boolean {
    return (
      tx >= 0 &&
      ty >= 0 &&
      tx < this.width &&
      ty < this.height &&
      this.walkable[ty * this.width + tx] === 1
    );
  }

  nearestWalkable(
    tileX: number,
    tileY: number,
    range = 3,
  ): { tileX: number; tileY: number } | null {
    let best: { tileX: number; tileY: number } | null = null;
    let bestAway = Infinity;
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const away = dx * dx + dy * dy;
        if (away >= bestAway || !this.isWalkable(tileX + dx, tileY + dy)) continue;
        best = { tileX: tileX + dx, tileY: tileY + dy };
        bestAway = away;
      }
    }
    return best;
  }

  /**
   * The way from a point to a tile: the grid's shortest path, then pulled
   * straight wherever there's room to walk a straight line (string pulling,
   * as PathFinding.js's smoothenPath does it). On the grid alone, a walk five
   * across and two down went diagonally and then straight, a bend nobody
   * would make; now it's one line. Everyone works a walk out this same way
   * (PlayerManager.walkPlayerTo), so they all see the same one.
   */
  buildPath(fromX: number, fromY: number, goalX: number, goalY: number): Vec[] {
    const from = pixelToTile(fromX, fromY);
    const tiles = this.findTiles(from.tileX, from.tileY, goalX, goalY);
    if (!tiles.length) return [];
    return this.straighten({ x: fromX, y: fromY }, tiles.map((t) => tileToPixel(t.x, t.y)));
  }

  /** From `start`, straight to the farthest point along the way that can be reached in a line, and on from there. */
  private straighten(start: Vec, points: Vec[]): Vec[] {
    const path: Vec[] = [];
    let anchor = start;
    let next = 0;
    while (next < points.length) {
      let far = points.length - 1;
      while (far > next && !this.clearLine(anchor, points[far])) far--;
      // Even the next tile's middle may not be in a clean line from where we stand off-centre: then we go by it.
      if (far === next && path.length === 0 && !this.clearLine(anchor, points[far])) {
        const tile = pixelToTile(anchor.x, anchor.y);
        const middle = tileToPixel(tile.tileX, tile.tileY);
        if (middle.x !== anchor.x || middle.y !== anchor.y) path.push(middle);
      }
      path.push(points[far]);
      anchor = points[far];
      next = far + 1;
    }
    return path;
  }

  /**
   * Whether someone can walk straight from a to b: every step along it, the
   * ground under them and a little to every side of them is walkable, so a
   * line never shaves a wall's corner or the edge of a desk.
   */
  private clearLine(a: Vec, b: Vec): boolean {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(length / LINE_STEP));
    for (let i = 0; i <= steps; i++) {
      const x = a.x + ((b.x - a.x) * i) / steps;
      const y = a.y + ((b.y - a.y) * i) / steps;
      for (const [ox, oy] of BODY) {
        const tile = pixelToTile(x + ox, y + oy);
        if (!this.isWalkable(tile.tileX, tile.tileY)) return false;
      }
    }
    return true;
  }

  private findTiles(sx: number, sy: number, gx: number, gy: number): Vec[] {
    const start = sy * this.width + sx;
    const goal = gy * this.width + gx;
    if (start === goal || !this.isWalkable(gx, gy)) return [];

    const size = this.width * this.height;
    const g = new Int32Array(size).fill(-1);
    const f = new Int32Array(size);
    const from = new Int32Array(size).fill(-1);
    const step = new Int32Array(size);
    const closed = new Uint8Array(size);
    const heap: number[] = [];

    g[start] = 0;
    f[start] = heuristic(sx, sy, gx, gy);
    heapPush(heap, start, f);

    while (heap.length) {
      const cur = heapPop(heap, f);
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;

      const cx = cur % this.width;
      const cy = (cur - cx) / this.width;

      for (const [dx, dy] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.isWalkable(nx, ny)) continue;
        if (
          dx &&
          dy &&
          (!this.isWalkable(cx + dx, cy) || !this.isWalkable(cx, cy + dy))
        )
          continue;

        const n = ny * this.width + nx;
        if (closed[n]) continue;

        const move = n - cur;
        const turned = cur !== start && move !== step[cur] ? TURN : 0;
        const cost = g[cur] + (dx && dy ? DIAGONAL : STRAIGHT) + turned;
        if (g[n] === -1 || cost < g[n]) {
          g[n] = cost;
          from[n] = cur;
          step[n] = move;
          f[n] = cost + heuristic(nx, ny, gx, gy);
          heapPush(heap, n, f);
        }
      }
    }

    if (from[goal] === -1) return [];

    const nodes: number[] = [];
    for (let n = goal; n !== start; n = from[n]) nodes.push(n);
    nodes.reverse();
    return nodes.map((node) => {
      const x = node % this.width;
      return { x, y: (node - x) / this.width };
    });
  }
}

/**
 * The eight headings a `move` carries, clockwise from east. Everyone walks a
 * heading the same way, so the sender can predict what the others are drawing
 * and only correct them when it drifts.
 */
const HEADINGS: Vec[] = Array.from({ length: 8 }, (_, index) => ({
  x: Math.round(Math.cos((index * Math.PI) / 4) * 1e6) / 1e6,
  y: Math.round(Math.sin((index * Math.PI) / 4) * 1e6) / 1e6,
}));

/** The heading nearest a direction of travel, or null when there is none. */
export function headingOf(dx: number, dy: number): number | null {
  if (!dx && !dy) return null;
  return (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8;
}

export function headingVector(heading: number): Vec {
  return HEADINGS[heading];
}

/** Walks `pos` along a heading, stopping at a wall. False when it couldn't move. */
export function advanceHeading(pos: Vec, heading: number, step: number, nav: NavGrid): boolean {
  const dir = HEADINGS[heading];
  const x = pos.x + dir.x * step;
  const y = pos.y + dir.y * step;
  const tile = pixelToTile(x, y);
  if (!nav.isWalkable(tile.tileX, tile.tileY)) return false;
  pos.x = x;
  pos.y = y;
  return true;
}

export function advanceAlongPath(pos: Vec, path: Vec[], step: number) {
  let remaining = step;
  while (remaining > 0 && path.length) {
    const wp = path[0];
    const dx = wp.x - pos.x;
    const dy = wp.y - pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= remaining) {
      pos.x = wp.x;
      pos.y = wp.y;
      remaining -= dist;
      path.shift();
    } else {
      pos.x += (dx / dist) * remaining;
      pos.y += (dy / dist) * remaining;
      remaining = 0;
    }
  }
}

/** How far a run goes before it's at full speed, and how far from its end it's back to a walk. */
const RUN_UP = TILE_SIZE * 1.5;
const RUN_DOWN = TILE_SIZE * 1.25;
/** Holding Shift, how long the keys take to reach a full run. */
const KEY_RUN_UP_S = 0.25;

/** 0 to 1, quick at first and settling: going from the start, it's already moving. */
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/**
 * The speed along a run that has gone `travelled` and has `remaining` to go:
 * a walk as it sets off, up to a run within a tile and a half (quickest at
 * first, so it never feels held back), and a walk again as it arrives. By
 * distance, not time, so everyone walking the same path moves it the same.
 */
export function runSpeed(travelled: number, remaining: number): number {
  const up = easeOut(Math.min(1, travelled / RUN_UP));
  const down = easeOut(Math.min(1, remaining / RUN_DOWN));
  return MOVEMENT_SPEED + (RUN_SPEED - MOVEMENT_SPEED) * Math.min(up, down);
}

/** The keys' speed, Shift held for `runFor` seconds: from a walk to a run in a quarter of a second. */
export function keyRunSpeed(runFor: number): number {
  return MOVEMENT_SPEED + (RUN_SPEED - MOVEMENT_SPEED) * easeOut(Math.min(1, runFor / KEY_RUN_UP_S));
}

/** How quick the legs go at a speed: walking pace at a walk, RUN_STRIDE at a full run. */
export function strideAt(speed: number): number {
  return 1 + (RUN_STRIDE - 1) * Math.max(0, (speed - MOVEMENT_SPEED) / (RUN_SPEED - MOVEMENT_SPEED));
}

/** How far a path goes, from a point through each of its points. */
export function pathLength(from: Vec, path: Vec[]): number {
  let length = 0;
  let at = from;
  for (const point of path) {
    length += Math.hypot(point.x - at.x, point.y - at.y);
    at = point;
  }
  return length;
}
