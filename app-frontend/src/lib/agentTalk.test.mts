import { test } from "node:test";
import assert from "node:assert/strict";
import { TALK_QUIET_MS, TALK_WORKING_MS, reaches, talkIn, talkUntil, type Said } from "./agentTalk.ts";

const isAgent = (id: string) => id.startsWith("bot");
let seq = 0;
const say = (author: string, at: number, more: Partial<Said> = {}): Said => ({ author, at, seq: ++seq, ...more });
const talk = (said: Said[], ended = 0) => talkIn(said, "me", isAgent, ended);

test("naming an agent starts it, and what you say next reaches it", () => {
  const now = talk([say("me", 0, { mentions: ["bot"] })]);
  assert.deepEqual(now, { agents: ["bot"], at: 0, owed: true });
  assert.deepEqual(reaches(now, [], undefined, "me"), ["bot"]);
});

test("nobody named, nobody reached; someone else naming it isn't you", () => {
  assert.equal(talk([say("me", 0)]), null);
  assert.equal(talk([say("maya", 0, { mentions: ["bot"] }), say("bot", 1)]), null);
});

test("its answer keeps it going, a carried-on message too", () => {
  const now = talk([say("me", 0, { mentions: ["bot"] }), say("bot", 5), say("maya", 6), say("me", 9, { mentions: ["bot"] })]);
  assert.deepEqual(now, { agents: ["bot"], at: 9, owed: true });
});

test("naming or answering someone else ends it", () => {
  const start = say("me", 0, { mentions: ["bot"] });
  assert.equal(talk([start, say("me", 1, { mentions: ["maya"] })]), null);
  assert.equal(talk([start, say("me", 1, { reply: { author: "maya" } })]), null);
  const now = talk([start]);
  assert.deepEqual(reaches(now, ["maya"], undefined, "me"), []);
  assert.deepEqual(reaches(now, [], "maya", "me"), []);
  assert.deepEqual(reaches(now, [], "bot", "me"), ["bot"]);
});

test("ending it holds until you name it again", () => {
  const said = [say("me", 0, { mentions: ["bot"] }), say("bot", 1)];
  const ended = said[1].seq!;
  assert.equal(talk(said, ended), null);
  assert.equal(talk([...said, say("bot", 2)], ended), null);
  assert.deepEqual(talk([...said, say("me", 3, { mentions: ["bot"] })], ended)?.agents, ["bot"]);
});

test("an agent naming or answering you starts it; its other messages don't", () => {
  assert.equal(talk([say("bot", 0)]), null);
  assert.deepEqual(talk([say("bot", 0, { mentions: ["me"] })])?.agents, ["bot"]);
  assert.deepEqual(talk([say("bot", 0, { reply: { author: "me" } })])?.agents, ["bot"]);
});

test("several named at once are all reached", () => {
  assert.deepEqual(talk([say("me", 0, { mentions: ["bot", "bot2", "maya"] })])?.agents, ["bot", "bot2"]);
});

test("ten quiet minutes, longer while it works on what you asked", () => {
  const asked = talk([say("me", 100, { mentions: ["bot"] })])!;
  assert.equal(talkUntil(asked, false), 100 + TALK_QUIET_MS);
  assert.equal(talkUntil(asked, true), 100 + TALK_WORKING_MS);
  assert.equal(talkUntil({ ...asked, owed: false }, true), 100 + TALK_QUIET_MS);
});

test("an old answer doesn't bring back a talk from long before", () => {
  assert.deepEqual(talk([say("me", 0, { mentions: ["bot"] }), say("bot", TALK_WORKING_MS + 1)])?.at, 0);
});
