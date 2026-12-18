import { describe, expect, it } from "vitest";
import atlas from "shared-protocol/catalog/atlas.json";
import { frameOf } from "shared-protocol/frames";
import { CAMPUS_LAYOUT, cleanLayout, layoutFloor } from "shared-protocol/layout";

const FRAMES = atlas.frames as unknown as Record<string, [number, number, number, number]>;
const TABLE = CAMPUS_LAYOUT.items.find((item) => item.item === "meeting-table")!;
const sized = (cols: number) => ({
  ...CAMPUS_LAYOUT,
  items: CAMPUS_LAYOUT.items.map((item) => (item.id === TABLE.id ? { ...item, size: { cols, sides: 1 } } : item)),
});

describe("meeting tables made to measure", () => {
  it("keeps a table's length through checking, and draws it from slices of its own picture", () => {
    const layout = cleanLayout(sized(7))!;
    expect(layout.items.find((item) => item.id === TABLE.id)?.size).toEqual({ cols: 7, sides: 1 });
    const floor = layoutFloor(layout, 1);
    const parts = floor.pieces.filter((piece) => piece.item.startsWith("meeting-table@") && piece.y === TABLE.y && piece.x >= TABLE.x && piece.x < TABLE.x + 640);
    // Its two ends and its middle, end to end: 2 + 7 tiles.
    expect(parts.reduce((width, piece) => width + frameOf(FRAMES, piece.item)![2], 0)).toBe(9 * 32);
    expect(Math.max(...parts.map((piece) => piece.x + frameOf(FRAMES, piece.item)![2]))).toBe(TABLE.x + 9 * 32);
    // Everything on the floor has a picture on the atlas, slices included.
    for (const piece of floor.pieces) expect(frameOf(FRAMES, piece.item), piece.item).not.toBeNull();
  });

  it("draws a table at its own length as its own picture", () => {
    const floor = layoutFloor(cleanLayout(sized(5))!, 1);
    expect(floor.pieces.some((piece) => piece.item === "meeting-table" && piece.x === TABLE.x && piece.y === TABLE.y)).toBe(true);
  });

  it("refuses a length a table can't be", () => {
    expect(cleanLayout(sized(0))).toBeNull();
    expect(cleanLayout(sized(40))).toBeNull();
  });
});
