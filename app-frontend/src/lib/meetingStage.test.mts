import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_STAGE, chooseStage, type StagePerson } from "./meetingStage.ts";

const people = (n: number, cameras = n): StagePerson[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, cameraOn: i < cameras, screen: false }));
const screen = (id: string): StagePerson => ({ id, cameraOn: false, screen: true });
// The column shows beside a big card: here, a screen s shared by someone with ten others.
const shared = (cameras: number) => [...people(10, cameras), screen("s")];
const showingS = { ...EMPTY_STAGE, focus: { kind: "screen" as const, id: "s" }, sharing: ["s"] };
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

test("one other person in the grid is received sharp; past eight, the grid's last card is the rest", () => {
  assert.equal(choose(people(1)).videos[0].quality, "high");
  const full = choose(people(8));
  assert.equal(full.grid?.length, 8);
  assert.equal(full.more, 0);
  const big = choose(people(12, 3));
  // Seven cards and "+5 more": cameras first, nobody having spoken yet.
  assert.deepEqual(big.grid, ["p0", "p1", "p2", "p3", "p4", "p5", "p6"]);
  assert.equal(big.more, 5);
  assert.deepEqual(
    big.videos.map((video) => [video.userId, video.quality]),
    [
      ["p0", "low"],
      ["p1", "low"],
      ["p2", "low"],
    ],
  );
});

test("a grid past eight goes to who talked lately, and someone new takes the card of who made way", () => {
  const peers = people(12, 2);
  const now = 200_000;
  const first = choose(peers, { now });
  assert.deepEqual(first.grid, ["p0", "p1", "p2", "p3", "p4", "p5", "p6"]);
  // p10 starts talking: they take the last card that wasn't a camera or a talker, in its place.
  const talking = choose(peers, { speaking: new Set(["p10"]), spokeAt: new Map([["p10", now]]), now, previous: first });
  assert.deepEqual(talking.grid, ["p0", "p1", "p2", "p3", "p4", "p5", "p10"]);
  assert.equal(talking.more, 5);
});

test("a grid made smaller for chat shows fewer, no sharper", () => {
  const peers = people(6, 6);
  const room = choose(peers, { gridMost: 4 });
  assert.equal(room.grid?.length, 3);
  assert.equal(room.more, 3);
  assert.ok(room.videos.every((video) => video.quality === "low"));
  const two = choose(people(2), { gridMost: 4 });
  assert.equal(two.grid?.length, 2);
  assert.ok(two.videos.every((video) => video.quality === "medium"));
});

test("a shared screen takes the stage the moment it starts; nobody else ever does", () => {
  const sharing = choose([...people(2), screen("s")]);
  assert.equal(sharing.grid, null);
  assert.deepEqual(sharing.focus, { kind: "screen", id: "s" });
  assert.deepEqual(sharing.videos[0], { userId: "s", kind: "screen", quality: "high" });
  // Someone talking a lot is still in the grid with everyone else.
  const talking = choose(people(3), { speaking: new Set(["p1"]), spokeAt: new Map([["p1", 9000]]) });
  assert.deepEqual(talking.grid, ["p0", "p1", "p2"]);
});

test("several screens: the newest is big, the others small at the top of the column, and a pick holds", () => {
  const one = choose([...people(3), screen("a")]);
  const two = choose([...people(3), screen("a"), screen("b")], { previous: one });
  assert.deepEqual(two.focus, { kind: "screen", id: "b" });
  assert.deepEqual(two.screens, ["a"]);
  assert.deepEqual(
    two.videos.map((video) => [video.userId, video.kind, video.quality]),
    [
      ["b", "screen", "high"],
      ["a", "screen", "low"],
      ["p0", "camera", "low"],
    ],
  );
  // Two screens leave the column room for one person and "+n more".
  assert.deepEqual(two.side, ["p0"]);
  assert.equal(two.more, 4);
  // Picked, the first stays big through a recompute; a share starting after that doesn't take it.
  const picked = choose([...people(3), screen("a"), screen("b")], { previous: two, screenPick: "a" });
  assert.deepEqual(picked.focus, { kind: "screen", id: "a" });
  assert.deepEqual(picked.screens, ["b"]);
  const third = choose([...people(3), screen("a"), screen("b"), screen("c")], { previous: picked, screenPick: "a" });
  assert.deepEqual(third.focus, { kind: "screen", id: "a" });
  assert.deepEqual(third.screens, ["b", "c"]);
  // Unpicked, the one big stays big while nothing new starts; when it ends, the last left takes over.
  const kept = choose([...people(3), screen("a"), screen("b")], { previous: { ...two, focus: { kind: "screen", id: "a" }, screens: ["b"] } });
  assert.deepEqual(kept.focus, { kind: "screen", id: "a" });
  const ended = choose([...people(3), screen("b")], { previous: kept });
  assert.deepEqual(ended.focus, { kind: "screen", id: "b" });
  assert.deepEqual(ended.screens, []);
  // The last share ending: back to the grid.
  assert.equal(choose(people(4), { previous: ended }).grid?.length, 4);
});

