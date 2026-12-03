import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_STAGE, chooseStage, type StagePerson } from "./meetingStage.ts";

const people = (n: number, cameras = n): StagePerson[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, cameraOn: i < cameras, screen: false }));
const choose = (peers: StagePerson[], more: Partial<Parameters<typeof chooseStage>[0]> = {}) =>
  chooseStage({ peers, speaking: new Set(), spokeAt: new Map(), mode: "stage", previous: EMPTY_STAGE, now: 10_000, ...more });

test("a small meeting is everyone in a grid, every camera received", () => {
  const stage = choose(people(3, 2));
  assert.deepEqual(stage.grid, ["p0", "p1", "p2"]);
  assert.deepEqual(stage.side, []);
  assert.equal(stage.more, 0);
  assert.deepEqual(
    stage.videos.map((video) => [video.userId, video.quality]),
    [
      ["p0", "medium"],
      ["p1", "medium"],
    ],
  );
});

test("one other person in the grid is received sharp; nine is too many for it", () => {
  assert.equal(choose(people(1)).videos[0].quality, "high");
  const big = choose(people(9));
  assert.equal(big.grid, null);
  assert.equal(big.side.length + big.more + 1, 9);
});

test("a shared screen or a pin gives the stage to the big card", () => {
  const sharing = choose([...people(2), { id: "s", cameraOn: false, screen: true }]);
  assert.equal(sharing.grid, null);
  assert.deepEqual(sharing.focus, { kind: "screen", id: "s" });
  const pinned = choose(people(3), { pin: { id: "p1", kind: "camera" } });
  assert.equal(pinned.grid, null);
  assert.deepEqual(pinned.focus, { kind: "camera", id: "p1" });
});

test("a phone's grid is four at most, and the floor's card never a grid", () => {
  assert.deepEqual(choose(people(3), { mode: "phone" }).grid, ["p0", "p1", "p2"]);
  assert.equal(choose(people(4), { mode: "phone" }).grid, null);
  assert.equal(choose(people(2), { mode: "mini" }).grid, null);
});

test("beside a board: the person talking at 360p and two more small, never a grid or a screen", () => {
  const few = choose(people(3), { mode: "board" });
  assert.equal(few.grid, null);
  assert.equal(few.side.length, 2);
  assert.deepEqual(
    few.videos.map((video) => video.quality),
    ["medium", "low", "low"],
  );
  const many = choose([...people(6), { id: "s", cameraOn: false, screen: true }], { mode: "board" });
  assert.equal(many.focus?.kind, "camera");
  assert.equal(many.side.length, 1);
  assert.equal(many.videos.length, 2);
  assert.ok(many.videos.every((video) => video.kind === "camera"));
});
