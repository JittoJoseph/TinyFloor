import { atom, transact, type Atom } from "@tldraw/state";
import { reverseRecordsDiff, squashRecordDiffs, type RecordsDiff } from "@tldraw/store";
import { getIndexAbove, getIndicesAbove, getIndicesBelow, type IndexKey } from "@tldraw/utils";
import RBush from "rbush";
import { BOARD_EXTENT, BOARD_MAX_INK_POINTS, byStacking, type BoardColor, type BoardShape, type BoardSize, type ShapeId } from "shared-protocol/board";
import { encodeInk } from "shared-protocol/inkPoints";
import { boundsOf, frameOf, hits, inkPointsOf, inkWidth, layoutOf, simplify, touchedBy } from "./geometry.ts";
import { NOTE_SIDE, boxAround, makeStore, newId, type BoardStore, type Box, type Shape } from "./model.ts";
import { BoardSync } from "./sync.ts";
import { readBoard, writeBoard } from "./cache.ts";

/** Told of each undo, redo, delete, duplicate and paste you make (BoardView counts them for analytics). */
let counted: ((what: string) => void) | null = null;
export function countEditorActions(count: ((what: string) => void) | null) {
  counted = count;
}

export type ToolId = "select" | "hand" | "pen" | "marker" | "eraser" | "rect" | "ellipse" | "arrow" | "line" | "text" | "sticky";

export interface Camera {
  /** The point on the board at the screen's top left. */
  x: number;
  y: number;
  /** Screen pixels per board unit. */
  z: number;
}

export interface Style {
  color: BoardColor;
  size: BoardSize;
  fill: boolean;
  /** A note's colour, kept apart from a line's: notes are pale, lines are not. */
  note: BoardColor;
}

/** Your stroke as it's being drawn, on the board. */
export interface OwnLive {
  id: ShapeId;
  color: BoardColor;
  size: BoardSize;
  marker: boolean;
  /** A stylus: points are x, y, pressure. */
  pen: boolean;
  points: number[];
}

/** Where the pointer was, between two events: with a stylus, how hard it pressed. */
export interface Sample {
  x: number;
  y: number;
  pressure?: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** How near (on screen) a pointer has to be to a line to pick it. */
const PICK_SLACK = 6;
/** A handle's reach on screen. */
export const HANDLE = 9;
/** A press that moves less than this (on screen) is a click. */
const DRAG_START = 3;
const MOST_HISTORY = 200;

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

interface Indexed {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: ShapeId;
}

type Gesture =
  | { kind: "none" }
  | { kind: "pan"; sx: number; sy: number; camera: Camera }
  | { kind: "draw" }
  | { kind: "erase"; marked: Set<ShapeId> }
  | { kind: "press"; sx: number; sy: number; wx: number; wy: number; on: ShapeId | null; additive: boolean }
  | { kind: "move"; wx: number; wy: number; start: Map<ShapeId, Shape> }
  | { kind: "brush"; wx: number; wy: number; before: Set<ShapeId>; additive: boolean }
  | { kind: "resize"; handle: Handle; frame: Box; start: Map<ShapeId, Shape> }
  | { kind: "create"; id: ShapeId; wx: number; wy: number };

/**
 * A board being drawn on: its shapes, the camera, the tool in hand and what
 * it's doing. Pointer and key events come in from the view (BoardCanvas), go
 * through the tool, and come out as changes to the store, which the board's
 * sync sends on and the renderer paints.
 *
 * Every change goes through `change`, so undo has exactly what you did; a
 * `mark` starts the next thing to undo, so a drag's hundred small changes undo
 * as one.
 */
export class BoardEditor {
  readonly store: BoardStore = makeStore();
  readonly sync: BoardSync;
  readonly camera: Atom<Camera> = atom("camera", { x: -200, y: -120, z: 1 });
  readonly tool: Atom<ToolId> = atom("tool", "pen");
  readonly style: Atom<Style> = atom("style", { color: "black", size: "m", fill: false, note: "yellow" });
  readonly selection: Atom<ReadonlySet<ShapeId>> = atom("selection", new Set());
  /** Shapes lifted off the board while they're moved, made, edited or erased: drawn above it, not in its tiles. */
  readonly lifted: Atom<ReadonlySet<ShapeId>> = atom("lifted", new Set());
  /** Shapes the eraser has passed over, drawn faint until it lifts. */
  readonly erasing: Atom<ReadonlySet<ShapeId>> = atom("erasing", new Set());
  readonly editing: Atom<ShapeId | null> = atom("editing", null);
  readonly brush: Atom<Box | null> = atom("brush", null);
  readonly own: Atom<OwnLive | null> = atom("own live", null);
  /** Undo and redo, as how many steps each has: for the buttons. */
  readonly steps: Atom<{ undo: number; redo: number }> = atom("steps", { undo: 0, redo: 0 });
  /** The view's size on screen. */
  viewport = { w: 1, h: 1 };