test("a share past what the column shows doesn't keep counting as just started", () => {
  const four = [...people(2), screen("a"), screen("b"), screen("c"), screen("d")];
  const first = choose(four);
  assert.deepEqual(first.focus, { kind: "screen", id: "d" });
  const picked = choose(four, { previous: first, screenPick: "a" });
  assert.deepEqual(picked.focus, { kind: "screen", id: "a" });
  // The pick let go (say its share ended and came back): the one big now stays, not whichever is hidden.
  assert.deepEqual(choose(four, { previous: picked }).focus, { kind: "screen", id: "a" });
});

test("a phone's grid is four at most, and the floor's card never a grid", () => {
  assert.deepEqual(choose(people(3), { mode: "phone" }).grid, ["p0", "p1", "p2"]);
  const four = choose(people(4), { mode: "phone" });
  assert.equal(four.grid?.length, 2);
  assert.equal(four.more, 2);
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

test("beside a board with the chat open: only the person talking, small", () => {
  const stage = choose([...people(5), { id: "s", cameraOn: false, screen: true }], { mode: "boardChat" });
  assert.equal(stage.focus?.kind, "camera");
  assert.deepEqual(stage.side, []);
  assert.equal(stage.grid, null);
  assert.deepEqual(
    stage.videos.map((video) => `${video.kind}:${video.quality}`),
    ["camera:medium"],
  );
});

test("the column: whoever talked lately, camera or not, then cameras before people who spoke long ago", () => {
  // Ten others: p0–p3 on camera, p4–p9 not. p5 talked 10 s ago; p6 and p7 a minute or more ago.
  const now = 200_000;
  const spokeAt = new Map([["p5", now - 10_000], ["p6", now - 60_000], ["p7", now - 90_000]]);
  const stage = choose(shared(4), { spokeAt, now });
  assert.deepEqual(stage.focus, { kind: "screen", id: "s" });
  // Room for two (the third place is "+n more"): p5, then the first camera, not p6.
  assert.deepEqual(stage.side, ["p5", "p0"]);
  assert.deepEqual(
    stage.videos.map((video) => [video.userId, video.quality]),
    [
      ["s", "high"],
      ["p0", "low"],
    ],
  );
});

test("someone in the column who spoke long ago with their camera off makes way for a camera", () => {
  const now = 200_000;
  const spokeAt = new Map([["p6", now - 60_000]]);
  const previous = { ...showingS, side: ["p6", "p0"] };
  const stage = choose(shared(4), { spokeAt, now, previous });
  assert.deepEqual(stage.side, ["p0", "p1"]);
});

test("the column holds its place against a newcomer who spoke at about the same time, and only a newcomer makes way", () => {
  const peers = shared(10);
  const now = 200_000;
  // p3 and p5 were in the column; p4 spoke 1 s after p5, p3 more recently than both.
  const spokeAt = new Map([["p3", now - 18_000], ["p4", now - 20_000], ["p5", now - 21_000]]);
  const previous = { ...showingS, side: ["p3", "p5"] };
  const stage = choose(peers, { spokeAt, now, previous });
  assert.deepEqual(stage.side, ["p3", "p5"]);
  // Clearly more recent, p4 takes p5's place; p3 stays where it was.
  const later = choose(peers, { spokeAt: new Map([...spokeAt, ["p4", now - 10_000]]), now, previous });
  assert.deepEqual(later.side, ["p3", "p4"]);
});

test("the stage looks again when someone in the column stops counting as having talked lately", () => {
  const peers = shared(4);
  const now = 200_000;
  const spokeAt = new Map([["p5", now - 10_000]]);
  const stage = choose(peers, { spokeAt, now });
  assert.deepEqual(stage.side, ["p5", "p0"]);
  assert.equal(stage.recheckIn, 20_000);
  // Then, with nothing else changed, p5 gives way to a camera.
  const later = choose(peers, { spokeAt, now: now + 20_000, previous: stage });
  assert.deepEqual(later.side, ["p0", "p1"]);
});

test("a grid made smaller and back keeps people in the order they came, and comes back as it was", () => {
  const peers = people(10, 5);
  const full = choose(peers);
  assert.deepEqual(full.grid, ["p0", "p1", "p2", "p3", "p4", "p5", "p6"]);
  const beside = choose(peers, { previous: full, gridMost: 5 });
  // Four places: the cameras, in the order they came, not slotted into whoever's card was free.
  assert.deepEqual(beside.grid, ["p0", "p1", "p2", "p3"]);
  assert.deepEqual(choose(peers, { previous: beside }).grid, full.grid);
});
