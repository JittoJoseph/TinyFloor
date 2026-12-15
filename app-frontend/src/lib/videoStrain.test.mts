import { test } from "node:test";
import assert from "node:assert/strict";
import { VideoStrain, strained, type StrainSample } from "./videoStrain.ts";

const fine: StrainSample = { frozenS: 0, lost: 0, received: 100, decoded: true };
const frozen: StrainSample = { frozenS: 0.5, lost: 0, received: 100, decoded: true };
const lossy: StrainSample = { frozenS: 0, lost: 10, received: 90, decoded: true };
const stuck: StrainSample = { frozenS: 0, lost: 0, received: 100, decoded: false };
const paused: StrainSample = { frozenS: 0, lost: 0, received: 0, decoded: false };

/** A strain watch already past its first settling seconds, and a clock. */
function setup() {
  const strain = new VideoStrain();
  const clock = { now: 10_000 };
  for (const mid of ["1", "2"]) strain.sample(mid, "high", fine, clock.now);
  clock.now += 5000;
  const step = (mid: string, quality: "high" | "medium" | "low", sample: StrainSample) => strain.sample(mid, quality, sample, (clock.now += 1000));
  const untilDown = (mid: string, quality: "high" | "medium", sample: StrainSample) => {
    for (let i = 0; i < 20; i++) if (step(mid, quality, sample)) return clock.now;
    throw new Error("never stepped down");
  };
  return { strain, clock, step, untilDown };
}

test("a second counts as strained when packets were lost, the picture froze, or nothing new showed", () => {
  assert.equal(strained(fine), null);
  assert.equal(strained(lossy), "lost");
  assert.equal(strained(frozen), "stuck");
  assert.equal(strained(stuck), "stuck");
  // Nothing arriving is a paused camera, not a struggling one.
  assert.equal(strained(paused), null);
  // A handful of packets says little: one lost of five isn't judged.
  assert.equal(strained({ frozenS: 0, lost: 1, received: 4, decoded: true }), null);
});

test("three strained seconds within five step a camera down one layer", () => {
  const { step } = setup();
  assert.equal(step("1", "high", lossy), null);
  assert.equal(step("1", "high", fine), null);
  assert.equal(step("1", "high", lossy), null);
  assert.equal(step("1", "high", fine), null);
  assert.equal(step("1", "high", lossy), "medium");
});

test("strained seconds far apart don't add up", () => {
  const { step, clock } = setup();
  step("1", "high", lossy);
  step("1", "high", lossy);
  clock.now += 60_000;
  assert.equal(step("1", "high", lossy), null);
});

test("a camera that stops showing anything while packets arrive is stepped down", () => {
  const { untilDown, strain, clock } = setup();
  untilDown("1", "high", stuck);
  assert.equal(strain.allowed("1", "high", clock.now), "medium");
});

test("packets lost hold every camera down, then they may go back up", () => {
  const { untilDown, strain } = setup();
  const at = untilDown("1", "high", lossy);
  assert.equal(strain.allowed("1", "high", at), "medium");
  assert.equal(strain.allowed("2", "high", at), "medium");
  assert.equal(strain.allowed("2", "low", at), "low");
  assert.equal(strain.allowed("2", "high", at + 19_000), "medium");
  assert.equal(strain.allowed("2", "high", at + 20_000), "high");
});

test("a picture that only froze holds that camera down, not the others", () => {
  const { untilDown, strain } = setup();
  const at = untilDown("1", "high", frozen);
  assert.equal(strain.allowed("1", "high", at), "medium");
  assert.equal(strain.allowed("2", "high", at), "high");
});

test("the seconds after a change of layer, or a new camera, aren't judged", () => {
  const strain = new VideoStrain();
  const now = 10_000;
  for (let i = 0; i < 4; i++) assert.equal(strain.sample("new", "high", lossy, now + i * 1000), null);
  const { step, strain: other, clock } = setup();
  other.changed("1", clock.now);
  for (let i = 0; i < 3; i++) assert.equal(step("1", "high", lossy), null);
});

test("straining again soon after holds it down twice as long, and the lowest hold wins", () => {
  const { untilDown, strain, clock } = setup();
  untilDown("1", "high", lossy);
  clock.now += 25_000;
  assert.equal(strain.allowed("1", "high", clock.now), "high");
  const second = untilDown("2", "high", lossy);
  assert.equal(strain.allowed("1", "high", second + 39_000), "medium");
  assert.equal(strain.allowed("1", "high", second + 40_000), "high");
  // Strained at 360p while held at 360p: held at 180p.
  const third = untilDown("2", "medium", lossy);
  assert.equal(strain.allowed("1", "high", third), "low");
  assert.equal(strain.allowed("1", "medium", third), "low");
});

test("the smallest layer has nowhere to go", () => {
  const { step, strain, clock } = setup();
  for (let i = 0; i < 5; i++) assert.equal(step("1", "low", lossy), null);
  assert.equal(strain.allowed("1", "high", clock.now), "high");
});