  setViewport(w: number, h: number) {
    this.viewport = { w, h };
  }
  /** Bumped when shapes change, after the index has them. */
  readonly version: Atom<number> = atom("version", 0);
  /** How many shapes are on the board. */
  readonly count: Atom<number> = atom("count", 0);

  private readonly index = new RBush<Indexed>();
  private readonly indexed = new Map<ShapeId, Indexed>();
  /** Told about each shape that changed, with where it was and is: the renderer re-paints just there. */
  private readonly onShape = new Set<(before: Box | null, after: Box | null, shape: Shape) => void>();
  private gesture: Gesture = { kind: "none" };
  private spaceHeld = false;
  private undoStack: RecordsDiff<Shape>[] = [];
  private redoStack: RecordsDiff<Shape>[] = [];
  private marked = true;
  /** The top and bottom of the stacking order so far (fractional indexes; "" when the board is empty). */
  private topIndex = "";
  private bottomIndex = "";

  constructor(connectTo: () => Promise<string | null>, cacheKey: string | null = null) {
    const { sideEffects } = this.store;
    sideEffects.registerAfterCreateHandler("shape", (shape) => this.indexShape(null, shape));
    sideEffects.registerAfterChangeHandler("shape", (before, after) => this.indexShape(before, after));
    sideEffects.registerAfterDeleteHandler("shape", (shape) => this.indexShape(shape, null));
    this.sync = new BoardSync(this.store, connectTo, cacheKey ? { key: cacheKey, read: readBoard, write: writeBoard } : null);
  }

  /** You, as the board knows you (it says, on arriving); the board puts its own name on what you add anyway. */
  get me() {
    return this.sync.you || "me";
  }

  /** Connected while it's on screen. */
  start() {
    this.sync.start();
  }

  stop() {
    this.sync.stop();
  }

  /** Told where a shape was and is, whenever one changes. */
  listen(listener: (before: Box | null, after: Box | null, shape: Shape) => void) {
    this.onShape.add(listener);
    return () => this.onShape.delete(listener);
  }

  private indexShape(before: Shape | null, after: Shape | null) {
    const shape = (after ?? before)!;
    const old = this.indexed.get(shape.id);
    if (old) this.index.remove(old);
    this.indexed.delete(shape.id);
    if (after) {
      const box = boundsOf(after);
      const item = { minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h, id: after.id };
      this.index.insert(item);
      this.indexed.set(after.id, item);
      if (!this.topIndex || after.index > this.topIndex) this.topIndex = after.index;
      if (!this.bottomIndex || after.index < this.bottomIndex) this.bottomIndex = after.index;
    } else {
      // Gone: off the selection, and out of anything it was part of.
      const selection = this.selection.get();
      if (selection.has(shape.id)) this.selection.set(new Set([...selection].filter((id) => id !== shape.id)));
      if (this.editing.get() === shape.id) this.editing.set(null);
    }
    for (const listener of this.onShape) listener(before && boundsOf(before), after && boundsOf(after), shape);
    this.version.update((v) => v + 1);
    if (this.count.get() !== this.indexed.size) this.count.set(this.indexed.size);
  }

  /** The shapes in a box on the board, bottom first. */
  shapesIn(box: Box): Shape[] {
    const found = this.index.search({ minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h });
    const shapes: Shape[] = [];
    for (const item of found) {
      const shape = this.store.get(item.id as Shape["id"]) as Shape | undefined;
      if (shape) shapes.push(shape);
    }
    return shapes.sort(byStacking);
  }

  /** The top shape under a point on the board, if any. */
  shapeAt(x: number, y: number): Shape | null {
    const slack = PICK_SLACK / this.camera.get().z;
    const near = this.shapesIn({ x: x - slack, y: y - slack, w: slack * 2, h: slack * 2 });
    for (let i = near.length - 1; i >= 0; i--) if (hits(near[i], x, y, slack)) return near[i];
    // Inside an outline with nothing else there: the smallest one round the point, as you'd mean it.
    let inside: Shape | null = null;
    for (const shape of near) {
      if (shape.kind !== "rect" && shape.kind !== "ellipse") continue;
      if (x < shape.x || y < shape.y || x > shape.x + shape.w || y > shape.y + shape.h) continue;
      if (!inside || shape.w * shape.h < (inside as typeof shape).w * (inside as typeof shape).h) inside = shape;
    }
    return inside;
  }

  get(id: ShapeId): Shape | undefined {
    return this.store.get(id as Shape["id"]) as Shape | undefined;
  }

  // Changes, and undoing them.

  /** Starts the next step to undo. */
  mark() {
    this.marked = true;
  }

