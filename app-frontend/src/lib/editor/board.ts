import atlas from "shared-protocol/catalog/atlas.json";
import artJson from "shared-protocol/catalog/art.json";
import { attach, planWrongs, roomAt, type Rect } from "shared-protocol/plan";
import { artOf, frameOf, stretched } from "shared-protocol/frames";
import type { LayoutItem, OfficeLayout } from "shared-protocol/layout";
import { fitGrounds } from "shared-protocol/grounds";
import type { EditorPiece } from "./protocol";
import {
  addItem,
  addItems,
  addRoom,
  DESK_CHAIR,
  DESK_STEP,
  deskItem,
  groupOffsets,
  deskFrame,
  deskKey,
  footprint,
  interior,
  isDesk,
  itemsIn,
  MEETING,
  moveItems,
  ownerOf,
  withChairs,
  movePiece,
  piecesWithRug,
  withWhatsOnRugs,
  addArea,
  AREA_PRESETS,
  areaSpot,
  carpetCanGo,
  carpetRect,
  itemsOnCarpet,
  moveCarpet,
  moveRoom,
  resizeRoom,
  ROOM_PRESETS,
  roomOf,
  TILE,
  woodOf,
  FLOOR_COLORS,
  CATALOG_BY_ID,
  deskRun,
  extendDesks,
  hangingOff,
  fitsIn,
  givesWay,
  resizeCarpet,
  roomLimit,
  isTable,
  resizeTable,
  tableChairs,
  tableCols,
  TABLE_LIMITS,
  type Side,
} from "./model";
import { change, editor, select, stopPlacing, type EditorState } from "./store";
import type { DeskGroup, DeskWood } from "./model";

// The office editor's map: the draft's floor drawn as the office will have
// it (its walls painted, everything on it from the atlas), and what you do to
// it with the pointer. Drawn on a 2D canvas, only when something changed or
// is moving; React draws only the panels round it.

const FRAMES = atlas.frames as unknown as Record<string, [number, number, number, number]>;
const ART = artJson as unknown as Record<string, [number, number, number, number]>;
const ITEMS_IMAGE = `/${atlas.image}`;
const MIN_ZOOM = 0.2;
/** How far past the grounds the editor looks, in tiles: land the building can grow onto. */
const LAND = 24;
/** How far something on the floor can hang off the grounds' edge (a tree's canopy), in pixels: the floor's picture takes it in. */
const OVERHANG = 4 * TILE;
const MAX_ZOOM = 4;
/** How far a press moves before it's a drag, in screen pixels. */
const SLOP = 4;
const HANDLE = 10;

type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const CURSORS: Record<Handle, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };

type Hit =
  | { kind: "handle"; handle: Handle }
  | { kind: "entry"; id: string }
  | { kind: "piece"; key: string }
  | { kind: "carpet"; room: string; index: number }
  | { kind: "room"; id: string }
  | { kind: "ground" };

/** A carpet being moved: where it was and where it's going, its picture to carry, and what stands on it. */
type CarpetMove = { room: string; index: number; from: Rect; to: Rect; cut: HTMLCanvasElement | null; floor: string; items: Set<string> };
/** A carpet made bigger or smaller: the room's floor where it no longer is, its own pattern where it now is. */
type CarpetSize = { room: string; index: number; from: Rect; rect: Rect; tile: CanvasPattern | null; floor: string };

type Drag =
  | { kind: "press"; hit: Hit; sx: number; sy: number; wx: number; wy: number; shift: boolean; pan: boolean }
  | { kind: "pan"; sx: number; sy: number; camX: number; camY: number }
  | { kind: "items"; ids: string[]; wx: number; wy: number; dx: number; dy: number; ok: boolean; at?: string }
  | { kind: "piece"; key: string; keys: string[]; wx: number; wy: number; dx: number; dy: number }
  | { kind: "room"; id: string; from: Rect; grab: [number, number]; rect: Rect | null; cut: HTMLCanvasElement | null; items: Set<string>; span: Rect; with: string[]; checked?: { key: string; ok: boolean } }
  | { kind: "resize"; id: string; handle: Handle; from: Rect; rect: Rect; valid: boolean; wx: number; wy: number }
  | { kind: "marquee"; x0: number; y0: number; x1: number; y1: number }
  | { kind: "extend"; ids: string[]; side: Side; steps: number; wx: number; wy: number; run: ReturnType<typeof deskRun>; ok: boolean }
  | { kind: "stretch"; id: string; side: "e" | "w"; from: number; cols: number; wx: number; ok: boolean }
  | ({ kind: "carpet"; wx: number; wy: number } & CarpetMove)
  | ({ kind: "carpetSize"; handle: Handle; wx: number; wy: number } & CarpetSize);

/** What the selection can be pulled out by, and where. A room is resized; desks get more beside them; a table gets longer. */
type Grips = { box: Box; handles: Handle[]; kind: "room" | "desks" | "table" | "carpet" };

/** A line two things are lined up on, while one is dragged: x or y, and how far it runs. */
type Guide = { axis: "x" | "y"; at: number; from: number; to: number };

/** Something just changed by a drag, drawn where it was let go until the floor worked out with it arrives. */
type Pending = {
  layout: OfficeLayout;
  items?: { ids: Set<string>; dx: number; dy: number };
  piece?: { keys: string[]; dx: number; dy: number };
  room?: { from: Rect; to: Rect; cut: HTMLCanvasElement | null; items: Set<string>; span: Rect };
  carpet?: CarpetMove;
  carpetSize?: CarpetSize;
  /** Things not drawn until the floor arrives (desks taken off a run, a table made longer), and what's drawn instead. */
  hide?: Set<string>;
  ghosts?: Array<{ frame: string; x: number; y: number }>;
};

type Box = { x: number; y: number; w: number; h: number };
type Camera = { x: number; y: number; zoom: number };
/** The map's edges hidden under the panels floating over it, in screen pixels. */
export type Insets = { left: number; top: number; right: number; bottom: number };

