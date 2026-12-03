import { test } from "node:test";
import assert from "node:assert/strict";
import type { BoxShape } from "shared-protocol/board";
import { BoardEditor } from "./editor.ts";
import type { Shape } from "./model.ts";

const box = (id: string, more: Partial<BoxShape> = {}): Shape =>
  ({ id: `shape:${id}`, typeName: "shape", kind: "rect", x: 100, y: 100, w: 80, h: 60, index: "a1", by: "ava", color: "blue", size: "m", fill: false, ...more }) as BoxShape as Shape;

const editor = () => {
  const one = new BoardEditor(async () => null);
  one.setViewport(800, 600);
  return one;
};
/** Drags with the select tool, in board coordinates (the camera turned to screen ones). */
const drag = (one: BoardEditor, from: [number, number], steps: [number, number][], between?: () => void) => {
  const at = (x: number, y: number) => one.toScreen(x, y);
  const start = at(...from);
  one.down(start.x, start.y, 0, { shift: false, touch: false });
  steps.forEach(([x, y], i) => {
    if (i === 1) between?.();
    const point = at(x, y);
    one.move(point.x, point.y, [point]);
  });
  one.up();
};
/** A change from someone else, as the board's sync lays it on. */
const theirs = (one: BoardEditor, shape: Shape) => one.store.mergeRemoteChanges(() => one.store.put([shape]));

test("undoing your move leaves the colour someone else gave the shape meanwhile", () => {
  const one = editor();
  one.put([box("moved")]);
  one.mark();
  one.update("shape:moved", { x: 300 });
  theirs(one, { ...one.get("shape:moved")!, color: "red" } as Shape);
  one.undo();
  const shape = one.get("shape:moved") as BoxShape;
  assert.equal(shape.x, 100);
  assert.equal(shape.color, "red");
  one.redo();
  assert.equal((one.get("shape:moved") as BoxShape).x, 300);
  assert.equal((one.get("shape:moved") as BoxShape).color, "red");
});

test("dragging a shape someone else takes off meanwhile doesn't bring it back", () => {
  const one = editor();
  one.put([box("dragged")]);
  one.tool.set("select");
  one.select(["shape:dragged"]);
  drag(one, [120, 120], [[160, 160], [200, 200]], () => one.store.mergeRemoteChanges(() => one.store.remove(["shape:dragged" as Shape["id"]])));
  assert.equal(one.get("shape:dragged"), undefined);
});

test("dragging a shape keeps the colour someone else gave it meanwhile", () => {
  const one = editor();
  one.put([box("noted")]);
  one.tool.set("select");
  one.select(["shape:noted"]);
  drag(one, [120, 120], [[160, 160], [200, 200]], () => theirs(one, { ...one.get("shape:noted")!, color: "green" } as Shape));
  const shape = one.get("shape:noted") as BoxShape;
  assert.equal(shape.color, "green");
  assert.equal(shape.x, 180);
});
