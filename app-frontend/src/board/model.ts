import { createRecordType, Store, StoreSchema, type RecordId, type UnknownRecord } from "@tldraw/store";
import { checkShape, type BoardColor, type BoardShape, type BoardSize, type ShapeId } from "shared-protocol/board";

/**
 * A board's shapes, kept in tldraw's record store (MIT, @tldraw/store): every
 * shape a record, each change a diff that says what it was and what it became,
 * and reactive reads, so what draws a shape re-draws only when that shape
 * changes. The shapes themselves are shared-protocol's, checked the same way
 * here as on the board's own object.
 */
export type Shape = BoardShape & UnknownRecord & { id: ShapeId & RecordId<UnknownRecord> };

export const ShapeType = createRecordType<Shape>("shape", {
  scope: "document",
  validator: {
    validate(record) {
      const shape = checkShape(record);
      if (!shape) throw new Error("Not a shape");
      return shape as Shape;
    },
  },
});

const schema = StoreSchema.create<Shape>({ shape: ShapeType });

export type BoardStore = Store<Shape>;
export const makeStore = (): BoardStore => new Store({ schema, props: {} });

/** A new shape's id: random, so whoever adds it needs nobody's say. */
export const newId = (): ShapeId => {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return `shape:${btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, (c) => (c === "+" ? "-" : c === "/" ? "_" : ""))}` as ShapeId;
};

/** The colours, on the board's white: a line's, and a note's or a fill's paler one. */
export const INK: Record<BoardColor, string> = {
  black: "#1d1d1f",
  grey: "#8a8a8e",
  red: "#e5484d",
  orange: "#f76b15",
  yellow: "#e5a50a",
  green: "#2f9e64",
  blue: "#2f5bff",
  violet: "#8e4ec6",
};
export const PAPER: Record<BoardColor, string> = {
  black: "#ececee",
  grey: "#f3f3f4",
  red: "#ffe1e1",
  orange: "#ffe6d4",
  yellow: "#fff2a8",
  green: "#d9f5e3",
  blue: "#dfe7ff",
  violet: "#efe2fb",
};

/** A line's width on the board, by size; a highlighter's is wider. */
export const STROKE: Record<BoardSize, number> = { s: 2, m: 4, l: 8, xl: 14 };
export const MARKER = 3.2;
/** Text's size, by size; a note's text is one size. */
export const FONT: Record<BoardSize, number> = { s: 16, m: 22, l: 32, xl: 48 };
export const NOTE_FONT = 20;
export const NOTE_SIDE = 200;
export const NOTE_PAD = 16;
export const FONT_FAMILY = "Geist, ui-sans-serif, system-ui, sans-serif";
export const LINE_HEIGHT = 1.3;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const boxContains = (box: Box, x: number, y: number) => x >= box.x && y >= box.y && x <= box.x + box.w && y <= box.y + box.h;
export const boxesTouch = (a: Box, b: Box) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const boxAround = (boxes: Box[]): Box | null => {
  if (!boxes.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.w);
    maxY = Math.max(maxY, box.y + box.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
};
export const grow = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });
