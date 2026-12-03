import { react } from "@tldraw/state";
import type { BoardSize, ShapeId } from "shared-protocol/board";
import { HANDLES, HANDLE, type BoardEditor } from "./editor";
import { boundsOf, frameOf, hasInkPath, inkPath } from "./geometry";
import { byStacking } from "shared-protocol/board";
import { INK, boxesTouch, type Box, type Shape } from "./model";
import { MARKER_ALPHA, paintShape } from "./paint";

/** A tile's side on screen. */
const TILE = 256;
/** Most tiles kept: about two screens' worth at a time. */
const MOST_TILES = 72;
/** How long a frame may spend painting tiles before the rest wait for the next one. */
const FRAME_BUDGET_MS = 7;
/**
 * And how many shapes it may paint into them: the browser draws a canvas's
 * shapes later, when the tile is laid out, so time alone undercounts. Enough
 * for any ordinary change in one frame; a board opened with thousands of
 * strokes in view fills in over a second or two instead.
 */
const FRAME_SHAPES = 120;
const BACKGROUND = "#ffffff";
const DOTS = "#dcdce0";
const SELECT = "#2f5bff";

interface Tile {
  key: string;
  bucket: number;
  tx: number;
  ty: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Painted, and nothing has changed under it since. */
  fresh: boolean;
  /** Being painted, a frame's worth at a time: what's left to paint, bottom first, and how far it's got. */
  queue: Shape[] | null;
  at: number;
  /** Has anything in it to show (it may still be being painted). */
  shown: boolean;
  /** Shapes added on top since it was painted: painted over it, no need to start again. */
  adds: Shape[];
  /** The highest shape painted into it, in stacking order ("" for none). */
  top: { index: string; id: string } | null;
  used: number;
}

/**
 * Paints a board fast however much is on it. What's settled is painted into
 * tiles once and kept: moving round the board only lays the kept tiles out
 * again, and a change paints again only the tiles it touches (a stroke added
 * on top is painted straight onto them). Zooming picks tiles painted for the
 * nearest step of zoom above, so they are always sharp; until those are ready
 * the old ones stand in, scaled.
 *
 * What's moving (your stroke, others' strokes being drawn, shapes being
 * dragged, made or typed in, the selection) is on a canvas above, painted on
 * its own whenever any of it changes.
 */
export class BoardRenderer {
  private readonly tiles = new Map<string, Tile>();
  private readonly baseCtx: CanvasRenderingContext2D;
  private readonly topCtx: CanvasRenderingContext2D;
  private dpr = 1;
  private size = { w: 0, h: 0 };
  private frame = 0;
  private needBase = true;
  private needTop = true;
  private use = 0;
  /** The step of zoom tiles are painted at, held while a zoom is under way so the old tiles stand in. */
  private bucket = 1;
  private bucketTimer: ReturnType<typeof setTimeout> | null = null;
  private lifted: ReadonlySet<ShapeId> = new Set();
  /** Shapes this frame may still paint into tiles. */
  private shapesLeft = 0;
  private readonly stops: (() => void)[] = [];

  constructor(
    private readonly editor: BoardEditor,
    private readonly base: HTMLCanvasElement,
    private readonly top: HTMLCanvasElement,
  ) {
    this.baseCtx = base.getContext("2d", { alpha: false })!;
    this.topCtx = top.getContext("2d")!;
    this.stops.push(editor.listen((before, after, shape) => this.changed(before, after, shape)));
    this.stops.push(
      react("board camera", () => {
        const { z } = editor.camera.get();
        this.zoomed(z);
        this.needBase = this.needTop = true;
        this.request();
      }),
      react("board lifted", () => {
        const next = editor.lifted.get();
        // What's lifted leaves the tiles, and what's put down goes back in.
        for (const id of next) if (!this.lifted.has(id)) this.invalidateShape(id);
        for (const id of this.lifted) if (!next.has(id)) this.invalidateShape(id);
        this.lifted = next;
        this.needBase = this.needTop = true;
        this.request();
      }),
      react("board overlay", () => {
        editor.own.get();
        editor.selection.get();
        editor.brush.get();
        editor.erasing.get();
        editor.editing.get();
        editor.sync.motion.get();
        this.needTop = true;
        this.request();
      }),
    );
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    if (this.bucketTimer) clearTimeout(this.bucketTimer);
    this.stops.forEach((stop) => stop());
    this.tiles.clear();
  }

  resize(w: number, h: number, dpr: number) {
    this.size = { w, h };
    if (dpr !== this.dpr) this.tiles.clear();
    this.dpr = dpr;
    for (const canvas of [this.base, this.top]) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    this.needBase = this.needTop = true;
    this.request();
  }