  /** Changes the board as you: kept for undo, and sent on. */
  change(fn: () => void) {
    const diff = this.store.extractingChanges(fn);
    if (!Object.keys(diff.added).length && !Object.keys(diff.updated).length && !Object.keys(diff.removed).length) return;
    if (this.marked || !this.undoStack.length) {
      this.undoStack.push(diff);
      if (this.undoStack.length > MOST_HISTORY) this.undoStack.shift();
      this.marked = false;
    } else {
      this.undoStack[this.undoStack.length - 1] = squashRecordDiffs([this.undoStack[this.undoStack.length - 1], diff]);
    }
    this.redoStack = [];
    this.steps.set({ undo: this.undoStack.length, redo: 0 });
  }

  undo() {
    this.finishEditing();
    const diff = this.undoStack.pop();
    if (!diff) return;
    counted?.("undos");
    this.applyHistory(reverseRecordsDiff(diff));
    this.redoStack.push(diff);
    this.steps.set({ undo: this.undoStack.length, redo: this.redoStack.length });
  }

  redo() {
    const diff = this.redoStack.pop();
    if (!diff) return;
    counted?.("redos");
    this.applyHistory(diff);
    this.undoStack.push(diff);
    this.steps.set({ undo: this.undoStack.length, redo: this.redoStack.length });
  }

  /**
   * A step of history put back: only what's still there to change (someone
   * else may have taken a shape off since), and of a shape only the fields
   * that step changed, laid on the shape as it is now, so undoing your move
   * doesn't also undo the colour someone else gave it meanwhile.
   */
  private applyHistory(diff: RecordsDiff<Shape>) {
    const updated: RecordsDiff<Shape>["updated"] = {};
    for (const [id, [from, to]] of Object.entries(diff.updated) as [Shape["id"], [Shape, Shape]][]) {
      const now = this.store.get(id) as Shape | undefined;
      if (!now) continue;
      const fields: Record<string, unknown> = {};
      for (const key of Object.keys(to) as (keyof Shape)[]) if (from[key] !== to[key]) fields[key] = to[key];
      if (Object.keys(fields).length) updated[id] = [now, { ...now, ...fields } as Shape];
    }
    this.store.applyDiff(
      {
        added: diff.added,
        updated,
        removed: Object.fromEntries(Object.entries(diff.removed).filter(([id]) => this.store.has(id as Shape["id"]))) as RecordsDiff<Shape>["removed"],
      },
      { runCallbacks: true },
    );
    this.marked = true;
    this.selection.set(new Set([...this.selection.get()].filter((id) => this.store.has(id as Shape["id"]))));
  }

  put(shapes: Shape[]) {
    this.change(() => this.store.put(shapes));
  }

  update(id: ShapeId, fields: Partial<BoardShape>) {
    const shape = this.get(id);
    if (!shape) return;
    this.change(() => this.store.put([{ ...shape, ...fields } as Shape]));
  }

  remove(ids: Iterable<ShapeId>) {
    const present = [...ids].filter((id) => this.store.has(id as Shape["id"])) as Shape["id"][];
    if (present.length) this.change(() => this.store.remove(present));
  }

  /** A place in the stacking order above everything. */
  nextIndex(): string {
    const index: string = getIndexAbove((this.topIndex || null) as IndexKey | null);
    // Taken now, so two shapes added in one go don't share it.
    this.topIndex = index;
    return index;
  }

  // Selection.

  select(ids: Iterable<ShapeId>) {
    this.selection.set(new Set(ids));
  }

  selectAll() {
    this.tool.set("select");
    this.select(this.store.allRecords().map((shape) => shape.id));
  }

  deleteSelected() {
    const ids = [...this.selection.get()];
    if (!ids.length) return;
    counted?.("deletes");
    this.mark();
    this.remove(ids);
    this.mark();
    this.select([]);
  }

  /** Copies of the selection, a little down and right, selected. */
  duplicate() {
    const shapes = [...this.selection.get()].map((id) => this.get(id)).filter((shape): shape is Shape => !!shape);
    if (!shapes.length) return;
    counted?.("duplicates");
    this.paste(shapes, 24, undefined, false);
  }

  /** Shapes put on the board as new ones (copied from this board or another), `offset` from where they were. */
  paste(shapes: BoardShape[], offset: number, at?: { x: number; y: number }, count = true) {
    const box = boxAround(shapes.map((shape) => boundsOf(shape as Shape)));
    if (!box) return;
    if (count) counted?.("pastes");
    const dx = at ? at.x - (box.x + box.w / 2) : offset;
    const dy = at ? at.y - (box.y + box.h / 2) : offset;
    const indexes: string[] = getIndicesAbove((this.topIndex || null) as IndexKey | null, shapes.length);
    const copies = [...shapes]
      .sort(byStacking)
      .map((shape, i) => ({ ...shape, id: newId(), x: shape.x + dx, y: shape.y + dy, index: indexes[i], by: this.me }) as Shape);
    this.mark();
    this.put(copies);
    this.mark();
    this.select(copies.map((shape) => shape.id));
    this.tool.set("select");
  }

