import assert from "node:assert/strict";
import { test } from "node:test";
import { splitQuestion } from "./agentAsk.ts";

test("what it said stays, the question is lifted out", () => {
  assert.deepEqual(splitQuestion("I have both versions ready. They only differ in what people see first. Which plan should the page show first?"), {
    said: "I have both versions ready. They only differ in what people see first.",
    question: "Which plan should the page show first?",
  });
  assert.deepEqual(splitQuestion("Two ways to go:\n- keep it\n- drop it\n\nWhich one?"), { said: "Two ways to go:\n- keep it\n- drop it", question: "Which one?" });
});

test("a question on its own is all of it, marked as one or not", () => {
  assert.deepEqual(splitQuestion("Merge it?"), { said: "", question: "Merge it?" });
  assert.deepEqual(splitQuestion("Pick a name for the release"), { said: "", question: "Pick a name for the release" });
});

test("other languages' marks count, with no space between sentences", () => {
  assert.deepEqual(splitQuestion("両方できました。どちらを先に見せますか？"), { said: "両方できました。", question: "どちらを先に見せますか？" });
  assert.deepEqual(splitQuestion("النسختان جاهزتان. أيهما أولاً؟"), { said: "النسختان جاهزتان.", question: "أيهما أولاً؟" });
});

test("versions and addresses don't cut a sentence", () => {
  assert.equal(splitQuestion("Ship v2.1.0 from tinyfloor.com now?").question, "Ship v2.1.0 from tinyfloor.com now?");
});

test("long, or asking nothing at its end: left as it was written", () => {
  const long = `${"word ".repeat(60)}?`;
  assert.deepEqual(splitQuestion(long), { said: long.trim(), question: null });
  const note = "Which one is better?\nI think the first, because it loads faster on phones and it needs no change to the footer at all.";
  assert.deepEqual(splitQuestion(note), { said: note, question: null });
});
