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

test("the column: whoever talked lately, camera or not, then cameras before people who spoke long ago", () => {
  // Ten others: p0–p3 on camera, p4–p9 not. p9 is talking; p5 talked 10 s ago; p6 and p7 a minute or more ago.
  const peers = people(10, 4);
  const now = 200_000;
  const spokeAt = new Map([["p9", now - 2000], ["p5", now - 10_000], ["p6", now - 60_000], ["p7", now - 90_000]]);
  const stage = choose(peers, { speaking: new Set(["p9"]), spokeAt, now });
  assert.deepEqual(stage.focus, { kind: "camera", id: "p9" });
  // Room for two (the third place is "+n more"): p5, then the first camera, not p6.
  assert.deepEqual(stage.side, ["p5", "p0"]);
  assert.deepEqual(
    stage.videos.map((video) => [video.userId, video.quality]),
    [["p0", "low"]],
  );
});

test("someone in the column who spoke long ago with their camera off makes way for a camera", () => {
  const peers = people(10, 4);
  const now = 200_000;
  const spokeAt = new Map([["p9", now - 2000], ["p6", now - 60_000]]);
  const previous = { ...EMPTY_STAGE, focus: { kind: "camera" as const, id: "p9" }, focusSince: now - 5000, side: ["p6", "p0"] };
  const stage = choose(peers, { speaking: new Set(["p9"]), spokeAt, now, previous });
  assert.deepEqual(stage.side, ["p0", "p1"]);
});

test("the column holds its place against a newcomer who spoke at about the same time, and only a newcomer makes way", () => {
  const peers = people(10, 10);
  const now = 200_000;
  // p3 and p5 were in the column; p4 spoke 1 s after p5, p3 more recently than both.
  const spokeAt = new Map([["p9", now - 2000], ["p3", now - 18_000], ["p4", now - 20_000], ["p5", now - 21_000]]);
  const previous = { ...EMPTY_STAGE, focus: { kind: "camera" as const, id: "p9" }, focusSince: now - 5000, side: ["p3", "p5"] };
  const stage = choose(peers, { speaking: new Set(["p9"]), spokeAt, now, previous });
  assert.deepEqual(stage.side, ["p3", "p5"]);
  // Clearly more recent, p4 takes p5's place; p3 stays where it was.
  const later = choose(peers, { speaking: new Set(["p9"]), spokeAt: new Map([...spokeAt, ["p4", now - 10_000]]), now, previous });
  assert.deepEqual(later.side, ["p3", "p4"]);
});

test("the stage looks again when someone in the column stops counting as having talked lately", () => {
  const peers = people(10, 4);
  const now = 200_000;
  const spokeAt = new Map([["p9", now - 2000], ["p5", now - 10_000]]);
  const stage = choose(peers, { speaking: new Set(["p9"]), spokeAt, now });
  assert.deepEqual(stage.side, ["p5", "p0"]);
  assert.equal(stage.recheckIn, 20_000);
  // Then, with nothing else changed, p5 gives way to a camera.
  const later = choose(peers, { speaking: new Set(["p9"]), spokeAt, now: now + 20_000, previous: stage });
  assert.deepEqual(later.side, ["p0", "p1"]);
});