  /** The selection to the top, or the bottom. */
  restack(to: "front" | "back") {
    const shapes = [...this.selection.get()].map((id) => this.get(id)).filter((shape): shape is Shape => !!shape).sort(byStacking);
    if (!shapes.length) return;
    const indexes: string[] =
      to === "front"
        ? getIndicesAbove((this.topIndex || null) as IndexKey | null, shapes.length)
        : getIndicesBelow((this.bottomIndex || null) as IndexKey | null, shapes.length);
    this.mark();
    this.change(() => this.store.put(shapes.map((shape, i) => ({ ...shape, index: indexes[i] }) as Shape)));
    this.mark();
  }

  /** The style picked: what new shapes get, and what selected ones change to. */
  setStyle(fields: Partial<Style>) {
    this.style.update((style) => ({ ...style, ...fields }));
    const ids = [...this.selection.get()];
    if (!ids.length) return;
    this.mark();
    this.change(() => {
      const next: Shape[] = [];
      for (const id of ids) {
        const shape = this.get(id);
        if (!shape) continue;
        const update: Record<string, unknown> = {};
        if (fields.color && shape.kind !== "sticky") update.color = fields.color;
        if (fields.note && shape.kind === "sticky") update.color = fields.note;
        if (fields.size && "size" in shape) update.size = fields.size;
        if (fields.fill !== undefined && (shape.kind === "rect" || shape.kind === "ellipse")) update.fill = fields.fill;
        if (Object.keys(update).length) next.push({ ...shape, ...update } as Shape);
      }
      this.store.put(next);
    });
    this.mark();
  }

  setTool(tool: ToolId) {
    this.finishEditing();
    if (tool !== "select") this.select([]);
    this.tool.set(tool);
  }

  // The camera.

  toBoard(sx: number, sy: number) {
    const { x, y, z } = this.camera.get();
    return { x: sx / z + x, y: sy / z + y };
  }

  toScreen(wx: number, wy: number) {
    const { x, y, z } = this.camera.get();
    return { x: (wx - x) * z, y: (wy - y) * z };
  }

  panBy(dx: number, dy: number) {
    const camera = this.camera.get();
    this.camera.set(clampCamera({ ...camera, x: camera.x - dx / camera.z, y: camera.y - dy / camera.z }));
  }

  /** Zooms keeping the board point under (sx, sy) where it is on screen. */
  zoomAt(sx: number, sy: number, z: number) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    const at = this.toBoard(sx, sy);
    this.camera.set(clampCamera({ x: at.x - sx / next, y: at.y - sy / next, z: next }));
  }

  zoomBy(factor: number) {
    this.zoomAt(this.viewport.w / 2, this.viewport.h / 2, this.camera.get().z * factor);
  }

  /** Everything on the board in view, or the middle at 100% when it's empty. */
  fit() {
    const box = boxAround(this.store.allRecords().map(boundsOf));
    const { w, h } = this.viewport;
    if (!box) return this.camera.set({ x: -w / 2, y: -h / 2, z: 1 });
    // Clear of the tools: the bar along the top, and the toolbar and its colours along the bottom.
    const side = 48;
    const top = 72;
    const bottom = 150;
    const room = { w: Math.max(w - side * 2, 80), h: Math.max(h - top - bottom, 80) };
    const z = Math.min(1, Math.max(MIN_ZOOM, Math.min(room.w / Math.max(box.w, 1), room.h / Math.max(box.h, 1))));
    this.camera.set({ x: box.x + box.w / 2 - (side + room.w / 2) / z, y: box.y + box.h / 2 - (top + room.h / 2) / z, z });
  }

  // Pointers.

  setSpace(held: boolean) {
    this.spaceHeld = held;
  }