export interface BoardView {
  /** Where the selection is on the screen, for the toolbar over it; null when nothing is, or while it's dragged. */
  selection: Box | null;
  /** Something being dragged, resized or put down. */
  busy: boolean;
  zoom: number;
}

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const back = (t: number) => {
  const c = 1.4;
  const x = Math.min(1, Math.max(0, t)) - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
};
const union = (boxes: Box[]): Box | null => {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
const rectBox = ([x0, y0, x1, y1]: Rect): Box => ({ x: x0 * TILE, y: y0 * TILE, w: (x1 - x0 + 1) * TILE, h: (y1 - y0 + 1) * TILE });
const within = (box: Box, x: number, y: number, pad = 0) => x >= box.x - pad && x <= box.x + box.w + pad && y >= box.y - pad && y <= box.y + box.h + pad;

function pieceBox(piece: { frame: string; x: number; y: number }): Box {
  const art = artOf(ART, piece.frame);
  const frame = frameOf(FRAMES, piece.frame);
  if (art) return { x: piece.x + art[0], y: piece.y + art[1], w: Math.max(1, art[2] - art[0]), h: Math.max(1, art[3] - art[1]) };
  return { x: piece.x, y: piece.y, w: frame?.[2] ?? TILE, h: frame?.[3] ?? TILE };
}

/** A table's parts at a length, as frames: what it'll look like, drawn before the floor is worked out with it. */
function tableParts(item: string, x: number, y: number, cols: number): Array<{ frame: string; x: number; y: number }> {
  const entry = CATALOG_BY_ID.get(item);
  if (!entry) return [];
  return stretched(entry, x, y, cols).map((part) => ({ frame: part.item.id as string, x: part.x, y: part.y }));
}

/**
 * A table being made longer or shorter, with its chairs following it, as
 * frames in the order they're drawn (the chairs behind it, the table, the
 * chairs in front), and the things on the floor they stand in for.
 */
function stretchedTable(layout: OfficeLayout, id: string, cols: number, dx: number): { hide: string[]; ghosts: Array<{ frame: string; x: number; y: number }> } {
  const entry = layout.items.find((item) => item.id === id);
  if (!entry) return { hide: [], ghosts: [] };
  const next = resizeTable(layout, id, cols, dx);
  const table = next.items.find((item) => item.id === id) ?? entry;
  const chairs = tableChairs(next, table).flat();
  const frame = (chair: LayoutItem) => ({ frame: chair.item, x: chair.x, y: chair.y });
  return {
    hide: [id, ...tableChairs(layout, entry).flat().map((chair) => chair.id)],
    ghosts: [
      ...chairs.filter((chair) => chair.y < table.y).map(frame),
      ...tableParts(entry.item, table.x, table.y, cols),
      ...chairs.filter((chair) => chair.y >= table.y).map(frame),
    ],
  };
}

/** The tile a point in the world is on, as a key. */
const tileKey = (x: number, y: number) => `${Math.floor(x / TILE)},${Math.floor(y / TILE)}`;

export class Board {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private width = 0;
  private height = 0;
  private cam = { x: 0, y: 0, zoom: 1 };
  private camTween: { from: Camera; to: Camera; at: number } | null = null;
  private image = new Image();
  private imageReady = false;
  /** What's drawn: the latest worked-out draft whose walls are painted too. */
  private shown: { layout: OfficeLayout; pieces: EditorPiece[]; byKey: Map<string, EditorPiece>; walls: HTMLCanvasElement; built: object } | null = null;
  private oldWalls: { canvas: HTMLCanvasElement; at: number; dx: number; dy: number } | null = null;
  /** The grass past the grounds, as a pattern: taken from the grounds' own corner. */
  private land: { pattern: CanvasPattern; walls: HTMLCanvasElement } | null = null;
  private motion = new Map<string, { fromX: number; fromY: number; at: number; kind: "drop" | "slide" | "hop" }>();
  private leaving: Array<{ piece: EditorPiece; at: number }> = [];
  private drag: Drag | null = null;
  private pending: Pending | null = null;
  private springs: Array<{ cut: HTMLCanvasElement | null; from: Box; to: Box; at: number }> = [];
  private hover: Hit | null = null;
  private pointer: { x: number; y: number } | null = null;
  private grid = 0;
  private frame = 0;
  private dirty = true;
  private fitted = false;
  private colors = { ink: "#111", paper: "#fff", signal: "#ff5a1f", ground: "#eee", muted: "#888" };
  private lastView = "";
  private unsubscribe: () => void;
  private resize: ResizeObserver;
  private spaceHeld = false;
  private insets: Insets = { left: 0, top: 0, right: 0, bottom: 0 };
  /** Where a pinch or Ctrl and the wheel is taking the zoom, eased there a frame at a time. */
  private zoomAim: { zoom: number; sx: number; sy: number } | null = null;
  /** A pan let go of while moving: it carries on, slowing. */
  private glide: { vx: number; vy: number } | null = null;
  private panTrail: Array<{ x: number; y: number; t: number }> = [];
  private lastFrame = 0;
  /** The floor drawn once, when nothing on it is moving: panning and zooming draw just this. */
  private scene: { canvas: HTMLCanvasElement; built: object; walls: HTMLCanvasElement } | null = null;
  /** Each frame's opacity on the atlas, for picking a thing by its own pixels. */
  private alpha: { data: Uint8ClampedArray; width: number } | null = null;
  private masks = new Map<string, HTMLCanvasElement>();
  private rings = [document.createElement("canvas"), document.createElement("canvas")];
  private guides: Guide[] = [];
  /** While something's dragged: what it's lined up against. */
  private alignTo: { moving: Box; others: Box[] } | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private onView: (view: BoardView) => void,
    /** Only shown (a preview): nothing to click, drag or press, and always the whole building. */
    private still = false,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.image.onload = () => {
      this.imageReady = true;
      this.readAlpha();
      this.invalidate();
    };
    this.image.src = ITEMS_IMAGE;
    this.readColors();
    this.unsubscribe = editor.subscribe(() => this.sync());
    this.resize = new ResizeObserver(() => this.measure());
    this.resize.observe(canvas);
    this.measure();
    if (!still) this.listen();
    this.sync();
  }

  private listen() {
    const canvas = this.canvas;
    canvas.addEventListener("pointerdown", this.down);
    canvas.addEventListener("pointermove", this.move);
    canvas.addEventListener("pointerup", this.up);
    canvas.addEventListener("pointercancel", this.cancel);
    canvas.addEventListener("pointerleave", this.leave);
    canvas.addEventListener("wheel", this.wheel, { passive: false });
    canvas.addEventListener("dblclick", this.doubleClick);
    canvas.addEventListener("contextmenu", this.noMenu);
    window.addEventListener("keydown", this.keys);
    window.addEventListener("keyup", this.keys);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.unsubscribe();
    this.resize.disconnect();
    this.canvas.removeEventListener("pointerdown", this.down);
    this.canvas.removeEventListener("pointermove", this.move);
    this.canvas.removeEventListener("pointerup", this.up);
    this.canvas.removeEventListener("pointercancel", this.cancel);
    this.canvas.removeEventListener("pointerleave", this.leave);
    this.canvas.removeEventListener("wheel", this.wheel);
    this.canvas.removeEventListener("dblclick", this.doubleClick);
    this.canvas.removeEventListener("contextmenu", this.noMenu);
    window.removeEventListener("keydown", this.keys);
    window.removeEventListener("keyup", this.keys);
  }

  /** The theme changed: the outlines and labels follow it. */
  readColors() {
    const style = getComputedStyle(this.canvas);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    this.colors = {
      ink: read("--ui-foreground", "#111"),
      paper: read("--ui-card", "#fff"),
      signal: read("--ui-signal", "#ff5a1f"),
      ground: read("--ui-muted", "#eee"),
      muted: read("--ui-muted-foreground", "#888"),
    };
    this.invalidate();
  }

  // ---------- the camera ----------

  private measure() {
    const box = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.width = box.width;
    this.height = box.height;
    this.canvas.width = Math.round(box.width * this.dpr);
    this.canvas.height = Math.round(box.height * this.dpr);
    if ((!this.fitted || this.still) && this.shown) this.fit(false);
    else this.cam = this.clampCam(this.cam);
    this.invalidate();
  }

  private toWorld(sx: number, sy: number) {
    return { x: this.cam.x + sx / this.cam.zoom, y: this.cam.y + sy / this.cam.zoom };
  }

  private toScreen(wx: number, wy: number) {
    return { x: (wx - this.cam.x) * this.cam.zoom, y: (wy - this.cam.y) * this.cam.zoom };
  }

  /** The grounds, in pixels: the camera never shows past them. */
  private grounds(): [number, number] | null {
    const layout = this.shown?.layout ?? editor.get().layout;
    return layout ? [layout.plan.size[0] * TILE, layout.plan.size[1] * TILE] : null;
  }

  /** What the editor can look at: the grounds and the land round them, [x, y, w, h] in pixels. */
  private lookable(): [number, number, number, number] | null {
    const grounds = this.grounds();
    if (!grounds) return null;
    const pad = LAND * TILE;
    return [-pad, -pad, grounds[0] + 2 * pad, grounds[1] + 2 * pad];
  }

  /** As far out as the grounds and the land round them still fill the whole view. */
  private minZoom() {
    const box = this.lookable();
    if (!box || !this.width || !this.height) return MIN_ZOOM;
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.width / box[2], this.height / box[3]));
  }

  /** A camera kept over the grounds and the land round them: zoomed in enough to fill the view, never past their edge. */
  private clampCam(next: Camera): Camera {
    const box = this.lookable();
    if (!box || !this.width || !this.height) return next;
    const zoom = Math.min(MAX_ZOOM, Math.max(this.minZoom(), next.zoom));
    const [vw, vh] = [this.width / zoom, this.height / zoom];
    const [bx, by, bw, bh] = box;
    const x = vw >= bw ? bx + (bw - vw) / 2 : Math.min(Math.max(next.x, bx), bx + bw - vw);
    const y = vh >= bh ? by + (bh - vh) / 2 : Math.min(Math.max(next.y, by), by + bh - vh);
    return { x, y, zoom };
  }

  private setCamera(next: { x: number; y: number; zoom: number }, animate: boolean) {
    this.zoomAim = null;
    this.glide = null;
    const to = this.clampCam(next);
    if (animate && !reduced()) this.camTween = { from: { ...this.cam }, to, at: performance.now() };
    else {
      this.camTween = null;
      this.cam = to;
    }
    this.invalidate();
  }

  /** The whole building in view, with some grounds round it. */
  fit(animate = true) {
    const layout = this.shown?.layout ?? editor.get().layout;
    if (!layout || !this.width || !this.height) return;
    const rects = layout.plan.rooms.map((room) => room.rect);
    const x0 = Math.min(...rects.map((r) => r[0])) - 3;
    const y0 = Math.min(...rects.map((r) => r[1])) - 3;
    const x1 = Math.max(...rects.map((r) => r[2])) + 4;
    const y1 = Math.max(...rects.map((r) => r[3])) + 4;
    const w = (x1 - x0) * TILE;
    const h = (y1 - y0) * TILE;
    const view = this.visible();
    const zoom = Math.min(MAX_ZOOM, Math.max(this.minZoom(), Math.min(view.w / w, view.h / h)));
    this.fitted = true;
    this.setCamera({ x: x0 * TILE + w / 2 - (view.x + view.w / 2) / zoom, y: y0 * TILE + h / 2 - (view.y + view.h / 2) / zoom, zoom }, animate);
  }

  /** The part of the map not under a panel. */
  private visible() {
    const { left, top, right, bottom } = this.insets;
    const w = Math.max(160, this.width - left - right);
    const h = Math.max(160, this.height - top - bottom);
    return { x: left, y: top, w, h };
  }

  /** The panels over the map moved: fitting and showing keep clear of them. */
  setInsets(insets: Insets) {
    const was = this.insets;
    this.insets = insets;
    if (this.fitted && this.shown && (was.left !== insets.left || was.right !== insets.right)) this.fit(true);
  }

  /** Closer or further, about the middle of the view. */
  zoomBy(factor: number) {
    const zoom = Math.min(MAX_ZOOM, Math.max(this.minZoom(), (this.zoomAim?.zoom ?? this.cam.zoom) * factor));
    const view = this.visible();
    const [cx, cy] = [view.x + view.w / 2, view.y + view.h / 2];
    const middle = this.toWorld(cx, cy);
    this.setCamera({ x: middle.x - cx / zoom, y: middle.y - cy / zoom, zoom }, true);
  }

  /** A place on the floor brought into view: a problem being shown. */
  show(box: Box) {
    const zoom = Math.max(this.cam.zoom, 1);
    const view = this.visible();
    this.setCamera({ x: box.x + box.w / 2 - (view.x + view.w / 2) / zoom, y: box.y + box.h / 2 - (view.y + view.h / 2) / zoom, zoom }, true);
  }

  // ---------- following the draft ----------

  private sync() {
    const state = editor.get();
    const built = state.built;
    const walls = state.walls;
    if (built && walls && built !== this.shown?.built && walls.rows === built.shell.rows.join("\n")) this.adopt(state, built, walls.canvas);
    this.invalidate();
  }

  /** A new draft to draw: what moved slides there, what's new drops in, what's gone lifts off, new walls fade over the old. */
  private adopt(state: EditorState, built: NonNullable<EditorState["built"]>, walls: HTMLCanvasElement) {
    const now = performance.now();
    const before = this.shown;
    const animate = !!before && !reduced();
    const pending = this.pending;
    // The grounds grew or gave land back, so the grid starts somewhere else in the world: what was drawn, and the
    // camera, move with it, so nothing on screen jumps.
    const [ax, ay] = before?.layout.plan.at ?? [0, 0];
    const [bx, by] = built.layout.plan.at ?? [0, 0];
    const [sx, sy] = [(ax - bx) * TILE, (ay - by) * TILE];
    if (sx || sy) {
      this.cam = { ...this.cam, x: this.cam.x + sx, y: this.cam.y + sy };
      if (this.camTween) {
        const { from, to } = this.camTween;
        this.camTween = { ...this.camTween, from: { ...from, x: from.x + sx, y: from.y + sy }, to: { ...to, x: to.x + sx, y: to.y + sy } };
      }
      for (const motion of this.motion.values()) [motion.fromX, motion.fromY] = [motion.fromX + sx, motion.fromY + sy];
      for (const one of this.leaving) one.piece = { ...one.piece, x: one.piece.x + sx, y: one.piece.y + sy };
    }
    const moved = (piece: EditorPiece): EditorPiece => (sx || sy ? { ...piece, x: piece.x + sx, y: piece.y + sy } : piece);
    if (before && before.walls !== walls && animate) this.oldWalls = { canvas: before.walls, at: now, dx: sx, dy: sy };
    const byKey = new Map(built.pieces.map((piece) => [piece.key, piece]));
    if (before && animate) {
      for (const piece of built.pieces) {
        // Already drawn where it lands, while the floor was worked out.
        if (pending?.ghosts && (!before.byKey.has(piece.key) || (piece.entry && pending.hide?.has(piece.entry)))) continue;
        const old = before.byKey.get(piece.key);
        if (!old) {
          this.motion.set(piece.key, { fromX: piece.x, fromY: piece.y - 10, at: now, kind: "drop" });
          continue;
        }
        const drawn = moved(this.offsetOf(old, pending));
        if (drawn.x !== piece.x || drawn.y !== piece.y) this.motion.set(piece.key, { fromX: drawn.x, fromY: drawn.y, at: now, kind: "slide" });
        else if (old.frame !== piece.frame) this.motion.set(piece.key, { fromX: piece.x, fromY: piece.y - 4, at: now, kind: "hop" });
      }
      for (const old of before.pieces) if (!byKey.has(old.key) && !(old.entry && pending?.hide?.has(old.entry))) this.leaving.push({ piece: moved(this.offsetOf(old, pending)), at: now });
    }
    this.shown = { layout: built.layout, pieces: built.pieces, byKey, walls, built };
    if (pending && (built.layout === pending.layout || built.layout === state.layout)) this.pending = null;
    if (!this.fitted) this.fit(false);
  }

  /** Where a piece is drawn while a change to it is on its way. */
  private offsetOf(piece: EditorPiece, pending: Pending | null = this.pending): EditorPiece {
    if (!pending) return piece;
    if (pending.items && piece.entry && pending.items.ids.has(piece.entry)) return { ...piece, x: piece.x + pending.items.dx, y: piece.y + pending.items.dy };
    if (pending.piece && pending.piece.keys.includes(piece.key)) return { ...piece, x: piece.x + pending.piece.dx, y: piece.y + pending.piece.dy };
    if (pending.room && piece.entry && pending.room.items.has(piece.entry)) {
      const [dx, dy] = [(pending.room.to[0] - pending.room.from[0]) * TILE, (pending.room.to[1] - pending.room.from[1]) * TILE];
      return { ...piece, x: piece.x + dx, y: piece.y + dy };
    }
    return piece;
  }

  // ---------- what's where ----------

  private entryBox(id: string): Box | null {
    if (!this.shown) return null;
    return union(this.shown.pieces.filter((piece) => piece.entry === id).map((piece) => pieceBox(this.offsetOf(piece))));
  }

  private selectionBox(state = editor.get()): Box | null {
    const selection = state.selection;
    if (!selection || !this.shown) return null;
    if (selection.kind === "room") {
      const drag = this.drag;
      if (drag?.kind === "resize" && drag.id === selection.id) return rectBox(drag.rect);
      // The draft's room: where it's been put, even before its walls are painted there.
      const room = state.layout && roomOf(state.layout, selection.id);
      return room ? rectBox(room.rect) : null;
    }
    if (selection.kind === "items") return union(selection.ids.map((id) => this.entryBox(id)).filter((box): box is Box => !!box));
    if (selection.kind === "carpet") {
      const drag = this.drag;
      if (drag?.kind === "carpet") return rectBox(drag.to);
      if (drag?.kind === "carpetSize") return rectBox(drag.rect);
      if (this.pending?.carpetSize) return rectBox(this.pending.carpetSize.rect);
      const room = state.layout && roomOf(state.layout, selection.room);
      const rect = room && carpetRect(room, selection.index);
      return rect ? rectBox(rect) : null;
    }
    const piece = this.shown.byKey.get(selection.key);
    return piece ? pieceBox(this.offsetOf(piece)) : null;
  }

  /**
   * What the selection can be pulled out by: a room by its sides and corners,
   * desks by their sides (more desks beside them), a meeting table by its
   * ends (a longer table). Nothing else grows, so nothing else has handles.
   */
  private grips(state = editor.get()): Grips | null {
    const selection = state.selection;
    const layout = state.layout;
    if (!selection || !layout || !this.shown) return null;
    if (selection.kind === "room") {
      const room = roomOf(layout, selection.id);
      return room ? { box: rectBox(room.rect), handles: HANDLES, kind: "room" } : null;
    }
    if (selection.kind === "carpet") {
      const box = this.selectionBox(state);
      return box ? { box, handles: HANDLES, kind: "carpet" } : null;
    }
    if (selection.kind !== "items") return null;
    const chosen = layout.items.filter((item) => selection.ids.includes(item.id));
    if (!chosen.length || chosen.length !== selection.ids.length) return null;
    const box = this.selectionBox(state);
    if (!box) return null;
    if (chosen.every((item) => isDesk(item.item))) return { box, handles: ["n", "e", "s", "w"], kind: "desks" };
    if (chosen.length === 1 && isTable(chosen[0].item)) return { box, handles: ["e", "w"], kind: "table" };
    return null;
  }

  private handleAt(sx: number, sy: number): Handle | null {
    const grips = this.grips();
    if (!grips) return null;
    for (const [handle, point] of this.handlePoints(grips.box, grips.handles)) if (Math.abs(point.x - sx) <= HANDLE && Math.abs(point.y - sy) <= HANDLE) return handle;
    return null;
  }

  private handlePoints(box: Box, only: Handle[] = HANDLES): Array<[Handle, { x: number; y: number }]> {
    const a = this.toScreen(box.x, box.y);
    const b = this.toScreen(box.x + box.w, box.y + box.h);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const at: Record<Handle, { x: number; y: number }> = {
      nw: a,
      n: { x: mx, y: a.y },
      ne: { x: b.x, y: a.y },
      e: { x: b.x, y: my },
      se: b,
      s: { x: mx, y: b.y },
      sw: { x: a.x, y: b.y },
      w: { x: a.x, y: my },
    };
    return only.map((handle) => [handle, at[handle]]);
  }

  // ---------- by their own pixels ----------

  /** The atlas's opacity, read once: picking goes by what's drawn, not the box round it. */
  private readAlpha() {
    try {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [this.image.naturalWidth, this.image.naturalHeight];
      const g = canvas.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(this.image, 0, 0);
      this.alpha = { data: g.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width };
    } catch {
      this.alpha = null;
    }
  }

  /** Whether a frame has a pixel at (or a hair from) a point in it: a pointer just off a chair's leg still gets the chair. */
  private solidAt(frame: string, lx: number, ly: number): boolean {
    const f = frameOf(FRAMES, frame);
    if (!f) return false;
    if (!this.alpha) return lx >= 0 && ly >= 0 && lx < f[2] && ly < f[3];
    const r = Math.max(1, Math.round(3 / this.cam.zoom));
    const { data, width } = this.alpha;
    for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const x = Math.floor(lx + dx);
      const y = Math.floor(ly + dy);
      if (x < 0 || y < 0 || x >= f[2] || y >= f[3]) continue;
      if (data[((f[1] + y) * width + f[0] + x) * 4 + 3] > 40) return true;
    }
    return false;
  }

  /** A frame as a solid shape, for drawing outlines round it. */
  private mask(frame: string): HTMLCanvasElement | null {
    const known = this.masks.get(frame);
    if (known) return known;
    const f = frameOf(FRAMES, frame);
    if (!f || !this.imageReady) return null;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [f[2], f[3]];
    const g = canvas.getContext("2d")!;
    g.drawImage(this.image, f[0], f[1], f[2], f[3], 0, 0, f[2], f[3]);
    // Hard edged, the thing itself: its soft shadow on the floor isn't part of its shape.
    try {
      const pixels = g.getImageData(0, 0, f[2], f[3]);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const solid = pixels.data[i + 3] > 128;
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 0;
        pixels.data[i + 3] = solid ? 255 : 0;
      }
      g.putImageData(pixels, 0, 0);
    } catch {
      g.globalCompositeOperation = "source-in";
      g.fillStyle = "#000";
      g.fillRect(0, 0, f[2], f[3]);
    }
    this.masks.set(frame, canvas);
    return canvas;
  }

  /** What an entry or a piece is drawn as, where it's drawn. */
  private partsOf(hit: { kind: "entry"; id: string } | { kind: "piece"; key: string }, dx = 0, dy = 0): Array<{ frame: string; x: number; y: number }> {
    if (!this.shown) return [];
    // A table is drawn round with its chairs: they're one thing.
    const shown = this.shown;
    const pieces =
      hit.kind === "entry"
        ? ((entries) => shown.pieces.filter((piece) => piece.entry && entries.has(piece.entry)))(new Set(withChairs(shown.layout, [hit.id])))
        : [shown.byKey.get(hit.key)].filter((piece) => !!piece);
    return pieces.map((piece) => {
      const at = this.offsetOf(piece);
      return { frame: piece.frame, x: at.x + dx, y: at.y + dy };
    });
  }

  private hitAt(sx: number, sy: number): Hit {
    const handle = this.handleAt(sx, sy);
    if (handle) return { kind: "handle", handle };
    const { x, y } = this.toWorld(sx, sy);
    const layout = this.shown?.layout;
    if (!layout || !this.shown) return { kind: "ground" };
    // What's drawn on top first, by its own pixels: a chair on a rug is the chair, the rug round it the rug.
    for (let i = this.shown.pieces.length - 1; i >= 0; i--) {
      const piece = this.offsetOf(this.shown.pieces[i]);
      if (!within(pieceBox(piece), x, y, 3 / this.cam.zoom)) continue;
      if (!this.solidAt(piece.frame, x - piece.x, y - piece.y)) continue;
      return piece.entry ? { kind: "entry", id: ownerOf(layout, piece.entry) } : { kind: "piece", key: piece.key };
    }
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    const room = roomAt(layout.plan, tx, ty) ?? layout.plan.rooms.find(({ rect: [x0, y0, x1, y1] }) => tx >= x0 && tx <= x1 && ty >= y0 && ty <= y1);
    // A carpet on the floor, under what stands on it: the last one put down first.
    const carpets = room?.carpets ?? [];
    for (let i = carpets.length - 1; room && i >= 0; i--) {
      const rect = carpetRect(room, i)!;
      if (tx >= rect[0] && tx <= rect[2] && ty >= rect[1] && ty <= rect[3]) return { kind: "carpet", room: room.id, index: i };
    }
    return room ? { kind: "room", id: room.id } : { kind: "ground" };
  }

  // ---------- the pointer ----------

  private local(event: PointerEvent | WheelEvent | MouseEvent) {
    const box = this.canvas.getBoundingClientRect();
    return { sx: event.clientX - box.left, sy: event.clientY - box.top };
  }

  /** The right button pans the floor: no menu over it. */
  private noMenu = (event: MouseEvent) => event.preventDefault();

  private down = (event: PointerEvent) => {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    this.canvas.setPointerCapture(event.pointerId);
    this.glide = null;
    this.panTrail = [];
    const { sx, sy } = this.local(event);
    const { x, y } = this.toWorld(sx, sy);
    const state = editor.get();
    // The middle or right button, or Space held: the floor moves with the pointer.
    if (event.button === 1 || event.button === 2 || this.spaceHeld) {
      this.drag = { kind: "pan", sx, sy, camX: this.cam.x, camY: this.cam.y };
      this.cursor();
      return;
    }
    if (state.placing) return;
    this.drag = { kind: "press", hit: this.hitAt(sx, sy), sx, sy, wx: x, wy: y, shift: event.shiftKey, pan: false };
  };

  private move = (event: PointerEvent) => {
    const { sx, sy } = this.local(event);
    const world = this.toWorld(sx, sy);
    this.pointer = world;
    const drag = this.drag;
    const state = editor.get();
    if (!drag) {
      this.hover = state.placing ? null : this.hitAt(sx, sy);
      this.cursor();
      this.invalidate();
      return;
    }
    if (drag.kind === "press") {
      if (Math.hypot(sx - drag.sx, sy - drag.sy) < SLOP) return;
      this.startDrag(drag, sx, sy);
      this.cursor();
    }
    this.dragTo(sx, sy, world.x, world.y);
    this.invalidate();
  };

  private startDrag(press: Extract<Drag, { kind: "press" }>, sx: number, sy: number) {
    const state = editor.get();
    const layout = state.layout;
    const hit = press.hit;
    if (!layout) return;
    const selection = state.selection;
    if (hit.kind === "handle") {
      const grips = this.grips(state);
      if (grips?.kind === "room" && selection?.kind === "room") {
        const room = roomOf(layout, selection.id)!;
        this.drag = { kind: "resize", id: room.id, handle: hit.handle, from: room.rect, rect: room.rect, valid: true, wx: press.wx, wy: press.wy };
      } else if (grips?.kind === "desks" && selection?.kind === "items") {
        this.drag = { kind: "extend", ids: selection.ids, side: hit.handle as Side, steps: 0, wx: press.wx, wy: press.wy, run: { add: [], remove: [] }, ok: true };
      } else if (grips?.kind === "carpet" && selection?.kind === "carpet") {
        const room = roomOf(layout, selection.room);
        const rect = room && carpetRect(room, selection.index);
        if (room && rect) {
          this.drag = { kind: "carpetSize", handle: hit.handle, room: room.id, index: selection.index, from: rect, rect, tile: this.carpetTile(rect), floor: room.floor, wx: press.wx, wy: press.wy };
        }
      } else if (grips?.kind === "table" && selection?.kind === "items") {
        const entry = layout.items.find((item) => item.id === selection.ids[0]);
        if (entry) this.drag = { kind: "stretch", id: entry.id, side: hit.handle === "w" ? "w" : "e", from: tableCols(entry), cols: tableCols(entry), wx: press.wx, ok: true };
      }
      return;
    }
    if (hit.kind === "entry") {
      const selected = selection?.kind === "items" && selection.ids.includes(hit.id) ? selection.ids : [hit.id];
      if (!(selection?.kind === "items" && selection.ids.includes(hit.id))) select({ kind: "items", ids: selected });
      // A rug carries what stands on it; what's selected stays just what was picked.
      const carried = withWhatsOnRugs(layout, withChairs(layout, selected));
      this.drag = { kind: "items", ids: carried, wx: press.wx, wy: press.wy, dx: 0, dy: 0, ok: true };
      this.alignTo = this.alignBoxes(new Set(carried), null);
      return;
    }
    if (hit.kind === "piece") {
      select({ kind: "piece", key: hit.key });
      const keys = piecesWithRug(this.shown?.pieces.map((piece) => piece.key) ?? [], hit.key);
      this.drag = { kind: "piece", key: hit.key, keys, wx: press.wx, wy: press.wy, dx: 0, dy: 0 };
      this.alignTo = this.alignBoxes(new Set(), hit.key);
      return;
    }
    if (hit.kind === "carpet" && !press.shift) {
      const room = roomOf(layout, hit.room);
      const rect = room && carpetRect(room, hit.index);
      if (!room || !rect) return;
      select({ kind: "carpet", room: hit.room, index: hit.index });
      const items = new Set(itemsOnCarpet(layout, rect));
      this.drag = { kind: "carpet", room: hit.room, index: hit.index, from: rect, to: rect, cut: this.cutRoom(rect), floor: room.floor, items, wx: press.wx, wy: press.wy };
      return;
    }
    if (hit.kind === "room" && hit.id !== layout.plan.main && !press.shift) {
      const room = roomOf(layout, hit.id)!;
      select({ kind: "room", id: room.id });
      const grab: [number, number] = [Math.floor(press.wx / TILE) - room.rect[0], Math.floor(press.wy / TILE) - room.rect[1]];
      // The rooms hanging off it go with it: carried as one picture, the room and them.
      const hanging = hangingOff(layout.plan, room.id);
      const rects = [room.rect, ...layout.plan.rooms.filter((one) => hanging.includes(one.id)).map((one) => one.rect)];
      const span: Rect = [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
      const items = new Set(rects.flatMap((rect) => itemsIn(layout, rect).map((item) => item.id)));
      this.drag = { kind: "room", id: room.id, from: room.rect, grab, rect: room.rect, cut: this.cutRooms(rects, span), items, span, with: hanging };
      return;
    }
    if (press.shift) {
      this.drag = { kind: "marquee", x0: press.wx, y0: press.wy, x1: press.wx, y1: press.wy };
      return;
    }
    this.drag = { kind: "pan", sx: press.sx, sy: press.sy, camX: this.cam.x, camY: this.cam.y };
    void sx;
    void sy;
  }

  /** Rooms' pictures off the walls, in one the size of their span, to carry while they're dragged. */
  private cutRooms(rects: Rect[], span: Rect): HTMLCanvasElement | null {
    const walls = this.shown?.walls;
    if (!walls) return null;
    const all = rectBox(span);
    const cut = document.createElement("canvas");
    [cut.width, cut.height] = [all.w, all.h];
    const ctx = cut.getContext("2d")!;
    for (const rect of rects) {
      const box = rectBox(rect);
      ctx.drawImage(walls, box.x, box.y, box.w, box.h, box.x - all.x, box.y - all.y, box.w, box.h);
    }
    return cut;
  }

  /** A carpet's pattern off the walls, from its top left, to lay over a carpet being made bigger. */
  private carpetTile(rect: Rect): CanvasPattern | null {
    const walls = this.shown?.walls;
    if (!walls) return null;
    const box = rectBox(rect);
    // The floor sheet's carpets repeat every three tiles across and two down.
    const [w, h] = [Math.min(box.w, 3 * TILE), Math.min(box.h, 2 * TILE)];
    const cut = document.createElement("canvas");
    [cut.width, cut.height] = [w, h];
    cut.getContext("2d")!.drawImage(walls, box.x, box.y, w, h, 0, 0, w, h);
    return cut.getContext("2d")!.createPattern(cut, "repeat");
  }

  /** The room's picture off the walls, to carry while it's dragged. */
  private cutRoom(rect: Rect): HTMLCanvasElement | null {
    const walls = this.shown?.walls;
    if (!walls) return null;
    const box = rectBox(rect);
    const cut = document.createElement("canvas");
    [cut.width, cut.height] = [box.w, box.h];
    cut.getContext("2d")!.drawImage(walls, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return cut;
  }

  private dragTo(sx: number, sy: number, wx: number, wy: number) {
    const drag = this.drag;
    const layout = editor.get().layout;
    if (!drag || !layout) return;
    const [W, H] = layout.plan.size;
    if (drag.kind === "pan") {
      this.camTween = null;
      this.cam = this.clampCam({ ...this.cam, x: drag.camX - (sx - drag.sx) / this.cam.zoom, y: drag.camY - (sy - drag.sy) / this.cam.zoom });
      this.panTrail = [...this.panTrail.slice(-5), { x: sx, y: sy, t: performance.now() }];
    } else if (drag.kind === "extend") {
      const across = drag.side === "e" || drag.side === "w";
      const along = across ? wx - drag.wx : wy - drag.wy;
      const d = drag.side === "e" || drag.side === "s" ? along : -along;
      const step = across ? DESK_STEP[0] : DESK_STEP[1];
      // A whole desk at a time, once it's pulled most of a desk's width; no further than the room has space for.
      const wanted = Math.max(-12, Math.min(8, Math.round(d / step)));
      if (wanted !== drag.steps) {
        const room = this.roomOfItems(layout, drag.ids);
        const fits = (run: ReturnType<typeof deskRun>) => {
          const staying = layout.items.filter((one) => isDesk(one.item) && !run.remove.includes(one.id));
          return run.add.every((spot) => {
            const [w, h] = footprint(spot.item);
            if (spot.x < 0 || spot.y < 0 || spot.x + w > W * TILE || spot.y + h > H * TILE) return false;
            if (room && !this.inRoom(room, spot.x, spot.y, w, h)) return false;
            return !staying.some((one) => Math.abs(one.x - spot.x) < DESK_STEP[0] - 16 && Math.abs(one.y - spot.y) < DESK_STEP[1] - 64);
          });
        };
        let steps = wanted;
        let run = deskRun(layout, drag.ids, drag.side, steps);
        while (steps > 0 && !fits(run)) run = deskRun(layout, drag.ids, drag.side, --steps);
        drag.steps = steps;
        drag.run = run;
        drag.ok = true;
      }
    } else if (drag.kind === "stretch") {
      const entry = layout.items.find((item) => item.id === drag.id);
      if (!entry) return;
      const d = drag.side === "e" ? wx - drag.wx : drag.wx - wx;
      // A tile at a time, and only as long as its room keeps a tile clear at each end to walk round it.
      const room = this.roomOfItems(layout, [entry.id]);
      const [x0, x1] = room ? [(interior(room.rect)[0] + 1) * TILE, interior(room.rect)[2] * TILE] : [0, W * TILE];
      const right = entry.x + footprint(entry)[0];
      const most = drag.side === "e" ? Math.floor((x1 - entry.x - TABLE_LIMITS.cap * 2) / TABLE_LIMITS.step) : Math.floor((right - x0 - TABLE_LIMITS.cap * 2) / TABLE_LIMITS.step);
      drag.cols = Math.max(TABLE_LIMITS.min, Math.min(TABLE_LIMITS.max, Math.max(drag.from, most), drag.from + Math.round(d / TABLE_LIMITS.step)));
      const x = entry.x + this.stretchShift(drag);
      drag.ok = x >= 0 && x + TABLE_LIMITS.cap * 2 + drag.cols * TABLE_LIMITS.step <= W * TILE;
    } else if (drag.kind === "items" || drag.kind === "piece") {
      drag.dx = Math.round((wx - drag.wx) / TILE) * TILE;
      drag.dy = Math.round((wy - drag.wy) / TILE) * TILE;
      // Kept on the grounds.
      const boxes =
        drag.kind === "items"
          ? drag.ids.map((id) => layout.items.find((item) => item.id === id)).filter((item) => !!item)
          : drag.keys.map((key) => this.shown?.byKey.get(key)).filter((piece) => !!piece);
      for (const one of boxes) {
        const [w, h] = "item" in one ? footprint(one) : [frameOf(FRAMES, one.frame)?.[2] ?? TILE, frameOf(FRAMES, one.frame)?.[3] ?? TILE];
        drag.dx = Math.min(Math.max(drag.dx, -one.x), W * TILE - w - one.x);
        drag.dy = Math.min(Math.max(drag.dy, -one.y), H * TILE - h - one.y);
      }
      this.guides = this.lineUp(drag.dx, drag.dy);
      // Whether it can stand there: worked out again only when it's moved a tile.
      if (drag.kind === "items" && drag.at !== `${drag.dx},${drag.dy}`) {
        drag.at = `${drag.dx},${drag.dy}`;
        drag.ok = !this.standsWrong(layout, drag.ids, drag.dx, drag.dy);
      }
    } else if (drag.kind === "room") {
      const [x0, y0, x1, y1] = drag.from;
      const size: [number, number] = [x1 - x0, y1 - y0];
      const tile: [number, number] = [Math.floor(wx / TILE) - drag.grab[0] + Math.floor(size[0] / 2), Math.floor(wy / TILE) - drag.grab[1] + Math.floor(size[1] / 2)];
      drag.rect = attach(layout.plan, size, tile, [drag.id, ...drag.with]);
      // What hangs off it has to fit where it lands too.
      if (drag.rect && drag.with.length) {
        const key = drag.rect.join(",");
        if (drag.checked?.key !== key) {
          drag.checked = { key, ok: planWrongs(fitGrounds(moveRoom(layout, drag.id, drag.rect)).plan) <= planWrongs(layout.plan) };
        }
        if (!drag.checked.ok) drag.rect = null;
      }
    } else if (drag.kind === "resize") {
      const dx = Math.round((wx - drag.wx) / TILE);
      const dy = Math.round((wy - drag.wy) / TILE);
      let [x0, y0, x1, y1] = drag.from;
      const main = drag.id === layout.plan.main;
      const [minW, minH] = main ? [12, 10] : [6, 6];
      if (drag.handle.includes("w")) x0 = Math.min(x0 + dx, x1 - minW);
      if (drag.handle.includes("e")) x1 = Math.max(x1 + dx, x0 + minW);
      if (drag.handle.includes("n")) y0 = Math.min(y0 + dy, y1 - minH);
      if (drag.handle.includes("s")) y1 = Math.max(y1 + dy, y0 + minH);
      // Its walls stop at what stands in it: nothing ends up on a wall.
      // (The walls being pulled, and only so far as where they started: one already over something stays where it is.)
      const limit = roomLimit(layout, drag.id);
      if (limit) {
        const [fx0, fy0, fx1, fy1] = drag.from;
        if (drag.handle.includes("w")) x0 = Math.min(x0, Math.max(limit[0], fx0));
        if (drag.handle.includes("n")) y0 = Math.min(y0, Math.max(limit[1], fy0));
        if (drag.handle.includes("e")) x1 = Math.max(x1, Math.min(limit[2], fx1));
        if (drag.handle.includes("s")) y1 = Math.max(y1, Math.min(limit[3], fy1));
      }
      // Out past the grounds' edge is fine: they grow with it (fitGrounds), as far as canResize says.
      const rect: Rect = [x0, y0, x1, y1];
      if (rect.some((n, i) => n !== drag.rect[i])) {
        drag.rect = rect;
        drag.valid = this.canResize(layout, drag.id, drag.from, rect);
      }
    } else if (drag.kind === "carpetSize") {
      // A tile at a time, at least two across, kept on its room's floor and off its other carpets: where it last could go, if not here.
      const dx = Math.round((wx - drag.wx) / TILE);
      const dy = Math.round((wy - drag.wy) / TILE);
      let [x0, y0, x1, y1] = drag.from;
      if (drag.handle.includes("w")) x0 = Math.min(x0 + dx, x1 - 1);
      if (drag.handle.includes("e")) x1 = Math.max(x1 + dx, x0 + 1);
      if (drag.handle.includes("n")) y0 = Math.min(y0 + dy, y1 - 1);
      if (drag.handle.includes("s")) y1 = Math.max(y1 + dy, y0 + 1);
      const rect: Rect = [x0, y0, x1, y1];
      if (carpetCanGo(layout, drag.room, drag.index, rect)) drag.rect = rect;
    } else if (drag.kind === "carpet") {
      // A tile at a time, kept on its room's floor and off its other carpets: where it last could go, if not here.
      const dx = Math.round((wx - drag.wx) / TILE);
      const dy = Math.round((wy - drag.wy) / TILE);
      const [x0, y0, x1, y1] = drag.from;
      const rect: Rect = [x0 + dx, y0 + dy, x1 + dx, y1 + dy];
      if (carpetCanGo(layout, drag.room, drag.index, rect)) drag.to = rect;
    } else if (drag.kind === "marquee") {
      drag.x1 = wx;
      drag.y1 = wy;
    }
  }

  /**
   * Whether things being dragged this far would stand where they can't: on a
   * wall, a seat on another seat, or a desk on another desk. Let go there, they go back.
   */
  private standsWrong(layout: OfficeLayout, ids: string[], dx: number, dy: number): boolean {
    const shell = editor.get().built?.shell;
    const shown = this.shown;
    if (!shell || !shown) return false;
    const chosen = new Set(ids);
    const wall = (x: number, y: number) => shell.legend[shell.rows[y]?.[x] ?? ""]?.kind === "wall";
    for (const piece of shown.pieces) {
      if (!piece.entry || !chosen.has(piece.entry) || !piece.feet) continue;
      if (piece.feet.some(([fx, fy]) => wall(Math.floor((piece.x + dx + fx) / TILE), Math.floor((piece.y + dy + fy) / TILE)))) return true;
    }
    const taken = this.seatTiles(chosen);
    for (const piece of shown.pieces) {
      if (!piece.entry || !chosen.has(piece.entry) || !piece.sits) continue;
      if (piece.sits.some(([sx, sy]) => taken.has(tileKey(piece.x + dx + sx, piece.y + dy + sy)))) return true;
    }
    // Desks as they're put down: never closer than a desk's width across, or one behind the other.
    const others = layout.items.filter((one) => isDesk(one.item) && !chosen.has(one.id));
    return layout.items
      .filter((one) => isDesk(one.item) && chosen.has(one.id))
      .some((desk) => others.some((one) => Math.abs(one.x - (desk.x + dx)) < DESK_STEP[0] - 16 && Math.abs(one.y - (desk.y + dy)) < DESK_STEP[1] - 64));
  }

  /** The tiles someone sits on, but in what's put down with these ids (what's being moved): one seat to a tile. */
  private seatTiles(except: Set<string> = new Set()): Set<string> {
    const taken = new Set<string>();
    for (const piece of this.shown?.pieces ?? []) {
      if (!piece.entry || except.has(piece.entry) || !piece.sits) continue;
      for (const [sx, sy] of piece.sits) taken.add(tileKey(piece.x + sx, piece.y + sy));
    }
    return taken;
  }

  /** Whether something put down here would have a seat on a tile someone already sits on. */
  private onSeat(id: string, x: number, y: number): boolean {
    const seats = CATALOG_BY_ID.get(id)?.seats ?? [];
    if (!seats.length) return false;
    const taken = this.seatTiles();
    return seats.some((seat) => taken.has(tileKey(x + seat.x, y + seat.y)));
  }

  /** Whether something put down here would stand on a wall: its base or a seat on a wall tile. */
  private onWall(id: string, x: number, y: number): boolean {
    const item = CATALOG_BY_ID.get(id);
    const shell = editor.get().built?.shell;
    if (!item || !shell) return false;
    const wall = (wx: number, wy: number) => shell.legend[shell.rows[Math.floor(wy / TILE)]?.[Math.floor(wx / TILE)] ?? ""]?.kind === "wall";
    if ((item.seats ?? []).some((seat) => wall(x + seat.x, y + seat.y))) return true;
    for (const [cx, cy, w, h] of item.colliders ?? []) {
      for (let py = cy; py < cy + h; py += 8) for (let px = cx; px < cx + w; px += 8) if (wall(x + px, y + py)) return true;
    }
    return false;
  }

  /** A room can be this size: it still makes an office, and keeps everything in it inside it. */
  private canResize(layout: OfficeLayout, id: string, from: Rect, rect: Rect): boolean {
    const next = fitGrounds(resizeRoom(layout, id, rect));
    if (planWrongs(next.plan) > planWrongs(layout.plan)) return false;
    // What stood inside its walls still does (what was already on one is no worse for it).
    return itemsIn(layout, from).every((item) => {
      if (givesWay(item.item)) return true;
      const [w, h] = footprint(item);
      return fitsIn(rect, item.x, item.y, w, h) || !fitsIn(from, item.x, item.y, w, h);
    });
  }

  /** The room things stand in: the one under the first of them. */
  private roomOfItems(layout: OfficeLayout, ids: string[]) {
    const item = layout.items.find((one) => one.id === ids[0]);
    if (!item) return null;
    const [w, h] = footprint(item);
    return roomAt(layout.plan, Math.floor((item.x + w / 2) / TILE), Math.floor((item.y + h - 1) / TILE));
  }

  /** Whether something this size stands inside a room's walls (its top may lean on the back wall, as desks do). */
  private inRoom(room: { rect: Rect }, x: number, y: number, w: number, h: number) {
    return fitsIn(room.rect, x, y, w, h);
  }

  /** How far a table's left end moves: it grows to the left from its left handle. */
  private stretchShift(drag: Extract<Drag, { kind: "stretch" }>) {
    return drag.side === "w" ? -(drag.cols - drag.from) * TABLE_LIMITS.step : 0;
  }

  /** Desks about to be added, as they'll be drawn: each with its chair. */
  private deskGhosts(spots: Array<{ x: number; y: number; item: string }>) {
    return spots.flatMap((spot) => [
      { frame: deskFrame(woodOf(spot.item)), x: spot.x, y: spot.y },
      { frame: DESK_CHAIR.frame, x: spot.x + DESK_CHAIR.x, y: spot.y + DESK_CHAIR.y },
    ]);
  }

  /** What's near something about to be dragged: what it can be lined up with. */
  private alignBoxes(ids: Set<string>, key: string | null): { moving: Box; others: Box[] } | null {
    const shown = this.shown;
    if (!shown) return null;
    const own = key ? shown.byKey.get(key) : null;
    const moving = key ? (own ? pieceBox(own) : null) : union([...ids].map((id) => this.entryBox(id)).filter((box): box is Box => !!box));
    if (!moving) return null;
    const reach = TILE * 10;
    const near = (box: Box) => box.x < moving.x + moving.w + reach && box.x + box.w > moving.x - reach && box.y < moving.y + moving.h + reach && box.y + box.h > moving.y - reach;
    const others: Box[] = [];
    const seen = new Set<string>();
    for (const piece of shown.pieces) {
      if (piece.key === key || (piece.entry && ids.has(piece.entry))) continue;
      if (piece.entry) {
        if (seen.has(piece.entry)) continue;
        seen.add(piece.entry);
        const box = this.entryBox(piece.entry);
        if (box && near(box)) others.push(box);
      } else if (piece.depth < 2) {
        const box = pieceBox(piece);
        if (near(box)) others.push(box);
      }
    }
    return { moving, others };
  }

  /** The lines what's dragged is lined up on: an edge or the middle, the nearest one each way. */
  private lineUp(dx: number, dy: number): Guide[] {
    const align = this.alignTo;
    if (!align) return [];
    const m = { ...align.moving, x: align.moving.x + dx, y: align.moving.y + dy };
    const guides: Guide[] = [];
    for (const axis of ["x", "y"] as const) {
      const at = (box: Box) => (axis === "x" ? [box.x, box.x + box.w / 2, box.x + box.w] : [box.y, box.y + box.h / 2, box.y + box.h]);
      const span = (box: Box): [number, number] => (axis === "x" ? [box.y, box.y + box.h] : [box.x, box.x + box.w]);
      let best: { guide: Guide; gap: number } | null = null;
      for (const other of align.others) {
        const [s0, s1] = span(other);
        const [m0, m1] = span(m);
        const gap = Math.max(0, s0 - m1, m0 - s1);
        for (const a of at(m))
          for (const b of at(other))
            if (Math.abs(a - b) < 0.5 && (!best || gap < best.gap)) best = { guide: { axis, at: a, from: Math.min(s0, m0), to: Math.max(s1, m1) }, gap };
      }
      if (best) guides.push(best.guide);
    }
    return guides;
  }

  private up = (event: PointerEvent) => {
    const { sx, sy } = this.local(event);
    const world = this.toWorld(sx, sy);
    const drag = this.drag;
    this.drag = null;
    this.guides = [];
    this.alignTo = null;
    const state = editor.get();
    const layout = state.layout;
    if (drag?.kind === "pan") this.letGo();
    if (state.placing && event.button === 0 && !drag) {
      this.place(world.x, world.y, event.shiftKey);
      return;
    }
    if (!drag || !layout) return;
    if (drag.kind === "press") this.click(drag);
    else if (drag.kind === "items" && (drag.dx || drag.dy) && drag.ok) {
      const next = moveItems(layout, drag.ids, drag.dx, drag.dy);
      this.pending = { layout: next, items: { ids: new Set(drag.ids), dx: drag.dx, dy: drag.dy } };
      change(next);
    } else if (drag.kind === "piece" && (drag.dx || drag.dy)) {
      let next = layout;
      for (const key of drag.keys) {
        const piece = this.shown?.byKey.get(key);
        if (piece) next = movePiece(next, key, piece.x + drag.dx, piece.y + drag.dy);
      }
      if (next !== layout) {
        this.pending = { layout: next, piece: { keys: drag.keys, dx: drag.dx, dy: drag.dy } };
        change(next);
      }
    } else if (drag.kind === "carpetSize") {
      if (drag.rect.some((n, i) => n !== drag.from[i])) {
        const next = resizeCarpet(layout, drag.room, drag.index, drag.rect);
        const { room, index, from, rect, tile, floor } = drag;
        this.pending = { layout: next, carpetSize: { room, index, from, rect, tile, floor } };
        change(next, { kind: "carpet", room, index });
      }
    } else if (drag.kind === "carpet") {
      const [dx, dy] = [drag.to[0] - drag.from[0], drag.to[1] - drag.from[1]];
      if (dx || dy) {
        const next = moveCarpet(layout, drag.room, drag.index, dx, dy);
        const move: CarpetMove = { room: drag.room, index: drag.index, from: drag.from, to: drag.to, cut: drag.cut, floor: drag.floor, items: drag.items };
        this.pending = { layout: next, items: { ids: drag.items, dx: dx * TILE, dy: dy * TILE }, carpet: move };
        change(next);
      }
    } else if (drag.kind === "room") {
      if (drag.rect && drag.rect.some((n, i) => n !== drag.from[i])) {
        const next = moveRoom(layout, drag.id, drag.rect);
        this.pending = { layout: next, room: { from: drag.from, to: drag.rect, cut: drag.cut, items: drag.items, span: drag.span } };
        change(next);
      } else if (!drag.rect) this.springBack(drag);
    } else if (drag.kind === "resize") {
      if (drag.valid && drag.rect.some((n, i) => n !== drag.from[i])) change(resizeRoom(layout, drag.id, drag.rect));
      else if (!drag.valid) this.springs.push({ cut: null, from: rectBox(drag.rect), to: rectBox(drag.from), at: performance.now() });
    } else if (drag.kind === "extend") {
      if (drag.steps && drag.ok) {
        const made = extendDesks(layout, drag.ids, drag.run);
        this.pending = { layout: made.layout, hide: new Set(drag.run.remove), ghosts: this.deskGhosts(drag.run.add) };
        change(made.layout, made.ids.length ? { kind: "items", ids: made.ids } : undefined);
      }
    } else if (drag.kind === "stretch") {
      const entry = layout.items.find((item) => item.id === drag.id);
      if (entry && drag.ok && drag.cols !== drag.from) {
        const dx = this.stretchShift(drag);
        const next = resizeTable(layout, drag.id, drag.cols, dx);
        const shown = stretchedTable(layout, drag.id, drag.cols, dx);
        this.pending = { layout: next, hide: new Set(shown.hide), ghosts: shown.ghosts };
        change(next);
      }
    } else if (drag.kind === "marquee") {
      const box = { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
      const ids = new Set<string>();
      for (const piece of this.shown?.pieces ?? []) {
        if (!piece.entry) continue;
        const b = pieceBox(piece);
        if (b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y) ids.add(this.shown ? ownerOf(this.shown.layout, piece.entry) : piece.entry);
      }
      const before = state.selection?.kind === "items" ? state.selection.ids : [];
      const all = [...new Set([...before, ...ids])];
      select(all.length ? { kind: "items", ids: all } : null);
    }
    this.cursor();
    this.invalidate();
  };

  /** A pan let go of while moving carries on, slowing. */
  private letGo() {
    const now = performance.now();
    const trail = this.panTrail.filter((point) => now - point.t < 90);
    this.panTrail = [];
    if (trail.length < 2 || reduced()) return;
    const [a, b] = [trail[0], trail[trail.length - 1]];
    const dt = Math.max(8, b.t - a.t);
    const [vx, vy] = [-(b.x - a.x) / dt / this.cam.zoom, -(b.y - a.y) / dt / this.cam.zoom];
    if (Math.hypot(vx, vy) * this.cam.zoom < 0.25) return;
    this.glide = { vx, vy };
    this.invalidate();
  }

  /** A room let go where it can't go goes back, seen going. */
  private springBack(drag: Extract<Drag, { kind: "room" }>) {
    const pointer = this.pointer;
    if (!pointer) return;
    const box = rectBox(drag.span);
    const [lx, ly] = [(drag.span[0] - drag.from[0]) * TILE, (drag.span[1] - drag.from[1]) * TILE];
    const from = { ...box, x: pointer.x - drag.grab[0] * TILE - TILE / 2 + lx, y: pointer.y - drag.grab[1] * TILE - TILE / 2 + ly };
    this.springs.push({ cut: drag.cut, from, to: box, at: performance.now() });
  }

  private click(press: Extract<Drag, { kind: "press" }>) {
    const state = editor.get();
    const hit = press.hit;
    if (hit.kind === "entry") {
      if (press.shift && state.selection?.kind === "items") {
        const ids = state.selection.ids.includes(hit.id) ? state.selection.ids.filter((id) => id !== hit.id) : [...state.selection.ids, hit.id];
        select(ids.length ? { kind: "items", ids } : null);
      } else select({ kind: "items", ids: [hit.id] });
    } else if (hit.kind === "piece") select({ kind: "piece", key: hit.key });
    else if (hit.kind === "carpet") select({ kind: "carpet", room: hit.room, index: hit.index });
    else if (hit.kind === "room") select({ kind: "room", id: hit.id });
    else if (hit.kind === "ground") select(null);
  }

  /** Double click a room's floor: the room. Double click empty grounds: everything in view. */
  private doubleClick = (event: MouseEvent) => {
    const { sx, sy } = this.local(event);
    const hit = this.hitAt(sx, sy);
    if (hit.kind === "entry" || hit.kind === "piece") {
      const { x, y } = this.toWorld(sx, sy);
      const room = this.shown && roomAt(this.shown.layout.plan, Math.floor(x / TILE), Math.floor(y / TILE));
      if (room) select({ kind: "room", id: room.id });
    } else if (hit.kind === "ground") this.fit();
  };

  /** Putting down what's being placed, where the pointer is. Desks keep coming until Esc; anything else is put down once. */
  private place(wx: number, wy: number, keepGoing: boolean) {
    const state = editor.get();
    const layout = state.layout;
    const placing = state.placing;
    if (!layout || !placing) return;
    if (placing.kind === "room") {
      const preset = ROOM_PRESETS.find((one) => one.key === placing.preset);
      const rect = preset && this.presetRect(layout, preset.size, wx, wy);
      if (!preset || !rect) return;
      const { layout: next, id } = addRoom(layout, preset, rect);
      change(next, { kind: "room", id });
      stopPlacing();
      return;
    }
    if (placing.kind === "area") {
      const preset = AREA_PRESETS.find((one) => one.key === placing.preset);
      const spot = preset && areaSpot(layout, preset, this.areaAt(preset, wx, wy));
      if (!preset || !spot) return;
      const made = addArea(layout, preset, spot);
      change(made.layout, made.carpet !== null ? { kind: "carpet", room: spot.room, index: made.carpet } : { kind: "items", ids: made.ids });
      if (!keepGoing) stopPlacing();
      return;
    }
    if (placing.kind === "desks") {
      const group = this.deskSpots(layout, placing, wx, wy);
      if (!group?.ok) return;
      change(addItems(layout, deskItem(placing.wood), group.spots).layout);
      return;
    }
    const spot = this.itemSpot(layout, placing.item, wx, wy);
    if (!spot) return;
    const { layout: next, id } = addItem(layout, placing.item, spot.x, spot.y);
    if (isDesk(placing.item) || keepGoing) change(next);
    else {
      change(next, { kind: "items", ids: [id] });
      stopPlacing();
    }
  }

  /** An area's top left tile, with its middle under the pointer. */
  private areaAt(preset: { size: [number, number] }, wx: number, wy: number): [number, number] {
    return [Math.round(wx / TILE - preset.size[0] / 2), Math.round(wy / TILE - preset.size[1] / 2)];
  }

  private presetRect(layout: OfficeLayout, size: [number, number], wx: number, wy: number): Rect | null {
    return attach(layout.plan, size, [Math.floor(wx / TILE), Math.floor(wy / TILE)]);
  }

  /**
   * Where something being put down goes: its middle under the pointer, on
   * whole tiles, on the grounds. A desk near another one joins its row or
   * column (sharing the divider, as the office's own desks do), and a desk
   * that would land on another moves to the nearest free place beside it.
   */
  private itemSpot(layout: OfficeLayout, item: string, wx: number, wy: number) {
    const [w, h] = footprint(item);
    const [W, H] = layout.plan.size;
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x + w <= W * TILE && y + h <= H * TILE;
    const x = Math.round((wx - w / 2) / TILE) * TILE;
    const y = Math.round((wy - h / 2) / TILE) * TILE;
    if (!isDesk(item)) return on(x, y) && !this.onWall(item, x, y) && !this.onSeat(item, x, y) ? { x, y } : null;
    const desks = layout.items.filter((one) => isDesk(one.item));
    const stacked = (cx: number, cy: number) => desks.some((one) => Math.abs(one.x - cx) < DESK_STEP[0] - 16 && Math.abs(one.y - cy) < DESK_STEP[1] - 64);
    const slots: Array<{ x: number; y: number; d: number }> = [];
    for (const one of desks) {
      if (Math.abs(one.x - x) > DESK_STEP[0] * 2 || Math.abs(one.y - y) > DESK_STEP[1] * 2) continue;
      for (const [dx, dy] of [[DESK_STEP[0], 0], [-DESK_STEP[0], 0], [0, DESK_STEP[1]], [0, -DESK_STEP[1]]]) {
        const sx = one.x + dx;
        const sy = one.y + dy;
        if (on(sx, sy) && !stacked(sx, sy)) slots.push({ x: sx, y: sy, d: Math.hypot(sx - x, sy - y) });
      }
    }
    slots.sort((p, q) => p.d - q.d);
    const near = slots[0];
    if (near && (near.d <= TILE * 1.5 || stacked(x, y))) return { x: near.x, y: near.y };
    return on(x, y) && !stacked(x, y) ? { x, y } : on(x, y) ? { x, y } : null;
  }

  /**
   * Where desks put down together go: the group's middle under the pointer,
   * its first desk lined up with the rows nearby as a single desk would be.
   * Not ok when one of them would be off the grounds or on another desk.
   */
  private deskSpots(layout: OfficeLayout, placing: { wood: DeskWood; group: DeskGroup }, wx: number, wy: number) {
    const item = deskItem(placing.wood);
    const offsets = groupOffsets(placing.group);
    const [w, h] = footprint(item);
    const spanX = Math.max(...offsets.map(([x]) => x));
    const spanY = Math.max(...offsets.map(([, y]) => y));
    const first = this.itemSpot(layout, item, wx - spanX / 2, wy - spanY / 2);
    if (!first) return null;
    const [W, H] = layout.plan.size;
    const desks = layout.items.filter((one) => isDesk(one.item));
    const spots = offsets.map(([dx, dy]) => ({ x: first.x + dx, y: first.y + dy }));
    const ok = spots.every(
      (spot) =>
        spot.x >= 0 &&
        spot.y >= 0 &&
        spot.x + w <= W * TILE &&
        spot.y + h <= H * TILE &&
        !desks.some((one) => Math.abs(one.x - spot.x) < DESK_STEP[0] - 16 && Math.abs(one.y - spot.y) < DESK_STEP[1] - 64),
    );
    return { spots, ok };
  }

  private cancel = () => {
    this.drag = null;
    this.guides = [];
    this.alignTo = null;
    this.cursor();
    this.invalidate();
  };

  private leave = () => {
    this.pointer = null;
    if (!this.drag) this.hover = null;
    this.invalidate();
  };

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    const { sx, sy } = this.local(event);
    this.camTween = null;
    this.glide = null;
    if (event.ctrlKey || event.metaKey) {
      // A pinch, or Ctrl and the wheel: closer or further, about the pointer, eased there.
      const delta = Math.max(-40, Math.min(40, event.deltaY * (event.deltaMode === 1 ? 16 : 1)));
      const zoom = Math.min(MAX_ZOOM, Math.max(this.minZoom(), (this.zoomAim?.zoom ?? this.cam.zoom) * Math.exp(-delta * 0.01)));
      if (reduced()) {
        const at = this.toWorld(sx, sy);
        this.cam = this.clampCam({ x: at.x - sx / zoom, y: at.y - sy / zoom, zoom });
      } else this.zoomAim = { zoom, sx, sy };
    } else {
      const scale = event.deltaMode === 1 ? 16 : 1;
      this.cam = this.clampCam({ ...this.cam, x: this.cam.x + ((event.shiftKey ? event.deltaY : event.deltaX) * scale) / this.cam.zoom, y: this.cam.y + ((event.shiftKey ? 0 : event.deltaY) * scale) / this.cam.zoom });
    }
    this.invalidate();
  };

  private keys = (event: KeyboardEvent) => {
    if (event.key !== " ") return;
    const typing = (event.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true]");
    if (typing) return;
    if (event.type === "keydown") event.preventDefault();
    const held = event.type === "keydown";
    if (held === this.spaceHeld) return;
    this.spaceHeld = held;
    this.cursor();
  };

  private cursor() {
    const drag = this.drag;
    const state = editor.get();
    let cursor = "default";
    if (drag?.kind === "pan" || (this.spaceHeld && drag)) cursor = "grabbing";
    else if (this.spaceHeld) cursor = "grab";
    else if (drag?.kind === "items" || drag?.kind === "piece" || drag?.kind === "room") cursor = "grabbing";
    else if (drag?.kind === "resize" || drag?.kind === "carpetSize") cursor = CURSORS[drag.handle];
    else if (drag?.kind === "extend" || drag?.kind === "stretch") cursor = CURSORS[drag.side];
    else if (state.placing) cursor = "copy";
    else if (this.hover?.kind === "handle") cursor = CURSORS[this.hover.handle];
    else if (this.hover?.kind === "entry" || this.hover?.kind === "piece") cursor = "pointer";
    else if (this.hover?.kind === "room") cursor = this.hover.id === state.layout?.plan.main ? "default" : "pointer";
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
  }

  // ---------- drawing ----------

  invalidate() {
    this.dirty = true;
    if (!this.frame) this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (now: number) => {
    this.frame = 0;
    let moving = false;
    const dt = this.lastFrame && now - this.lastFrame < 100 ? now - this.lastFrame : 16;
    this.lastFrame = now;
    if (this.camTween) {
      const t = ease((now - this.camTween.at) / 260);
      const { from, to } = this.camTween;
      this.cam = this.clampCam({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, zoom: from.zoom + (to.zoom - from.zoom) * t });
      if (t >= 1) this.camTween = null;
      else moving = true;
    }
    if (this.zoomAim) {
      // Closer a little each frame, the point under the pointer staying under it.
      const { zoom: aim, sx, sy } = this.zoomAim;
      const at = this.toWorld(sx, sy);
      const zoom = Math.abs(aim - this.cam.zoom) < 0.001 ? aim : this.cam.zoom + (aim - this.cam.zoom) * (1 - Math.exp(-dt / 70));
      this.cam = this.clampCam({ x: at.x - sx / zoom, y: at.y - sy / zoom, zoom });
      if (zoom === aim) this.zoomAim = null;
      else moving = true;
    }
    if (this.glide) {
      const { vx, vy } = this.glide;
      const want = { x: this.cam.x + vx * dt, y: this.cam.y + vy * dt };
      const next = this.clampCam({ ...this.cam, ...want });
      const decay = Math.exp(-dt / 170);
      this.glide = { vx: Math.abs(next.x - want.x) > 0.01 ? 0 : vx * decay, vy: Math.abs(next.y - want.y) > 0.01 ? 0 : vy * decay };
      this.cam = next;
      if (Math.hypot(this.glide.vx, this.glide.vy) * this.cam.zoom < 0.02) this.glide = null;
      else moving = true;
    }
    const state = editor.get();
    const busy = !!this.drag && this.drag.kind !== "press" && this.drag.kind !== "pan";
    const wantGrid = busy || !!state.placing ? 1 : 0;
    if (this.grid !== wantGrid) {
      this.grid = reduced() ? wantGrid : Math.max(0, Math.min(1, this.grid + (wantGrid ? 0.12 : -0.1)));
      moving = true;
    }
    moving = this.paint(now, state) || moving;
    this.report(state, busy);
    this.dirty = false;
    if (moving) this.invalidate();
  };

  /** Everything, once; whether anything is still moving. */
  private paint(now: number, state: EditorState): boolean {
    const ctx = this.ctx;
    const { zoom } = this.cam;
    let moving = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const shown = this.shown;
    if (!shown) return false;
    const scale = zoom * this.dpr;
    ctx.setTransform(scale, 0, 0, scale, -this.cam.x * scale, -this.cam.y * scale);
    // Smooth when it's drawn smaller than it is, crisp pixels when it's drawn bigger.
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.imageSmoothingQuality = "high";

    const drag = this.drag;
    const pending = this.pending;
    // Nothing on the floor moving: the floor as one picture, drawn once and reused while panning and zooming.
    const still =
      !pending &&
      !this.oldWalls &&
      !this.motion.size &&
      !this.leaving.length &&
      !(drag && (drag.kind === "items" || drag.kind === "piece" || drag.kind === "room" || drag.kind === "extend" || drag.kind === "stretch" || drag.kind === "carpet" || drag.kind === "carpetSize"));
    this.paintLand(shown);
    if (still && this.imageReady) {
      ctx.drawImage(this.sceneOf(shown), -OVERHANG, -OVERHANG);
      this.paintEdge(shown);
      return this.paintOver(state, moving);
    }

    // The walls and floors: the new ones fading over the old.
    if (this.oldWalls) {
      const t = (now - this.oldWalls.at) / 220;
      if (t >= 1) this.oldWalls = null;
      else {
        ctx.drawImage(this.oldWalls.canvas, this.oldWalls.dx, this.oldWalls.dy);
        ctx.globalAlpha = ease(t);
        moving = true;
      }
    }
    ctx.drawImage(shown.walls, 0, 0);
    ctx.globalAlpha = 1;

    // A room being moved, or just let go: where it was is veiled, and it's carried, lifted, where it's going.
    const carried = drag?.kind === "room" ? { from: drag.from, to: drag.rect, cut: drag.cut, items: drag.items, span: drag.span } : this.pending?.room;
    if (carried) {
      const from = rectBox(carried.span);
      ctx.fillStyle = this.colors.paper;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(from.x, from.y, from.w, from.h);
      ctx.globalAlpha = 1;
    }

    // A carpet being moved, or just let go: the room's floor where it was, the carpet where it's going.
    const carpet = drag?.kind === "carpet" ? drag : this.pending?.carpet;
    if (carpet && carpet.to.some((n, i) => n !== carpet.from[i])) {
      const from = rectBox(carpet.from);
      ctx.fillStyle = FLOOR_COLORS[carpet.floor] ?? this.colors.paper;
      ctx.fillRect(from.x, from.y, from.w, from.h);
      const to = rectBox(carpet.to);
      if (carpet.cut) ctx.drawImage(carpet.cut, to.x, to.y);
    }

    // A carpet being made bigger or smaller, or just let go: the room's floor where it was, its pattern where it now is.
    const sized = drag?.kind === "carpetSize" ? drag : this.pending?.carpetSize;
    if (sized && sized.rect.some((n, i) => n !== sized.from[i])) {
      const from = rectBox(sized.from);
      ctx.fillStyle = FLOOR_COLORS[sized.floor] ?? this.colors.paper;
      ctx.fillRect(from.x, from.y, from.w, from.h);
      const to = rectBox(sized.rect);
      if (sized.tile) {
        ctx.save();
        ctx.translate(from.x, from.y);
        ctx.fillStyle = sized.tile;
        ctx.fillRect(to.x - from.x, to.y - from.y, to.w, to.h);
        ctx.restore();
      }
    }

    // Everything on the floor, in the order it overlaps.
    const offset = (piece: EditorPiece): EditorPiece => {
      const d = this.drag;
      if (d?.kind === "items" && piece.entry && d.ids.includes(piece.entry)) return { ...piece, x: piece.x + d.dx, y: piece.y + d.dy };
      if (d?.kind === "carpet" && piece.entry && d.items.has(piece.entry)) return { ...piece, x: piece.x + (d.to[0] - d.from[0]) * TILE, y: piece.y + (d.to[1] - d.from[1]) * TILE };
      if (d?.kind === "piece" && d.keys.includes(piece.key)) return { ...piece, x: piece.x + d.dx, y: piece.y + d.dy };
      if (d?.kind === "room" && piece.entry && d.items.has(piece.entry)) return d.rect ? { ...piece, x: piece.x + (d.rect[0] - d.from[0]) * TILE, y: piece.y + (d.rect[1] - d.from[1]) * TILE } : piece;
      return this.offsetOf(piece);
    };
    const carriedKeys = new Set<string>();
    if (carried?.cut && carried.to) {
      for (const piece of shown.pieces) if (piece.entry && carried.items.has(piece.entry)) carriedKeys.add(piece.key);
    }
    // Desks taken off a run show faded, a table being made longer is drawn at its new length instead.
    const hide = new Set<string>(pending?.hide ?? []);
    const fade = new Set<string>();
    let ghosts = pending?.ghosts ?? [];
    let ghostsOk = true;
    if (drag?.kind === "extend") {
      for (const id of drag.run.remove) fade.add(id);
      ghosts = this.deskGhosts(drag.run.add);
      ghostsOk = drag.ok;
    } else if (drag?.kind === "stretch") {
      if (state.layout) {
        const shown = stretchedTable(state.layout, drag.id, drag.cols, this.stretchShift(drag));
        for (const id of shown.hide) hide.add(id);
        ghosts = shown.ghosts;
        ghostsOk = drag.ok;
      }
    }
    for (const piece of shown.pieces) {
      if (carriedKeys.has(piece.key) || (piece.entry && hide.has(piece.entry))) continue;
      if (piece.entry && fade.has(piece.entry)) ctx.globalAlpha = 0.28;
      // Dragged somewhere it can't stand: faded, and it goes back if it's let go there.
      else if (drag?.kind === "items" && !drag.ok && piece.entry && drag.ids.includes(piece.entry)) ctx.globalAlpha = 0.5;
      moving = this.drawPiece(piece, offset(piece), now) || moving;
      ctx.globalAlpha = 1;
    }
    if (ghosts.length) {
      ctx.globalAlpha = ghostsOk ? (drag ? 0.9 : 1) : 0.4;
      for (const ghost of ghosts) this.blit(ghost.frame, ghost.x, ghost.y);
      ctx.globalAlpha = 1;
    }
    if (carried?.cut && carried.to) {
      const to = rectBox(carried.to);
      to.x += (carried.span[0] - carried.from[0]) * TILE;
      to.y += (carried.span[1] - carried.from[1]) * TILE;
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.28)";
      ctx.shadowBlur = 18 / zoom;
      ctx.shadowOffsetY = 6 / zoom;
      ctx.drawImage(carried.cut, to.x, to.y);
      ctx.restore();
      for (const piece of shown.pieces) if (carriedKeys.has(piece.key)) this.drawPiece(piece, offset(piece), now);
    } else if (drag?.kind === "room" && !drag.rect && drag.cut && this.pointer) {
      // Nowhere it can go: it follows the pointer, faded, until it's let go and goes back.
      ctx.globalAlpha = 0.5;
      ctx.drawImage(drag.cut, this.pointer.x - (drag.grab[0] + drag.from[0] - drag.span[0]) * TILE - TILE / 2, this.pointer.y - (drag.grab[1] + drag.from[1] - drag.span[1]) * TILE - TILE / 2);
      ctx.globalAlpha = 1;
    }
    // Gone: lifting off.
    this.leaving = this.leaving.filter(({ piece, at }) => {
      const t = (now - at) / 180;
      if (t >= 1) return false;
      ctx.globalAlpha = 1 - t;
      this.blit(piece.frame, piece.x, piece.y - 8 * ease(t));
      ctx.globalAlpha = 1;
      moving = true;
      return true;
    });
    // Rooms let go where they couldn't go, going back.
    this.springs = this.springs.filter((spring) => {
      const t = (now - spring.at) / 240;
      if (t >= 1) return false;
      const k = back(t);
      const x = spring.from.x + (spring.to.x - spring.from.x) * k;
      const y = spring.from.y + (spring.to.y - spring.from.y) * k;
      ctx.globalAlpha = 1 - t * 0.6;
      if (spring.cut) ctx.drawImage(spring.cut, x, y);
      else {
        ctx.strokeStyle = this.colors.signal;
        ctx.lineWidth = 2 / zoom;
        const w = spring.from.w + (spring.to.w - spring.from.w) * k;
        const h = spring.from.h + (spring.to.h - spring.from.h) * k;
        ctx.strokeRect(x, y, w, h);
      }
      ctx.globalAlpha = 1;
      moving = true;
      return true;
    });

    this.paintEdge(shown);
    return this.paintOver(state, moving);
  }

  /** What's drawn over the floor: what's being put down, then, in screen pixels, the grid, names, problems and the selection. */
  private paintOver(state: EditorState, moving: boolean): boolean {
    const ctx = this.ctx;
    this.paintPlacing(state);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    this.paintGrid();
    this.paintClaims(state);
    this.paintProblems(state);
    this.paintSelection(state);
    this.paintGuides();
    return moving;
  }

  /** The floor with everything on it, as one picture: made again only when the floor changes. */
  private sceneOf(shown: NonNullable<Board["shown"]>): HTMLCanvasElement {
    const scene = this.scene;
    if (scene && scene.built === shown.built && scene.walls === shown.walls) return scene.canvas;
    const canvas = scene?.canvas ?? document.createElement("canvas");
    // With room round it for what hangs off the edge (the trees by it), so the picture doesn't cut them off.
    const [w, h] = [shown.walls.width + 2 * OVERHANG, shown.walls.height + 2 * OVERHANG];
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    const g = canvas.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, OVERHANG, OVERHANG);
    g.imageSmoothingEnabled = false;
    g.clearRect(-OVERHANG, -OVERHANG, w, h);
    g.drawImage(shown.walls, 0, 0);
    for (const piece of shown.pieces) {
      const f = frameOf(FRAMES, piece.frame);
      if (f) g.drawImage(this.image, f[0], f[1], f[2], f[3], piece.x, piece.y, f[2], f[3]);
    }
    this.scene = { canvas, built: shown.built, walls: shown.walls };
    return canvas;
  }

  /**
   * The land past the grounds: the grounds' own grass, washed pale, so it
   * reads as somewhere the building can grow onto but nobody walks yet. Under
   * the grounds, which cover it.
   */
  private paintLand(shown: NonNullable<Board["shown"]>) {
    const ctx = this.ctx;
    if (this.land?.walls !== shown.walls) {
      // Four tiles of plain grass, from the grounds' top left corner (the margin's: nothing of the building is there).
      const tile = document.createElement("canvas");
      [tile.width, tile.height] = [4 * TILE, 4 * TILE];
      tile.getContext("2d")!.drawImage(shown.walls, 0, 0, 4 * TILE, 4 * TILE, 0, 0, 4 * TILE, 4 * TILE);
      const pattern = ctx.createPattern(tile, "repeat");
      if (!pattern) return;
      this.land = { pattern, walls: shown.walls };
    }
    const view = { x: this.cam.x, y: this.cam.y, w: this.width / this.cam.zoom, h: this.height / this.cam.zoom };
    const [gw, gh] = [shown.walls.width, shown.walls.height];
    // Only where the view goes past the grounds.
    if (view.x >= 0 && view.y >= 0 && view.x + view.w <= gw && view.y + view.h <= gh) return;
    const [x, y, w, h] = [view.x - TILE, view.y - TILE, view.w + 2 * TILE, view.h + 2 * TILE];
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.rect(0, 0, gw, gh);
    ctx.clip("evenodd");
    ctx.fillStyle = this.land.pattern;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = this.colors.paper;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  /** Where the grounds end: a quiet line, so it's clear how far the office reaches. */
  private paintEdge(shown: NonNullable<Board["shown"]>) {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = this.colors.paper;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1.5 / this.cam.zoom;
    ctx.strokeRect(0, 0, shown.walls.width, shown.walls.height);
    ctx.restore();
  }

  private blit(frame: string, x: number, y: number) {
    const f = frameOf(FRAMES, frame);
    if (!f || !this.imageReady) return;
    this.ctx.drawImage(this.image, f[0], f[1], f[2], f[3], x, y, f[2], f[3]);
  }

  private drawPiece(piece: EditorPiece, at: EditorPiece, now: number): boolean {
    const motion = this.motion.get(piece.key);
    if (!motion) {
      this.blit(piece.frame, at.x, at.y);
      return false;
    }
    const duration = motion.kind === "drop" ? 260 : motion.kind === "hop" ? 220 : 180;
    const t = (now - motion.at) / duration;
    if (t >= 1) {
      this.motion.delete(piece.key);
      this.blit(piece.frame, at.x, at.y);
      return false;
    }
    const k = motion.kind === "slide" ? ease(t) : back(t);
    if (motion.kind === "drop") this.ctx.globalAlpha = Math.min(1, t * 2.2);
    this.blit(piece.frame, motion.fromX + (at.x - motion.fromX) * k, motion.fromY + (at.y - motion.fromY) * k);
    this.ctx.globalAlpha = 1;
    return true;
  }

  private paintPlacing(state: EditorState) {
    const placing = state.placing;
    const pointer = this.pointer;
    const layout = state.layout;
    if (!placing || !pointer || !layout) return;
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    if (placing.kind === "room") {
      const preset = ROOM_PRESETS.find((one) => one.key === placing.preset);
      if (!preset) return;
      const rect = this.presetRect(layout, preset.size, pointer.x, pointer.y);
      const box = rect ? rectBox(rect) : { x: pointer.x - (preset.size[0] * TILE) / 2, y: pointer.y - (preset.size[1] * TILE) / 2, w: (preset.size[0] + 1) * TILE, h: (preset.size[1] + 1) * TILE };
      ctx.globalAlpha = rect ? 0.7 : 0.3;
      ctx.fillStyle = FLOOR_COLORS[preset.floor] ?? this.colors.ground;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.globalAlpha = 1;
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.strokeStyle = rect ? this.colors.ink : this.colors.signal;
      ctx.lineWidth = 1.5 / zoom;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);
      if (rect) for (const [item, tx, ty] of preset.items) {
        ctx.globalAlpha = 0.8;
        this.blit(item, (rect[0] + tx) * TILE, (rect[1] + ty) * TILE);
        ctx.globalAlpha = 1;
      }
      return;
    }
    if (placing.kind === "area") {
      const preset = AREA_PRESETS.find((one) => one.key === placing.preset);
      if (!preset) return;
      const at = this.areaAt(preset, pointer.x, pointer.y);
      const spot = areaSpot(layout, preset, at);
      const box = { x: at[0] * TILE, y: at[1] * TILE, w: preset.size[0] * TILE, h: preset.size[1] * TILE };
      if (preset.carpet) {
        ctx.globalAlpha = spot ? 0.85 : 0.3;
        ctx.fillStyle = FLOOR_COLORS[preset.carpet] ?? this.colors.ground;
        ctx.fillRect(box.x, box.y, box.w, box.h);
      }
      ctx.globalAlpha = spot ? 0.85 : 0.35;
      for (const [item, px, py] of preset.items) {
        if (isDesk(item)) {
          this.blit(deskFrame(woodOf(item)), box.x + px, box.y + py);
          this.blit(DESK_CHAIR.frame, box.x + px + DESK_CHAIR.x, box.y + py + DESK_CHAIR.y);
        } else this.blit(item, box.x + px, box.y + py);
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.strokeStyle = spot ? this.colors.ink : this.colors.signal;
      ctx.lineWidth = 1.5 / zoom;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);
      return;
    }
    if (placing.kind === "desks") {
      const group = this.deskSpots(layout, placing, pointer.x, pointer.y);
      if (!group) return;
      ctx.globalAlpha = group.ok ? 0.8 : 0.35;
      for (const spot of group.spots) {
        this.blit(deskFrame(placing.wood), spot.x, spot.y);
        this.blit(DESK_CHAIR.frame, spot.x + DESK_CHAIR.x, spot.y + DESK_CHAIR.y);
      }
      ctx.globalAlpha = 1;
      if (!group.ok) {
        const [w, h] = footprint(deskItem(placing.wood));
        ctx.setLineDash([6 / zoom, 4 / zoom]);
        ctx.strokeStyle = this.colors.signal;
        ctx.lineWidth = 1.5 / zoom;
        for (const spot of group.spots) ctx.strokeRect(spot.x, spot.y + 12, w, h - 12);
        ctx.setLineDash([]);
      }
      return;
    }
    const spot = this.itemSpot(layout, placing.item, pointer.x, pointer.y);
    if (!spot) return;
    ctx.globalAlpha = 0.75;
    if (isDesk(placing.item)) {
      this.blit(deskFrame(woodOf(placing.item)), spot.x, spot.y);
      this.blit(DESK_CHAIR.frame, spot.x + DESK_CHAIR.x, spot.y + DESK_CHAIR.y);
    } else this.blit(placing.item, spot.x, spot.y);
    ctx.globalAlpha = 1;
  }

  private paintGrid() {
    if (this.grid <= 0) return;
    const ctx = this.ctx;
    const step = TILE * this.cam.zoom;
    if (step < 6) return;
    ctx.save();
    ctx.globalAlpha = 0.14 * this.grid;
    ctx.strokeStyle = this.colors.ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const ox = -((this.cam.x * this.cam.zoom) % step);
    const oy = -((this.cam.y * this.cam.zoom) % step);
    for (let x = ox; x <= this.width; x += step) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, this.height);
    }
    for (let y = oy; y <= this.height; y += step) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(this.width, Math.round(y) + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Whose each desk is, on it: a published desk that moves keeps its owner. */
  private paintClaims(state: EditorState) {
    if (!this.shown || this.cam.zoom < 0.45 || !state.claims.length) return;
    const ctx = this.ctx;
    const owners = new Map(state.claims.map((claim) => [claim.desk, claim.name]));
    ctx.font = `500 11px ${getComputedStyle(this.canvas).fontFamily}`;
    ctx.textBaseline = "middle";
    for (const item of this.shown.layout.items) {
      if (!isDesk(item.item)) continue;
      const name = owners.get(deskKey(item.id));
      if (!name) continue;
      const box = this.entryBox(item.id);
      if (!box) continue;
      const top = this.toScreen(box.x + box.w / 2, box.y);
      const text = name.length > 16 ? `${name.slice(0, 15)}…` : name;
      const w = ctx.measureText(text).width + 12;
      const x = top.x - w / 2;
      const y = top.y - 22;
      ctx.fillStyle = this.colors.paper;
      ctx.globalAlpha = 0.94;
      ctx.beginPath();
      ctx.roundRect(x, y, w, 18, 9);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.colors.ink;
      ctx.fillText(text, x + 6, y + 9.5);
    }
  }

  private paintProblems(state: EditorState) {
    const problems = state.problems;
    if (!problems?.length || !this.shown || this.drag) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = this.colors.signal;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    for (const problem of problems) {
      const box = this.problemBox(problem, state);
      if (!box) continue;
      const a = this.toScreen(box.x, box.y);
      const b = this.toScreen(box.x + box.w, box.y + box.h);
      ctx.beginPath();
      ctx.roundRect(a.x - 3, a.y - 3, b.x - a.x + 6, b.y - a.y + 6, 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Where on the floor a problem is, when it's somewhere. */
  problemBox(problem: { room?: string; desk?: string; tile?: [number, number] }, state = editor.get()): Box | null {
    const layout = state.layout;
    if (!layout) return null;
    if (problem.desk) return this.entryBox(problem.desk.split("/")[0]);
    if (problem.room) {
      const room = roomOf(layout, problem.room);
      return room ? rectBox(room.rect) : null;
    }
    if (problem.tile) return { x: problem.tile[0] * TILE, y: problem.tile[1] * TILE, w: TILE, h: TILE };
    return null;
  }

  private paintSelection(state: EditorState) {
    const ctx = this.ctx;
    const drag = this.drag;
    const selected = state.selection;
    // What the pointer is over: a light edge round its own shape (pixel art's own edges are dark already).
    const hover = this.hover;
    if (!drag && hover && !state.placing && hover.kind !== "ground" && hover.kind !== "handle") {
      const same =
        (hover.kind === "entry" && selected?.kind === "items" && selected.ids.includes(hover.id)) ||
        (hover.kind === "room" && selected?.kind === "room" && selected.id === hover.id) ||
        (hover.kind === "piece" && selected?.kind === "piece" && selected.key === hover.key) ||
        (hover.kind === "carpet" && selected?.kind === "carpet" && selected.room === hover.room && selected.index === hover.index);
      if (!same) {
        if (hover.kind === "carpet") {
          const room = state.layout && roomOf(state.layout, hover.room);
          const rect = room && carpetRect(room, hover.index);
          if (rect) this.outline(rectBox(rect), 1, 0.4);
        } else if (hover.kind === "room") {
          const room = hover.id !== state.layout?.plan.main && state.layout ? roomOf(state.layout, hover.id) : null;
          if (room) this.outline(rectBox(room.rect), 1, 0.4);
        } else this.ring(this.partsOf(hover), [{ radius: 2.5, color: this.colors.paper, alpha: 0.85 }]);
      }
    }
    if (drag?.kind === "marquee") {
      const a = this.toScreen(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1));
      const b = this.toScreen(Math.max(drag.x0, drag.x1), Math.max(drag.y0, drag.y1));
      ctx.fillStyle = this.colors.ink;
      ctx.globalAlpha = 0.06;
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = this.colors.ink;
      ctx.lineWidth = 1;
      ctx.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y);
      ctx.globalAlpha = 1;
    }
    if (drag?.kind === "room") {
      if (drag.rect) this.outline(rectBox(drag.rect), 1.5, 1);
      return;
    }
    if (!selected) return;

    // A carpet: its edge, and what stands on it carried with it.
    if (selected.kind === "carpet") {
      const box = this.selectionBox(state);
      if (box) this.outline(box, 1.5, 1);
      // Its corners and edges pull it bigger or smaller; not while it's being carried.
      if (box && drag?.kind !== "carpet") for (const [handle, point] of this.handlePoints(box)) this.handle(handle, point, false, this.hover?.kind === "handle" && this.hover.handle === handle);
      return;
    }

    // Something on the floor: a line round its own shape, a light edge outside it so it reads on any floor.
    if (selected.kind !== "room") {
      const moved = drag?.kind === "items" || drag?.kind === "piece" ? drag : null;
      let parts =
        selected.kind === "items"
          ? selected.ids.flatMap((id) => this.partsOf({ kind: "entry", id }, moved?.dx, moved?.dy))
          : this.partsOf({ kind: "piece", key: selected.key }, moved?.dx, moved?.dy);
      let ok = drag?.kind === "items" ? drag.ok : true;
      if (drag?.kind === "extend") {
        const gone = new Set(drag.run.remove);
        parts = [...drag.ids.filter((id) => !gone.has(id)).flatMap((id) => this.partsOf({ kind: "entry", id })), ...this.deskGhosts(drag.run.add)];
        ok = drag.ok;
      } else if (drag?.kind === "stretch") {
        const entry = state.layout?.items.find((item) => item.id === drag.id);
        if (entry) parts = tableParts(entry.item, entry.x + this.stretchShift(drag), entry.y, drag.cols);
        ok = drag.ok;
      }
      this.ring(parts, [
        { radius: 3.5, color: this.colors.paper, alpha: 0.9 },
        { radius: 1.75, color: ok ? this.colors.ink : this.colors.signal, alpha: 1 },
      ]);
      if (moved) return;
    }

    const grips = this.grips(state);
    let box = grips?.box ?? null;
    const resizing = drag?.kind === "resize" ? drag : null;
    if (resizing) box = rectBox(resizing.rect);
    if (drag?.kind === "extend" || drag?.kind === "stretch") box = this.growingBox(state) ?? box;
    const bad = (resizing && !resizing.valid) || ((drag?.kind === "extend" || drag?.kind === "stretch") && !drag.ok);
    if (selected.kind === "room" && box) this.outline(box, 1.5, 1, bad ? this.colors.signal : this.colors.ink);
    if (!grips || !box) return;
    for (const [handle, point] of this.handlePoints(box, grips.handles)) this.handle(handle, point, !!bad, this.hover?.kind === "handle" && this.hover.handle === handle);
    if (resizing) {
      const [x0, y0, x1, y1] = resizing.rect;
      this.label(`${x1 - x0 + 1} × ${y1 - y0 + 1}`, this.toScreen(box.x + box.w / 2, box.y + box.h), resizing.valid);
    } else if (drag?.kind === "extend" && drag.steps) {
      const count = drag.steps > 0 ? drag.run.add.length : drag.run.remove.length;
      this.label(`${drag.steps > 0 ? "+" : "−"}${count}`, this.toScreen(box.x + box.w / 2, box.y + box.h), drag.ok);
    } else if (drag?.kind === "stretch") {
      this.label(`${drag.cols + 2} × 3`, this.toScreen(box.x + box.w / 2, box.y + box.h), drag.ok);
    }
  }

  /** Where desks being added or a table being made longer will reach: their handles go there. */
  private growingBox(state: EditorState): Box | null {
    const drag = this.drag;
    if (drag?.kind === "extend") {
      const gone = new Set(drag.run.remove);
      const boxes = drag.ids.filter((id) => !gone.has(id)).map((id) => this.entryBox(id)).filter((box): box is Box => !!box);
      for (const ghost of this.deskGhosts(drag.run.add)) boxes.push(pieceBox(ghost));
      return union(boxes);
    }
    if (drag?.kind === "stretch") {
      const entry = state.layout?.items.find((item) => item.id === drag.id);
      return entry ? union(tableParts(entry.item, entry.x + this.stretchShift(drag), entry.y, drag.cols).map(pieceBox)) : null;
    }
    return null;
  }

  /** A handle: a pill on a side, a square at a corner. */
  private handle(handle: Handle, point: { x: number; y: number }, bad: boolean, hot: boolean) {
    const ctx = this.ctx;
    const side = handle.length === 1;
    const grow = hot ? 2 : 0;
    const [w, h] = side ? (handle === "e" || handle === "w" ? [6 + grow, 18 + grow] : [18 + grow, 6 + grow]) : [9 + grow, 9 + grow];
    const radius = side ? Math.min(w, h) / 2 : 2.5;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.18)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = this.colors.paper;
    ctx.beginPath();
    ctx.roundRect(point.x - w / 2, point.y - h / 2, w, h, radius);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = bad ? this.colors.signal : this.colors.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(point.x - w / 2, point.y - h / 2, w, h, radius);
    ctx.stroke();
  }

  /**
   * A line round things' own shapes, in screen pixels: each band drawn as
   * their silhouettes nudged out every way, their insides cut away, then
   * tinted. Worked on a canvas of its own, only over where they are.
   */
  private ring(parts: Array<{ frame: string; x: number; y: number }>, bands: Array<{ radius: number; color: string; alpha: number }>) {
    if (!parts.length || !this.imageReady) return;
    const scale = this.cam.zoom * this.dpr;
    const boxes = parts.map((part) => {
      const f = frameOf(FRAMES, part.frame);
      return { x: part.x, y: part.y, w: f?.[2] ?? 0, h: f?.[3] ?? 0 };
    });
    const all = union(boxes);
    if (!all) return;
    const pad = 8 * this.dpr;
    const x0 = Math.max(0, Math.floor((all.x - this.cam.x) * scale - pad));
    const y0 = Math.max(0, Math.floor((all.y - this.cam.y) * scale - pad));
    const x1 = Math.min(this.canvas.width, Math.ceil((all.x + all.w - this.cam.x) * scale + pad));
    const y1 = Math.min(this.canvas.height, Math.ceil((all.y + all.h - this.cam.y) * scale + pad));
    if (x1 <= x0 || y1 <= y0) return;
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.71, 0.71], [-0.71, 0.71], [0.71, -0.71], [-0.71, -0.71]];
    bands.forEach((band, i) => {
      const canvas = this.rings[i % this.rings.length];
      if (canvas.width < this.canvas.width || canvas.height < this.canvas.height) [canvas.width, canvas.height] = [this.canvas.width, this.canvas.height];
      const g = canvas.getContext("2d")!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "source-over";
      g.clearRect(x0, y0, x1 - x0, y1 - y0);
      g.setTransform(scale, 0, 0, scale, -this.cam.x * scale, -this.cam.y * scale);
      g.imageSmoothingEnabled = scale < 1;
      const r = (band.radius * this.dpr) / scale;
      for (const part of parts) {
        const mask = this.mask(part.frame);
        if (mask) for (const [dx, dy] of DIRS) g.drawImage(mask, part.x + dx * r, part.y + dy * r);
      }
      g.globalCompositeOperation = "destination-out";
      for (const part of parts) {
        const mask = this.mask(part.frame);
        if (mask) g.drawImage(mask, part.x, part.y);
      }
      g.globalCompositeOperation = "source-in";
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = band.color;
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.globalCompositeOperation = "source-over";
      const ctx = this.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = band.alpha;
      ctx.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    });
  }

  /** The lines what's dragged is lined up on. */
  private paintGuides() {
    if (!this.guides.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = this.colors.signal;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    for (const guide of this.guides) {
      const a = guide.axis === "x" ? this.toScreen(guide.at, guide.from) : this.toScreen(guide.from, guide.at);
      const b = guide.axis === "x" ? this.toScreen(guide.at, guide.to) : this.toScreen(guide.to, guide.at);
      if (guide.axis === "x") {
        const x = Math.round(a.x) + 0.5;
        ctx.moveTo(x, a.y - 8);
        ctx.lineTo(x, b.y + 8);
      } else {
        const y = Math.round(a.y) + 0.5;
        ctx.moveTo(a.x - 8, y);
        ctx.lineTo(b.x + 8, y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  private outline(box: Box, width: number, alpha: number, color = this.colors.ink) {
    const ctx = this.ctx;
    const a = this.toScreen(box.x, box.y);
    const b = this.toScreen(box.x + box.w, box.y + box.h);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.roundRect(Math.round(a.x) - 2.5, Math.round(a.y) - 2.5, Math.round(b.x - a.x) + 5, Math.round(b.y - a.y) + 5, 4);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private label(text: string, at: { x: number; y: number }, ok: boolean) {
    const ctx = this.ctx;
    ctx.font = `500 12px ${getComputedStyle(this.canvas).fontFamily}`;
    ctx.textBaseline = "middle";
    const w = ctx.measureText(text).width + 16;
    const x = at.x - w / 2;
    const y = at.y + 12;
    ctx.fillStyle = ok ? this.colors.ink : this.colors.signal;
    ctx.beginPath();
    ctx.roundRect(x, y, w, 22, 11);
    ctx.fill();
    ctx.fillStyle = this.colors.paper;
    ctx.fillText(text, x + 8, y + 11.5);
  }

  /** The toolbar's place, told to React only when it moved. */
  private report(state: EditorState, busy: boolean) {
    const box = !busy && !state.placing ? this.selectionBox(state) : null;
    let selection: Box | null = null;
    if (box) {
      const a = this.toScreen(box.x, box.y);
      const b = this.toScreen(box.x + box.w, box.y + box.h);
      selection = { x: Math.round(a.x), y: Math.round(a.y), w: Math.round(b.x - a.x), h: Math.round(b.y - a.y) };
    }
    const view: BoardView = { selection, busy, zoom: Math.round(this.cam.zoom * 100) / 100 };
    const key = JSON.stringify(view);
    if (key === this.lastView) return;
    this.lastView = key;
    this.onView(view);
  }

  /** The main meeting room: kept, whatever else goes. */
  static isKept(layout: OfficeLayout, id: string) {
    return id === layout.plan.main || id === MEETING;
  }
}
