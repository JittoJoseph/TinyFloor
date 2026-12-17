import { test } from "node:test";
import assert from "node:assert/strict";
import { featuredLayout, gridLayout, GAP } from "./stageLayout.ts";

const room = { width: 1400, height: 760 };
const inside = (box: { x: number; y: number; width: number; height: number }, area = room) =>
  box.x >= 0 && box.y >= 0 && box.x + box.width <= area.width + 0.5 && box.y + box.height <= area.height + 0.5;

test("two people sit side by side at a comfortable size, in the middle", () => {
  const [a, b] = gridLayout(room, 2, false);
  assert.equal(a.y, b.y);
  assert.equal(a.width, 560);
  assert.equal(b.x - (a.x + a.width), GAP);
  // Centred: as much room on the left as on the right.
  assert.ok(Math.abs(a.x - (room.width - (b.x + b.width))) <= 1);
});

test("alone, one card a little bigger; a crowd fills the room", () => {
  assert.equal(gridLayout(room, 1, false)[0].width, 720);
  const nine = gridLayout(room, 9, false);
  assert.equal(new Set(nine.map((box) => box.y)).size, 3);
  assert.ok(nine.every((box) => inside(box)));
});

test("a short last row sits in the middle", () => {
  const five = gridLayout(room, 5, false);
  const rows = [...new Set(five.map((box) => box.y))];
  assert.equal(rows.length, 2);
  const last = five.filter((box) => box.y === rows[1]);
  const left = last[0].x;
  const right = room.width - (last[last.length - 1].x + last[last.length - 1].width);
  assert.ok(Math.abs(left - right) <= 1);
});

test("a screen takes the room, with a column of same-size cards beside it, centred", () => {
  const { big, column } = featuredLayout(room, 3, false);
  assert.equal(big.height, room.height);
  assert.equal(column.length, 3);
  assert.equal(new Set(column.map((box) => box.width)).size, 1);
  assert.equal(column[0].x, big.width + GAP);
  assert.ok(column.every((box) => inside(box)));
  const top = column[0].y;
  const bottom = room.height - (column[2].y + column[2].height);
  assert.ok(Math.abs(top - bottom) <= 1);
  // The cards keep their size however many there are.
  assert.equal(featuredLayout(room, 1, false).column[0].width, column[0].width);
});

test("on a phone, a strip under the screen", () => {
  const phone = { width: 360, height: 620 };
  const { big, column } = featuredLayout(phone, 3, true);
  assert.equal(big.width, phone.width);
  assert.ok(column.every((box) => box.y > big.height && inside(box, phone)));
});

test("a screen whose shape is known gets a card of that shape, set in the middle with its column", () => {
  const { big, column } = featuredLayout(room, 2, false, 4 / 3);
  assert.equal(big.height, room.height);
  assert.equal(big.width, Math.round(room.height * (4 / 3)));
  assert.equal(column[0].x, big.x + big.width + GAP);
  const left = big.x;
  const right = room.width - (column[0].x + column[0].width);
  assert.ok(Math.abs(left - right) <= 1);
  // A wide one fills the width and sits in the middle of the height.
  const wide = featuredLayout(room, 2, false, 21 / 9).big;
  assert.equal(wide.x, 0);
  assert.ok(Math.abs(wide.y - (room.height - wide.height - wide.y)) <= 1);
});

test("on a short stage the column's cards shrink to fit rather than run off it", () => {
  const short = { width: 1200, height: 300 };
  const { column } = featuredLayout(short, 4, false);
  assert.ok(column[0].y >= 0, `the first card starts at ${column[0].y}`);
  const last = column[column.length - 1];
  assert.ok(last.y + last.height <= short.height, `the last card ends at ${last.y + last.height}`);
  // Where they fit, they keep their usual size.
  assert.equal(featuredLayout(room, 4, false).column[0].width, featuredLayout(room, 1, false).column[0].width);
});