  /** What the cursor should look like over the board right now. */
  cursor(sx: number, sy: number): string {
    if (this.gesture.kind === "pan" || this.spaceHeld) return this.gesture.kind === "pan" ? "grabbing" : "grab";
    const tool = this.tool.get();
    if (tool === "hand") return "grab";
    if (tool === "select") {
      const handle = this.handleAt(sx, sy);
      if (handle) return { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" }[handle];
      return "default";
    }
    if (tool === "text") return "text";
    return "crosshair";
  }

  down(sx: number, sy: number, button: number, mods: { shift: boolean; touch: boolean; pen?: boolean; pressure?: number }) {
    this.finishEditing();
    const { x: wx, y: wy } = this.toBoard(sx, sy);
    const tool = this.tool.get();
    if (button === 1 || this.spaceHeld || tool === "hand") {
      this.gesture = { kind: "pan", sx, sy, camera: this.camera.get() };
      return;
    }
    if (button !== 0) return;
    switch (tool) {
      case "pen":
      case "marker": {
        const { color, size } = this.style.get();
        // A stylus's own pressure shapes the line; the highlighter keeps one width.
        const pen = !!mods.pen && tool === "pen";
        const first = pen ? [round(wx), round(wy), pressureOf(mods.pressure)] : [round(wx), round(wy)];
        this.own.set({ id: newId(), color, size, marker: tool === "marker", pen, points: first });
        this.sync.sendLive({ ...this.own.get()!, points: [...first] });
        this.gesture = { kind: "draw" };
        return;
      }
      case "eraser":
        this.gesture = { kind: "erase", marked: new Set() };
        this.eraseAt(wx, wy);
        return;
      case "rect":
      case "ellipse":
      case "arrow":
      case "line": {
        const { color, size, fill } = this.style.get();
        const id = newId();
        const base = { id, typeName: "shape" as const, x: round(wx), y: round(wy), index: this.nextIndex(), by: this.me };
        const shape =
          tool === "rect" || tool === "ellipse"
            ? { ...base, kind: tool, w: 1, h: 1, color, size, fill }
            : { ...base, kind: tool, dx: 0, dy: 0, color, size };
        this.mark();
        this.lifted.set(new Set([id]));
        this.put([shape as Shape]);
        this.gesture = { kind: "create", id, wx, wy };
        return;
      }
      case "text":
      case "sticky": {
        this.createText(tool, wx, wy);
        return;
      }
      case "select": {
        const handle = this.handleAt(sx, sy);
        const frame = this.selectionFrame();
        if (handle && frame) {
          this.mark();
          this.gesture = { kind: "resize", handle, frame, start: this.snapshotSelection() };
          this.lift([...this.selection.get()]);
          return;
        }
        const hit = this.shapeAt(wx, wy);
        const insideFrame = frame && wx >= frame.x && wy >= frame.y && wx <= frame.x + frame.w && wy <= frame.y + frame.h;
        const on = hit?.id ?? (insideFrame && this.selection.get().size > 1 ? [...this.selection.get()][0] : null);
        if (hit && !this.selection.get().has(hit.id)) {
          this.select(mods.shift ? [...this.selection.get(), hit.id] : [hit.id]);
        }
        this.gesture = { kind: "press", sx, sy, wx, wy, on, additive: mods.shift };
        return;
      }
    }
  }

  move(sx: number, sy: number, samples: Sample[]) {
    const { x: wx, y: wy } = this.toBoard(sx, sy);
    this.sync.sendCursor(round(wx), round(wy));
    const gesture = this.gesture;
    switch (gesture.kind) {
      case "pan": {
        const z = gesture.camera.z;
        this.camera.set(clampCamera({ ...gesture.camera, x: gesture.camera.x - (sx - gesture.sx) / z, y: gesture.camera.y - (sy - gesture.sy) / z }));
        return;
      }
      case "draw": {
        const own = this.own.get();
        if (!own) return;
        const added: number[] = [];
        const dims = own.pen ? 3 : 2;
        const last = { x: own.points[own.points.length - dims], y: own.points[own.points.length - dims + 1] };
        // Every point the pen reported since the last event, not just the last: fast curves stay round.
        for (const sample of samples.length ? samples : [{ x: sx, y: sy }]) {
          const at = this.toBoard(sample.x, sample.y);
          const gap = 1 / this.camera.get().z;
          if (Math.abs(at.x - last.x) < gap && Math.abs(at.y - last.y) < gap) continue;
          added.push(round(at.x), round(at.y));
          if (own.pen) added.push(pressureOf(sample.pressure));
          last.x = at.x;
          last.y = at.y;
        }
        if (!added.length || own.points.length / dims > BOARD_MAX_INK_POINTS * 4) return;
        // The same points grown in place (copying a long stroke's every move adds up); a new object so it's seen as changed.
        own.points.push(...added);
        this.own.set({ ...own });
        this.sync.sendLive({ ...own, points: added });
        return;
      }
      case "erase":
        for (const sample of samples.length ? samples : [{ x: sx, y: sy }]) {
          const at = this.toBoard(sample.x, sample.y);
          this.eraseAt(at.x, at.y);
        }
        return;
      case "press": {
        if (Math.hypot(sx - gesture.sx, sy - gesture.sy) < DRAG_START) return;
        if (gesture.on && this.selection.get().has(gesture.on)) {
          this.mark();
          this.gesture = { kind: "move", wx: gesture.wx, wy: gesture.wy, start: this.snapshotSelection() };
          this.lift([...this.selection.get()]);
        } else {
          this.gesture = { kind: "brush", wx: gesture.wx, wy: gesture.wy, before: gesture.additive ? new Set(this.selection.get()) : new Set(), additive: gesture.additive };
          if (!gesture.additive) this.select([]);
        }
        this.move(sx, sy, samples);
        return;
      }
      case "move": {
        const dx = round(wx - gesture.wx);
        const dy = round(wy - gesture.wy);
        this.place([...gesture.start.values()].map((shape) => ({ ...shape, x: shape.x + dx, y: shape.y + dy }) as Shape));
        return;
      }
      case "brush": {
        const box = { x: Math.min(gesture.wx, wx), y: Math.min(gesture.wy, wy), w: Math.abs(wx - gesture.wx), h: Math.abs(wy - gesture.wy) };
        this.brush.set(box);
        const touched = this.shapesIn(box).filter((shape) => touchedBy(shape, box)).map((shape) => shape.id);
        this.select(new Set([...gesture.before, ...touched]));
        return;
      }
      case "resize":
        this.resize(gesture, wx, wy);
        return;
      case "create": {
        const shape = this.get(gesture.id);
        if (!shape) return;
        let dx = wx - gesture.wx;
        let dy = wy - gesture.wy;
        if (shape.kind === "rect" || shape.kind === "ellipse") {
          this.change(() =>
            this.store.put([{ ...shape, x: round(Math.min(gesture.wx, wx)), y: round(Math.min(gesture.wy, wy)), w: Math.max(1, round(Math.abs(dx))), h: Math.max(1, round(Math.abs(dy))) } as Shape]),
          );
        } else if (shape.kind === "arrow" || shape.kind === "line") {
          // Shift keeps it level, upright, or at 45 degrees.
          if (this.shiftHeld) {
            const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            const length = Math.hypot(dx, dy);
            dx = Math.cos(angle) * length;
            dy = Math.sin(angle) * length;
          }
          this.change(() => this.store.put([{ ...shape, dx: round(dx), dy: round(dy) } as Shape]));
        }
        return;
      }
    }
  }

  shiftHeld = false;

  up() {
    const gesture = this.gesture;
    this.gesture = { kind: "none" };
    switch (gesture.kind) {
      case "draw":
        this.finishStroke();
        return;
      case "erase":
        this.erasing.set(new Set());
        this.lifted.set(new Set());
        this.mark();
        this.remove(gesture.marked);
        this.mark();
        return;
      case "press":
        if (!gesture.on && !gesture.additive) this.select([]);
        return;
      case "move":
      case "resize":
        this.lifted.set(new Set());
        this.mark();
        return;
      case "brush":
        this.brush.set(null);
        return;
      case "create": {
        this.lifted.set(new Set());
        const shape = this.get(gesture.id);
        // A click, not a drag: a shape of a sensible size where it was clicked.
        if (shape && (shape.kind === "rect" || shape.kind === "ellipse") && shape.w < 4 && shape.h < 4) {
          this.change(() => this.store.put([{ ...shape, x: shape.x - 60, y: shape.y - 40, w: 120, h: 80 } as Shape]));
        } else if (shape && (shape.kind === "arrow" || shape.kind === "line") && Math.hypot(shape.dx, shape.dy) < 4) {
          this.change(() => this.store.put([{ ...shape, dx: 120, dy: 0 } as Shape]));
        }
        this.mark();
        this.tool.set("select");
        this.select([gesture.id]);
        return;
      }
    }
  }

  /** Whatever the pointer was doing, dropped: a second finger came down to move the board instead. */
  abort() {
    const gesture = this.gesture;
    this.gesture = { kind: "none" };
    if (gesture.kind === "draw") {
      const own = this.own.get();
      this.own.set(null);
      if (own) this.sync.sendLive({ ...own, points: [], end: true });
    } else if (gesture.kind !== "none") {
      this.gesture = gesture;
      this.up();
    }
  }

  /** The pointer left the board (or the window lost it mid-gesture). */
  cancel() {
    if (this.gesture.kind !== "none") this.up();
    this.sync.sendCursor(null, null);
  }

  double(sx: number, sy: number) {
    const { x, y } = this.toBoard(sx, sy);
    const hit = this.shapeAt(x, y);
    if (hit && (hit.kind === "text" || hit.kind === "sticky")) return this.edit(hit.id);
    if (!hit && this.tool.get() === "select") this.createText("text", x, y);
  }

  wheel(sx: number, sy: number, dx: number, dy: number, zoom: boolean) {
    if (zoom) {
      const z = this.camera.get().z;
      this.zoomAt(sx, sy, z * Math.exp(-dy * 0.01));
    } else {
      this.panBy(-dx, -dy);
    }
  }

  // Tools at work.

  private finishStroke() {
    const own = this.own.get();
    this.own.set(null);
    if (!own) return;
    this.sync.sendLive({ ...own, points: [], end: true });
    const z = this.camera.get().z;
    const dims = own.pen ? 3 : 2;
    // Kept within a third of a pixel (as it was drawn) of the line drawn: a long scribble loses most of its points, none of its look.
    let points = simplify(own.points, 0.35 / z, dims);
    while (points.length / dims > BOARD_MAX_INK_POINTS) points = simplify(points, (inkWidth(own.size, own.marker) / 4) * (points.length / dims / BOARD_MAX_INK_POINTS), dims);
    const ox = points[0];
    const oy = points[1];
    const relative = points.map((value, i) => (i % dims === 2 ? value : value - (i % dims ? oy : ox)));
    const shape = {
      id: own.id,
      typeName: "shape",
      kind: "ink",
      x: ox,
      y: oy,
      index: this.nextIndex(),
      by: this.me,
      color: own.color,
      size: own.size,
      marker: own.marker,
      pen: own.pen,
      points: encodeInk(relative, own.pen),
    } as Shape;
    this.mark();
    this.put([shape]);
    this.mark();
  }

  private eraseAt(x: number, y: number) {
    if (this.gesture.kind !== "erase") return;
    const slack = 8 / this.camera.get().z;
    const marked = this.gesture.marked;
    let added = false;
    for (const shape of this.shapesIn({ x: x - slack, y: y - slack, w: slack * 2, h: slack * 2 })) {
      if (!marked.has(shape.id) && hits(shape, x, y, slack)) {
        marked.add(shape.id);
        added = true;
      }
    }
    if (added) {
      this.erasing.set(new Set(marked));
      this.lifted.set(new Set(marked));
    }
  }

  private createText(kind: "text" | "sticky", x: number, y: number) {
    const { color, size, note } = this.style.get();
    const id = newId();
    const base = { id, typeName: "shape" as const, index: this.nextIndex(), by: this.me };
    const shape =
      kind === "sticky"
        ? { ...base, kind, x: round(x - NOTE_SIDE / 2), y: round(y - NOTE_SIDE / 2), w: NOTE_SIDE, text: "", color: note }
        : { ...base, kind, x: round(x), y: round(y - 14), w: 0, text: "", color, size };
    this.mark();
    this.put([shape as Shape]);
    this.edit(id);
  }

  /** Starts typing into a text or note. */
  edit(id: ShapeId) {
    this.tool.set("select");
    this.select([id]);
    this.lifted.set(new Set([id]));
    this.editing.set(id);
    this.mark();
  }

  /** Done typing: an empty text goes, an empty note stays (a note is a note). */
  finishEditing() {
    const id = this.editing.get();
    if (!id) return;
    transact(() => {
      this.editing.set(null);
      this.lifted.set(new Set());
    });
    const shape = this.get(id);
    if (shape?.kind === "text" && !shape.text.trim()) {
      this.remove([id]);
      this.select([]);
    }
    this.mark();
  }

  /** What's typed, as it's typed. */
  type(id: ShapeId, text: string) {
    const shape = this.get(id);
    if (!shape || (shape.kind !== "text" && shape.kind !== "sticky")) return;
    this.change(() => this.store.put([{ ...shape, text } as Shape]));
  }

  private lift(ids: ShapeId[]) {
    this.lifted.set(new Set(ids));
  }

  private snapshotSelection() {
    const start = new Map<ShapeId, Shape>();
    for (const id of this.selection.get()) {
      const shape = this.get(id);
      if (shape) start.set(id, shape);
    }
    return start;
  }

  /** The box round what's selected. */
  selectionFrame(): Box | null {
    const shapes = [...this.selection.get()].map((id) => this.get(id)).filter((shape): shape is Shape => !!shape);
    if (shapes.length === 1) return frameOf(shapes[0]);
    return boxAround(shapes.map(frameOf));
  }

  /** The selection's handle under a point on screen. */
  handleAt(sx: number, sy: number): Handle | null {
    if (this.tool.get() !== "select" || this.editing.get()) return null;
    const frame = this.selectionFrame();
    if (!frame) return null;
    const a = this.toScreen(frame.x, frame.y);
    const b = this.toScreen(frame.x + frame.w, frame.y + frame.h);
    const small = b.x - a.x < 24 || b.y - a.y < 24;
    for (const handle of HANDLES) {
      if (small && handle.length === 1) continue;
      const hx = handle.includes("w") ? a.x : handle.includes("e") ? b.x : (a.x + b.x) / 2;
      const hy = handle.includes("n") ? a.y : handle.includes("s") ? b.y : (a.y + b.y) / 2;
      if (Math.abs(sx - hx) <= HANDLE && Math.abs(sy - hy) <= HANDLE) return handle;
    }
    return null;
  }

  /** The selection scaled from the side or corner opposite the handle. */
  private resize(gesture: Extract<Gesture, { kind: "resize" }>, wx: number, wy: number) {
    const { frame, handle, start } = gesture;
    const anchorX = handle.includes("w") ? frame.x + frame.w : frame.x;
    const anchorY = handle.includes("n") ? frame.y + frame.h : frame.y;
    const fromX = handle.includes("w") ? frame.x : frame.x + frame.w;
    const fromY = handle.includes("n") ? frame.y : frame.y + frame.h;
    let sx = handle === "n" || handle === "s" ? 1 : (wx - anchorX) / (fromX - anchorX || 1);
    let sy = handle === "e" || handle === "w" ? 1 : (wy - anchorY) / (fromY - anchorY || 1);
    const single = start.size === 1 ? [...start.values()][0] : null;
    // Corners keep the proportions when shift is held, and always for notes and text.
    const keep = this.shiftHeld || (single && (single.kind === "sticky" || (single.kind === "text" && handle.length === 2)));
    if (keep && handle.length === 2) {
      const s = Math.max(Math.abs(sx), Math.abs(sy));
      sx = s * Math.sign(sx || 1);
      sy = s * Math.sign(sy || 1);
    }
    const mx = (value: number) => anchorX + (value - anchorX) * sx;
    const my = (value: number) => anchorY + (value - anchorY) * sy;
    const next: Shape[] = [];
    for (const shape of start.values()) {
      switch (shape.kind) {
        case "ink": {
          const dims = shape.pen ? 3 : 2;
          const points = inkPointsOf(shape).map((value, i) => (i % dims === 2 ? value : i % dims ? value * sy : value * sx));
          next.push({ ...shape, x: round(mx(shape.x)), y: round(my(shape.y)), points: encodeInk(points, shape.pen) } as Shape);
          break;
        }
        case "rect":
        case "ellipse": {
          const x1 = mx(shape.x);
          const x2 = mx(shape.x + shape.w);
          const y1 = my(shape.y);
          const y2 = my(shape.y + shape.h);
          next.push({ ...shape, x: round(Math.min(x1, x2)), y: round(Math.min(y1, y2)), w: Math.max(1, round(Math.abs(x2 - x1))), h: Math.max(1, round(Math.abs(y2 - y1))) } as Shape);
          break;
        }
        case "arrow":
        case "line":
          next.push({ ...shape, x: round(mx(shape.x)), y: round(my(shape.y)), dx: round(shape.dx * sx), dy: round(shape.dy * sy) } as Shape);
          break;
        case "text": {
          // A side handle on one text sets where it wraps; otherwise it moves with the rest.
          if (single && (handle === "e" || handle === "w")) {
            const width = Math.max(24, round(layoutOf(shape).width * Math.abs(sx)));
            next.push({ ...shape, w: width, x: handle === "w" ? round(anchorX - width) : shape.x } as Shape);
          } else {
            next.push({ ...shape, x: round(Math.min(mx(shape.x), mx(shape.x + layoutOf(shape).width))), y: round(Math.min(my(shape.y), my(shape.y + layoutOf(shape).height))) } as Shape);
          }
          break;
        }
        case "sticky": {
          if (single) {
            const side = Math.max(80, Math.min(1200, round(shape.w * Math.abs(sx))));
            next.push({ ...shape, w: side, x: round(sx < 0 ? anchorX - side : Math.min(anchorX, mx(shape.x))), y: round(sy < 0 ? anchorY - side : Math.min(anchorY, my(shape.y))) } as Shape);
          } else {
            next.push({ ...shape, x: round(mx(shape.x + shape.w / 2) - shape.w / 2), y: round(my(shape.y + shape.w / 2) - shape.w / 2) } as Shape);
          }
          break;
        }
      }
    }
    this.place(next);
  }

  /**
   * Where a drag or a resize puts shapes, laid on them as they are now: one
   * someone else took off meanwhile stays off (and is let go of), and what
   * they changed meanwhile, its colour or its text, stays as they made it.
   */
  private place(next: Shape[]) {
    const kept: Shape[] = [];
    for (const shape of next) {
      const now = this.get(shape.id);
      if (!now) continue;
      const placed: Record<string, unknown> = { ...now };
      for (const key of PLACE_FIELDS) if (key in shape) placed[key] = (shape as unknown as Record<string, unknown>)[key];
      kept.push(placed as unknown as Shape);
    }
    if (kept.length < next.length) this.select([...this.selection.get()].filter((id) => this.store.has(id as Shape["id"])));
    if (kept.length) this.change(() => this.store.put(kept));
  }
}

/** What moving or resizing a shape changes; everything else about it is left as it is now. */
const PLACE_FIELDS = ["x", "y", "w", "h", "dx", "dy", "points"] as const;

/** To a tenth: plenty on a board, and a short message. */
export const round = (value: number) => Math.round(value * 10) / 10;

const clampCamera = (camera: Camera): Camera => ({
  ...camera,
  x: Math.max(-BOARD_EXTENT, Math.min(BOARD_EXTENT, camera.x)),
  y: Math.max(-BOARD_EXTENT, Math.min(BOARD_EXTENT, camera.y)),
});

/** A stylus's pressure, 0 to 1; one that reports none (or a mouse) is taken as pressing half way. */
const pressureOf = (value: number | undefined) => (value && value > 0 ? Math.round(value * 100) / 100 : 0.5);
