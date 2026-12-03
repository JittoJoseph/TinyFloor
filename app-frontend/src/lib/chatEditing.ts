import type { KeyboardEvent } from "react";

/**
 * Formatting what you're writing in a chat box, as its marks (the way
 * shared-protocol chatFormat reads them): around the selection, or at the
 * start of its lines. Each change goes in as typing would (execCommand), so
 * undo takes it back like anything else typed.
 */

export interface Edit {
  value: string;
  start: number;
  end: number;
}
type Change = (value: string, start: number, end: number) => Edit;

export type Format = "bold" | "italic" | "strike" | "link" | "ordered" | "bullet" | "quote" | "code" | "codeBlock";

const splice = (value: string, from: number, to: number, text: string) => value.slice(0, from) + text + value.slice(to);

/** Marks either side of the selection, or taken off again when they're there; with nothing selected, a pair to type between. */
const wrap =
  (mark: string): Change =>
  (value, start, end) => {
    const size = mark.length;
    if (value.slice(start - size, start) === mark && value.slice(end, end + size) === mark)
      return { value: splice(value, start - size, end + size, value.slice(start, end)), start: start - size, end: end - size };
    const picked = value.slice(start, end);
    if (picked.length >= size * 2 && picked.startsWith(mark) && picked.endsWith(mark)) {
      const bare = picked.slice(size, -size);
      return { value: splice(value, start, end, bare), start, end: start + bare.length };
    }
    // A word picked with the space after it (a double click, on some systems): the marks go round the word.
    let from = start;
    let to = end;
    while (from < to && /\s/.test(value[from])) from++;
    while (to > from && /\s/.test(value[to - 1])) to--;
    return { value: splice(value, from, to, mark + value.slice(from, to) + mark), start: from + size, end: to + size };
  };

const PREFIX = { bullet: /^- /, ordered: /^\d+\. /, quote: /^> ?/ } as const;
const ANY_PREFIX = /^(- |\d+\. |> ?)/;

/** Each line the selection touches made a list item or a quote, or back to plain when they all are already. */
const lines =
  (kind: keyof typeof PREFIX): Change =>
  (value, start, end) => {
    const from = value.lastIndexOf("\n", start - 1) + 1;
    const stop = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
    const to = stop < 0 ? value.length : stop;
    const was = value.slice(from, to).split("\n");
    const all = was.every((line) => PREFIX[kind].test(line));
    const now = all
      ? was.map((line) => line.replace(PREFIX[kind], ""))
      : was.map((line, n) => (kind === "bullet" ? "- " : kind === "ordered" ? `${n + 1}. ` : "> ") + line.replace(ANY_PREFIX, ""));
    const text = now.join("\n");
    if (start === end) {
      const caret = Math.max(from, start + text.length - (to - from));
      return { value: splice(value, from, to, text), start: caret, end: caret };
    }
    return { value: splice(value, from, to, text), start: from, end: from + text.length };
  };

/** A link: the selected words with an address to fill in (picked, to paste over), or a selected address with words to write. */
const link: Change = (value, start, end) => {
  const picked = value.slice(start, end).trim();
  if (/^https?:\/\/\S+$/.test(picked)) return { value: splice(value, start, end, `[](${picked})`), start: start + 1, end: start + 1 };
  if (!picked) return { value: splice(value, start, end, "[](https://)"), start: start + 1, end: start + 1 };
  const address = start + picked.length + 3;
  return { value: splice(value, start, end, `[${picked}](https://)`), start: address, end: address + "https://".length };
};

/** A block of code round the selection, on lines of its own. */
const codeBlock: Change = (value, start, end) => {
  const picked = value.slice(start, end);
  const before = start > 0 && value[start - 1] !== "\n" ? "\n" : "";
  const after = end < value.length && value[end] !== "\n" ? "\n" : "";
  const inside = start + before.length + 4;
  return { value: splice(value, start, end, `${before}\`\`\`\n${picked}\n\`\`\`${after}`), start: inside, end: inside + picked.length };
};

export const FORMATS: Record<Format, Change> = {
  bold: wrap("**"),
  italic: wrap("_"),
  strike: wrap("~~"),
  code: wrap("`"),
  link,
  ordered: lines("ordered"),
  bullet: lines("bullet"),
  quote: lines("quote"),
  codeBlock,
};

/**
 * A new line in a list carries the list on (the next number); a new line from
 * an empty item ends it. Null when the line isn't one.
 */
export function continueList(value: string, start: number, end: number): Edit | null {
  if (start !== end) return null;
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const line = value.slice(from, start);
  const marker = /^(- |(\d+)\. |> )/.exec(line);
  if (!marker) return null;
  if (line.length === marker[0].length && (value[start] ?? "\n") === "\n") return { value: splice(value, from, start, ""), start: from, end: from };
  const next = marker[2] ? `${Number(marker[2]) + 1}. ` : marker[0];
  const text = `\n${next}`;
  return { value: splice(value, start, end, text), start: start + text.length, end: start + text.length };
}

/** Puts an edit into the box as typed, so it can be undone; only the part that changed. */
export function applyEdit(box: HTMLTextAreaElement, next: Edit) {
  const value = box.value;
  let same = 0;
  while (same < value.length && same < next.value.length && value[same] === next.value[same]) same++;
  let tail = 0;
  while (tail < value.length - same && tail < next.value.length - same && value[value.length - 1 - tail] === next.value[next.value.length - 1 - tail]) tail++;
  const inserted = next.value.slice(same, next.value.length - tail);
  box.focus();
  box.setSelectionRange(same, value.length - tail);
  const doc = box.ownerDocument;
  if (same !== value.length - tail || inserted) {
    const done = inserted ? doc.execCommand("insertText", false, inserted) : doc.execCommand("delete");
    // Where typing can't be stood in for: the value set, and the box told.
    if (!done || box.value !== next.value) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, next.value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  box.setSelectionRange(next.start, next.end);
}

/** Formats what's selected in a box. */
export function format(box: HTMLTextAreaElement, kind: Format) {
  applyEdit(box, FORMATS[kind](box.value, box.selectionStart, box.selectionEnd));
}

/** The keys for each, as chat apps have them: Ctrl (⌘) with B, I, and with Shift, X, U, C, 7, 8, 9; Ctrl Alt Shift C for a block of code. */
export const KEYS: Record<Format, string[]> = {
  bold: ["B"],
  italic: ["I"],
  strike: ["Shift", "X"],
  link: ["Shift", "U"],
  ordered: ["Shift", "7"],
  bullet: ["Shift", "8"],
  quote: ["Shift", "9"],
  code: ["Shift", "C"],
  codeBlock: ["Alt", "Shift", "C"],
};

function keyed(event: KeyboardEvent<HTMLTextAreaElement>): Format | null {
  if (!(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return null;
  const letter = event.code.startsWith("Key") ? event.code.slice(3) : event.code.startsWith("Digit") ? event.code.slice(5) : null;
  if (!letter) return null;
  const pressed = [...(event.altKey ? ["Alt"] : []), ...(event.shiftKey ? ["Shift"] : []), letter].join("+");
  return (Object.keys(KEYS) as Format[]).find((kind) => KEYS[kind].join("+") === pressed) ?? null;
}

/** A formatting key pressed in a box: formats, and says it did. */
export function formatKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  const kind = keyed(event);
  if (!kind) return false;
  event.preventDefault();
  format(event.currentTarget, kind);
  return true;
}
