import { inkFits } from "shared-protocol/inkPoints";

/**
 * A whiteboard: what's on it, and what a page and the board's own object
 * (worker-realtime board.ts) say to each other.
 *
 * Everything on a board is a shape: a record with an id, a place and a few
 * fields for its kind. The board's object keeps the true copy and applies
 * every change in the order it arrives; a page applies its own changes at once
 * and puts them back on top of anyone else's that land first (app-frontend
 * board/sync.ts), so a board is the same everywhere once the changes settle.
 *
 * A stroke being drawn is not a change: its points go out as they come, to the
 * others only, and the finished stroke is put once, when the pen lifts.
 */

/** The colours a shape can be, by name, so a board reads the same in light and dark. */
export const BOARD_COLORS = ["black", "grey", "red", "orange", "yellow", "green", "blue", "violet"] as const;
export type BoardColor = (typeof BOARD_COLORS)[number];

/** How heavy a line is, or how big text is, by name. */
export const BOARD_SIZES = ["s", "m", "l", "xl"] as const;
export type BoardSize = (typeof BOARD_SIZES)[number];

export const SHAPE_KINDS = ["ink", "rect", "ellipse", "arrow", "line", "text", "sticky"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** A shape's id: `shape:` and a random part, made by whoever adds it. */
export type ShapeId = `shape:${string}`;

interface ShapeBase {
  id: ShapeId;
  typeName: "shape";
  /** Where it sits on the board (its top left, or a stroke's origin). */
  x: number;
  y: number;
  /**
   * Stacking order, as a fractional index (@tldraw/utils): later in order is
   * on top, and there's always room for one between two others. Two shapes
   * added at once can get the same one; then the id decides, the same way on
   * every screen (byStacking).
   */
  index: string;
  /** Who added it. */
  by: string;
}

/**
 * A pen or highlighter stroke: its points from (x, y), thinned when the pen
 * lifts and packed (inkPoints.ts): x, y pairs, or with a stylus, x, y and how
 * hard it pressed.
 */
export interface InkShape extends ShapeBase {
  kind: "ink";
  color: BoardColor;
  size: BoardSize;
  /** A highlighter is wide and see-through, and sits under ink. */
  marker: boolean;
  /** Drawn with a stylus: the points carry its pressure. */
  pen: boolean;
  points: string;
}

export interface BoxShape extends ShapeBase {
  kind: "rect" | "ellipse";
  w: number;
  h: number;
  color: BoardColor;
  size: BoardSize;
  /** Filled with a tint of its colour. */
  fill: boolean;
}

/** A straight line or an arrow from (x, y) to (x + dx, y + dy). */
export interface LineShape extends ShapeBase {
  kind: "arrow" | "line";
  dx: number;
  dy: number;
  color: BoardColor;
  size: BoardSize;
}

export interface TextShape extends ShapeBase {
  kind: "text";
  /** Wraps at this width; 0 grows with the text. */
  w: number;
  text: string;
  color: BoardColor;
  size: BoardSize;
}

export interface StickyShape extends ShapeBase {
  kind: "sticky";
  /** A note is square; this is its side. */
  w: number;
  text: string;
  color: BoardColor;
}

export type BoardShape = InkShape | BoxShape | LineShape | TextShape | StickyShape;

/** Most shapes on one board. */
export const BOARD_MAX_SHAPES = 6000;
/** Most points in one stroke (pairs). A long scribble is thinned well below this when the pen lifts. */
export const BOARD_MAX_INK_POINTS = 2000;
/** Most characters in a text or a note. */
export const BOARD_MAX_TEXT = 4000;
/** How far from the middle anything can be. */
export const BOARD_EXTENT = 1_000_000;
/** How large one shape can be across. */
const MAX_SPAN = 100_000;

const ID = /^shape:[\w-]{4,40}$/;
const USER = /^[\w-]{1,64}$/;
const INDEX = /^[0-9A-Za-z]{1,96}$/;
/** A packed stroke at its longest: BOARD_MAX_INK_POINTS points of 5 bytes, as base64. */
const MOST_INK_CHARS = Math.ceil(((9 + BOARD_MAX_INK_POINTS * 5) * 4) / 3) + 4;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const isNumber = (value: unknown, limit: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);

/**
 * A shape as it came from a page, checked field by field and rebuilt from only
 * the fields its kind has; null when anything is off. Both ends use it: the
 * board's object before keeping a change, a page before taking one in.
 */
export function checkShape(input: unknown): BoardShape | null {
  if (!input || typeof input !== "object") return null;
  const s = input as Record<string, unknown>;
  if (s.typeName !== "shape" || typeof s.id !== "string" || !ID.test(s.id)) return null;
  if (!isNumber(s.x, BOARD_EXTENT) || !isNumber(s.y, BOARD_EXTENT) || typeof s.index !== "string" || !INDEX.test(s.index)) return null;
  if (typeof s.by !== "string" || !USER.test(s.by)) return null;
  const base = { id: s.id as ShapeId, typeName: "shape" as const, x: s.x, y: s.y, index: s.index, by: s.by };

  switch (s.kind) {
    case "ink": {
      if (!oneOf(BOARD_COLORS, s.color) || !oneOf(BOARD_SIZES, s.size) || typeof s.marker !== "boolean" || typeof s.pen !== "boolean") return null;
      const points = s.points;
      if (typeof points !== "string" || points.length < 12 || points.length > MOST_INK_CHARS || !BASE64.test(points)) return null;
      // Really a stroke: whole points that read back as numbers, within a shape's reach of where it starts.
      if (!inkFits(points, s.pen, BOARD_MAX_INK_POINTS, MAX_SPAN)) return null;
      return { ...base, kind: "ink", color: s.color, size: s.size, marker: s.marker, pen: s.pen, points };
    }
    case "rect":
    case "ellipse": {
      if (!oneOf(BOARD_COLORS, s.color) || !oneOf(BOARD_SIZES, s.size) || typeof s.fill !== "boolean") return null;
      if (!isNumber(s.w, MAX_SPAN) || !isNumber(s.h, MAX_SPAN) || s.w < 1 || s.h < 1) return null;
      return { ...base, kind: s.kind, w: s.w, h: s.h, color: s.color, size: s.size, fill: s.fill };
    }
    case "arrow":
    case "line": {
      if (!oneOf(BOARD_COLORS, s.color) || !oneOf(BOARD_SIZES, s.size)) return null;
      if (!isNumber(s.dx, MAX_SPAN) || !isNumber(s.dy, MAX_SPAN)) return null;
      return { ...base, kind: s.kind, dx: s.dx, dy: s.dy, color: s.color, size: s.size };
    }
    case "text": {
      if (!oneOf(BOARD_COLORS, s.color) || !oneOf(BOARD_SIZES, s.size)) return null;
      if (!isNumber(s.w, MAX_SPAN) || s.w < 0 || typeof s.text !== "string" || s.text.length > BOARD_MAX_TEXT) return null;
      return { ...base, kind: "text", w: s.w, text: s.text, color: s.color, size: s.size };
    }
    case "sticky": {
      if (!oneOf(BOARD_COLORS, s.color) || !isNumber(s.w, 4000) || s.w < 40) return null;
      if (typeof s.text !== "string" || s.text.length > BOARD_MAX_TEXT) return null;
      return { ...base, kind: "sticky", w: s.w, text: s.text, color: s.color };
    }
    default:
      return null;
  }
}

/** Stacking order: by fractional index, and between two with the same one, by id, the same on every screen. */
export function byStacking(a: { index: string; id: string }, b: { index: string; id: string }): number {
  if (a.index !== b.index) return a.index < b.index ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * One change to a board: a shape put whole (added, or replaced), some of a
 * shape's fields set (a move sends x and y, not a stroke's every point), or a
 * shape taken off. Applying the same change twice changes nothing more, so a
 * page that lost its connection can send again what it isn't sure arrived.
 */
export type BoardOp =
  | { o: "put"; shape: BoardShape }
  | { o: "set"; id: ShapeId; fields: Partial<BoardShape> }
  | { o: "del"; id: ShapeId };

/** Fields a `set` may not change: what a shape is, and whose. */
export const FIXED_FIELDS = ["id", "typeName", "kind", "by"] as const;

/** A `set` applied to the shape it's for, checked whole; null if the result isn't a shape. */
export function applySet(shape: BoardShape, fields: Partial<BoardShape>): BoardShape | null {
  const next: Record<string, unknown> = { ...shape };
  for (const [key, value] of Object.entries(fields)) {
    if ((FIXED_FIELDS as readonly string[]).includes(key)) continue;
    next[key] = value;
  }
  return checkShape(next);
}

/** Someone on a board. */
export interface BoardPerson {
  id: string;
  name: string;
  character: string;
  face?: string;
}

/** A stroke being drawn: who, how, and the points since the last of these (on the board, not from the stroke's origin). */
export interface LiveStroke {
  /** The id the finished stroke will have. */
  id: ShapeId;
  color: BoardColor;
  size: BoardSize;
  marker: boolean;
  /** A stylus: the points are x, y, pressure triples. */
  pen: boolean;
  points: number[];
  /** The pen lifted: the stroke is done (and its shape follows), or was let go. */
  end?: true;
}

/** How long a page waits between sending batches of changes, points or cursor moves, with others at the board. */
export const BOARD_SEND_MS = 50;
/** And alone at it: nobody is waiting to see it, so fewer, bigger batches (the last goes as the board closes). */
export const BOARD_SEND_ALONE_MS = 600;
/** Most changes in one push; a bigger change (undoing a cleared board) goes in several. */
export const BOARD_PUSH_OPS = 400;
/** And most characters: a connection takes a message of a megabyte at most, so a push stays well under. */
export const BOARD_PUSH_CHARS = 400_000;

export type BoardClientMessage =
  /** Changes, numbered by the page so the board can say how it kept them. */
  | { t: "push"; n: number; ops: BoardOp[] }
  | ({ t: "live" } & LiveStroke)
  /** Where your pointer is on the board; null when it left. */
  | { t: "cursor"; x: number; y: number }
  | { t: "cursor"; x: null; y: null };

export type BoardServerMessage =
  /**
   * On arriving and after a reconnect: everyone at the board, and the board.
   * A page that says which `clock` it last saw (its copy in the browser, or
   * before the connection dropped) is sent only what changed since: the
   * shapes changed and the ids taken off. Otherwise, or if that's too long
   * ago to know, it's sent everything (`full`). A big board comes in parts:
   * `shapes` messages follow until one is `done`.
   */
  | { t: "hello"; you: string; people: BoardPerson[]; clock: number; full: boolean; shapes: BoardShape[]; deleted: ShapeId[]; done: boolean }
  | { t: "shapes"; shapes: BoardShape[]; done: boolean }
  /**
   * Your push `n` is kept, as of `clock`; everyone else has been sent it. A
   * change the board couldn't keep comes back in `fix`, the shape as the board
   * has it (or taken off), so your screen goes back to the truth.
   */
  | { t: "ack"; n: number; clock: number; fix?: BoardOp[] }
  /** Someone else's changes, in the order the board kept them, as of `clock`. */
  | { t: "ops"; by: string; ops: BoardOp[]; clock: number }
  | ({ t: "live"; by: string } & LiveStroke)
  | { t: "cursor"; by: string; x: number | null; y: number | null }
  | { t: "joined"; person: BoardPerson }
  | { t: "left"; id: string }
  /** `full`: the board can't take more shapes; `slow_down`: too many messages. */
  | { t: "error"; code: "full" | "bad_message" | "slow_down" };

/**
 * Which board a floor, meeting or call opens. The office board is the one the
 * boards on the floor share; a meeting has its own; two people on a call share
 * one of their own, the same each time they talk.
 */
export type BoardDoc = "office" | `meeting-${string}` | `call-${string}`;
const DOC = /^(office|meeting-[\w-]{1,64}|call-[\w-]{1,64}\.[\w-]{1,64})$/;
export const isBoardDoc = (value: unknown): value is BoardDoc => typeof value === "string" && DOC.test(value);

/** The board two people share on their calls: named by both, in order, so it's the same from either end. */
export const callBoard = (a: string, b: string): BoardDoc => `call-${[a, b].sort().join(".")}`;

/** Whether a board is a call's that this person is one of the two on. */
export function onCallBoard(doc: BoardDoc, userId: string): boolean {
  if (!doc.startsWith("call-")) return false;
  const [a, b, ...rest] = doc.slice(5).split(".");
  return !rest.length && !!a && !!b && a < b && (a === userId || b === userId);
}

/** The name a board's object goes by (and its ticket's room): the room it belongs to and which board. */
export const boardRoom = (room: string, doc: BoardDoc) => `board:${room}:${doc}`;
