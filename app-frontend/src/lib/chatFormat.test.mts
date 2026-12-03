import { test } from "node:test";
import assert from "node:assert/strict";
import { plainMessage, readInline } from "../../../shared-protocol/src/chatFormat.ts";

const B = "\\";

test("ordinary words stay as they were typed", () => {
  for (const text of ["2*3*4", "2 * 3 * 4", "snake_case_name", "file_name_v2.txt", "*hello*world", `C:${B}Users${B}me`]) {
    assert.equal(plainMessage(text), text);
  }
});

test("marks format what they wrap", () => {
  assert.deepEqual(readInline("a **b** c"), [
    { kind: "text", text: "a " },
    { kind: "bold", children: [{ kind: "text", text: "b" }] },
    { kind: "text", text: " c" },
  ]);
  assert.equal(plainMessage("_one_ *two* ~~three~~ `four`"), "one two three four");
});

test("an escaped mark is itself, and never closes one", () => {
  assert.equal(plainMessage(`${B}*not${B}*`), "*not*");
  assert.deepEqual(readInline(`*one${B}*two*`), [{ kind: "italic", children: [{ kind: "text", text: "one*two" }] }]);
  assert.deepEqual(readInline(`~~x${B}~~y~~`), [{ kind: "strike", children: [{ kind: "text", text: "x~~y" }] }]);
});

test("addresses keep their own brackets", () => {
  assert.deepEqual(readInline("[docs](https://example.com/a_(b))"), [
    { kind: "link", href: "https://example.com/a_(b)", children: [{ kind: "text", text: "docs" }] },
  ]);
  const [, link, after] = readInline("see https://en.wikipedia.org/wiki/Foo_(bar) ok");
  assert.deepEqual(link, { kind: "link", href: "https://en.wikipedia.org/wiki/Foo_(bar)", children: [{ kind: "text", text: "https://en.wikipedia.org/wiki/Foo_(bar)" }] });
  assert.deepEqual(after, { kind: "text", text: " ok" });
  assert.equal(plainMessage("(https://a.com)"), "(https://a.com)");
});

test("a link's words never hold another link", () => {
  assert.deepEqual(readInline("[https://a.com](https://b.com)"), [
    { kind: "link", href: "https://b.com", children: [{ kind: "text", text: "https://a.com" }] },
  ]);
});