  /** Paints again on the next frame. */
  request() {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.render());
  }

  /** The zoom step tiles are painted at: the next of √2 apart at or above the zoom, so tiles are only ever scaled down. */
  private static bucketOf(z: number) {
    return 2 ** (Math.ceil(Math.log2(z) * 2 - 1e-9) / 2);
  }

  private zoomed(z: number) {
    const target = BoardRenderer.bucketOf(z);
    if (target === this.bucket) return;
    // Zooming in past the tiles' step at once (they'd blur); out, only once the zoom settles.
    if (target > this.bucket) {
      this.bucket = target;
      return;
    }
    if (this.bucketTimer) clearTimeout(this.bucketTimer);
    this.bucketTimer = setTimeout(() => {
      this.bucketTimer = null;
      this.bucket = BoardRenderer.bucketOf(this.editor.camera.get().z);
      this.needBase = true;
      this.request();
    }, 160);
  }

  private changed(before: Box | null, after: Box | null, shape: Shape) {
    // A selected shape changed (moved by someone else, say): its selection outline goes with it.
    if (this.editor.selection.get().has(shape.id)) this.needTop = true;
    if (this.lifted.has(shape.id)) {
      this.needTop = true;
      return this.request();
    }
    // A new shape on top: painted onto the tiles it lands on, as it is.
    if (!before && after) {
      for (const tile of this.tiles.values()) {
        if (!boxesTouch(this.tileBox(tile), after)) continue;
        const queue = tile.queue;
        if (tile.fresh && (!tile.top || byStacking(shape, tile.top) > 0)) tile.adds.push(shape);
        // Still being painted: it joins the end of what's left, if it's above all of that.
        else if (queue && (!queue.length || byStacking(shape, queue[queue.length - 1]) > 0)) queue.push(shape);
        else {
          tile.fresh = false;
          tile.queue = null;
        }
      }
    } else {
      if (before) this.invalidate(before);
      if (after) this.invalidate(after);
    }
    this.needBase = true;
    this.request();
  }

  private invalidateShape(id: ShapeId) {
    const shape = this.editor.get(id);
    if (shape) this.invalidate(boundsOf(shape));
  }

  private invalidate(box: Box) {
    for (const tile of this.tiles.values()) {
      if (!boxesTouch(this.tileBox(tile), box)) continue;
      // Painting it starts over, with the board as it is now.
      tile.fresh = false;
      tile.queue = null;
    }
  }

  private tileBox(tile: Tile): Box {
    const side = TILE / tile.bucket;
    return { x: tile.tx * side, y: tile.ty * side, w: side, h: side };
  }

  private render() {
    this.frame = 0;
    this.editor.sync.tidy();
    if (this.needBase) this.renderBase();
    if (this.needTop) this.renderTop();
  }

  private renderBase() {
    this.needBase = false;
    const ctx = this.baseCtx;
    const { x: cx, y: cy, z } = this.editor.camera.get();
    const { w, h } = this.size;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, w, h);
    this.paintDots(ctx, cx, cy, z, w, h);

    const bucket = this.bucket;
    const side = TILE / bucket;
    const x0 = Math.floor(cx / side);
    const y0 = Math.floor(cy / side);
    const x1 = Math.floor((cx + w / z) / side);
    const y1 = Math.floor((cy + h / z) / side);
    const started = performance.now();
    this.shapesLeft = FRAME_SHAPES;
    const scale = z / bucket;
    let behind = false;
    this.use++;

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const key = `${bucket}:${tx}:${ty}`;
        let tile = this.tiles.get(key);
        const sx = (tx * side - cx) * z;
        const sy = (ty * side - cy) * z;
        const room = this.shapesLeft > 0 && performance.now() - started < FRAME_BUDGET_MS;
        if (!tile && room) tile = this.newTile(key, bucket, tx, ty);
        if (tile && !tile.fresh && room) this.paintTile(tile, started + FRAME_BUDGET_MS);
        else if (tile && tile.fresh && tile.adds.length && room) this.paintAdds(tile, started + FRAME_BUDGET_MS);
        if (tile && (tile.fresh || tile.shown)) {
          tile.used = this.use;
          ctx.drawImage(tile.canvas, sx, sy, TILE * scale, TILE * scale);
          if (!tile.fresh || tile.adds.length) behind = true;
        } else {
          behind = true;
          this.standIn(ctx, sx, sy, side, tx, ty, cx, cy, z);
        }
      }
    }
    this.evict();
    if (behind) {
      this.needBase = true;
      this.request();
    }
  }

  /** Where a tile isn't painted yet, the same place from tiles of another zoom, scaled. */
  private standIn(ctx: CanvasRenderingContext2D, sx: number, sy: number, side: number, tx: number, ty: number, cx: number, cy: number, z: number) {
    const box = { x: tx * side, y: ty * side, w: side, h: side };
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, side * z, side * z);
    ctx.clip();
    for (const tile of this.tiles.values()) {
      if (tile.bucket === this.bucket || !tile.fresh) continue;
      const tb = this.tileBox(tile);
      if (!boxesTouch(tb, box)) continue;
      ctx.drawImage(tile.canvas, (tb.x - cx) * z, (tb.y - cy) * z, tb.w * z, tb.h * z);
    }
    ctx.restore();
  }

  private newTile(key: string, bucket: number, tx: number, ty: number): Tile {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.round(TILE * this.dpr);
    const tile: Tile = { key, bucket, tx, ty, canvas, ctx: canvas.getContext("2d")!, fresh: false, queue: null, at: 0, shown: false, adds: [], top: null, used: this.use };
    this.tiles.set(key, tile);
    return tile;
  }

  private tileTransform(tile: Tile) {
    const s = this.dpr * tile.bucket;
    const side = TILE / tile.bucket;
    tile.ctx.setTransform(s, 0, 0, s, -tile.tx * side * s, -tile.ty * side * s);
  }

  /**
   * Paints a tile, bottom shape first, until the frame's time is up; the next
   * frame carries on where it stopped (the rest are all above, so the order
   * holds). A board opened with thousands of strokes fills in over a few
   * frames instead of freezing the page while it works them all out.
   */
  private paintTile(tile: Tile, deadline: number) {
    const ctx = tile.ctx;
    if (!tile.queue) {
      tile.queue = this.editor.shapesIn(this.tileBox(tile)).filter((shape) => !this.lifted.has(shape.id));
      tile.at = 0;
      tile.top = null;
      tile.adds = [];
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, tile.canvas.width, tile.canvas.height);
    }
    this.tileTransform(tile);
    const queue = tile.queue;
    while (tile.at < queue.length) {
      const shape = queue[tile.at++];
      this.shapesLeft -= cost(shape);
      paintShape(ctx, shape);
      tile.top = shape;
      tile.shown = true;
      if (this.shapesLeft <= 0 || (tile.at % 8 === 0 && performance.now() > deadline)) return;
    }
    tile.queue = null;
    tile.shown = true;
    tile.fresh = true;
  }

  /** Shapes added on top since a tile was painted, painted over it, as many as the frame allows. */
  private paintAdds(tile: Tile, deadline: number) {
    this.tileTransform(tile);
    tile.adds.sort(byStacking);
    let at = 0;
    while (at < tile.adds.length && this.shapesLeft > 0 && (at % 8 !== 7 || performance.now() < deadline)) {
      const shape = tile.adds[at++];
      if (this.lifted.has(shape.id) || !this.editor.get(shape.id)) continue;
      this.shapesLeft -= cost(shape);
      paintShape(tile.ctx, shape);
      if (!tile.top || byStacking(shape, tile.top) > 0) tile.top = shape;
    }
    tile.adds = tile.adds.slice(at);
  }

  /**
   * Tiles not used lately go, oldest first; never one in view now, however
   * many that takes (a very large screen), or it would be painted again
   * every frame only to be let go again.
   */
  private evict() {
    if (this.tiles.size <= MOST_TILES) return;
    const old = [...this.tiles.values()].filter((tile) => tile.used < this.use).sort((a, b) => a.used - b.used);
    for (const tile of old.slice(0, this.tiles.size - MOST_TILES)) this.tiles.delete(tile.key);
  }

  /** A faint dot grid, coarser as you zoom out so it never turns to noise. */
  private paintDots(ctx: CanvasRenderingContext2D, cx: number, cy: number, z: number, w: number, h: number) {
    let gap = 24;
    while (gap * z < 14) gap *= 4;
    const size = Math.max(1, Math.min(2, z * 1.4));
    ctx.fillStyle = DOTS;
    const startX = Math.floor(cx / gap) * gap;
    const startY = Math.floor(cy / gap) * gap;
    for (let x = startX; x <= cx + w / z; x += gap) {
      const sx = (x - cx) * z;
      for (let y = startY; y <= cy + h / z; y += gap) ctx.fillRect(sx - size / 2, (y - cy) * z - size / 2, size, size);
    }
  }

  private renderTop() {
    this.needTop = false;
    const ctx = this.topCtx;
    const editor = this.editor;
    const { x: cx, y: cy, z } = editor.camera.get();
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.top.width, this.top.height);
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -cx * z * dpr, -cy * z * dpr);

    // Shapes lifted off the board: moved, made, typed in (its text is typed over it), or about to be erased.
    const erasing = editor.erasing.get();
    const editing = editor.editing.get();
    for (const id of this.lifted) {
      const shape = editor.get(id);
      if (!shape) continue;
      if (id === editing) {
        if (shape.kind === "sticky") paintShape(ctx, { ...shape, text: "" } as Shape);
        continue;
      }
      ctx.globalAlpha = erasing.has(id) ? 0.25 : 1;
      paintShape(ctx, shape);
      ctx.globalAlpha = 1;
    }

    // Strokes being drawn: others', then yours.
    for (const live of editor.sync.live.values()) this.paintLive(ctx, live.points, live.color, live.size, live.marker, !!live.ended, live.pen, live);
    const own = editor.own.get();
    if (own) this.paintLive(ctx, own.points, own.color, own.size, own.marker, false, own.pen);

    // The selection, in screen pixels so it stays thin at any zoom.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const brush = editor.brush.get();
    if (brush) {
      ctx.fillStyle = "rgba(47, 91, 255, 0.06)";
      ctx.strokeStyle = "rgba(47, 91, 255, 0.5)";
      ctx.lineWidth = 1;
      const a = editor.toScreen(brush.x, brush.y);
      ctx.fillRect(a.x, a.y, brush.w * z, brush.h * z);
      ctx.strokeRect(a.x + 0.5, a.y + 0.5, brush.w * z, brush.h * z);
    }
    const selection = editor.selection.get();
    if (selection.size && !editing) {
      ctx.strokeStyle = SELECT;
      ctx.lineWidth = 1;
      if (selection.size > 1) {
        ctx.globalAlpha = 0.5;
        for (const id of selection) {
          const shape = editor.get(id);
          if (!shape) continue;
          const box = frameOf(shape);
          const a = editor.toScreen(box.x, box.y);
          ctx.strokeRect(a.x + 0.5, a.y + 0.5, box.w * z, box.h * z);
        }
        ctx.globalAlpha = 1;
      }
      const frame = editor.selectionFrame();
      if (frame) {
        const a = editor.toScreen(frame.x, frame.y);
        const b = editor.toScreen(frame.x + frame.w, frame.y + frame.h);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
        const small = b.x - a.x < 24 || b.y - a.y < 24;
        ctx.fillStyle = "#ffffff";
        for (const handle of HANDLES) {
          if (small && handle.length === 1) continue;
          const hx = handle.includes("w") ? a.x : handle.includes("e") ? b.x : (a.x + b.x) / 2;
          const hy = handle.includes("n") ? a.y : handle.includes("s") ? b.y : (a.y + b.y) / 2;
          const r = HANDLE - 4;
          ctx.beginPath();
          ctx.roundRect(hx - r, hy - r, r * 2, r * 2, 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    // A lifted stroke waits a moment for its shape; looked at again until it's let go.
    if ([...editor.sync.live.values()].some((live) => live.ended)) this.request();
  }

  /**
   * A stroke being drawn. Someone else's (`of`) keeps its outline until more
   * of it comes: with several people drawing, each repaint would otherwise
   * work out every one of their strokes again from the start.
   */
  private paintLive(ctx: CanvasRenderingContext2D, points: number[], color: Shape["color"], size: BoardSize, marker: boolean, done: boolean, pen: boolean, of?: object) {
    if (points.length < 2) return;
    ctx.fillStyle = INK[color];
    if (marker) ctx.globalAlpha = MARKER_ALPHA;
    let path: Path2D;
    const kept = of && livePaths.get(of);
    if (kept && kept.length === points.length && kept.done === done) path = kept.path;
    else {
      path = inkPath(points, size, marker, done, pen);
      if (of) livePaths.set(of, { length: points.length, done, path });
    }
    ctx.fill(path);
    ctx.globalAlpha = 1;
  }
}

/** Others' strokes being drawn, with their outline as of how many points they had. */
const livePaths = new WeakMap<object, { length: number; done: boolean; path: Path2D }>();

/** What painting a shape costs a frame, in shapes: a stroke whose outline isn't worked out yet costs several. */
const cost = (shape: Shape) => (shape.kind === "ink" && !hasInkPath(shape) ? 6 : 1);
