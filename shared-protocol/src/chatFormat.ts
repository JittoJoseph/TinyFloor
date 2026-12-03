/**
 * How a chat message is written, the way chat apps write it: **bold**,
 * *italic* (or _italic_), ~~struck~~, `code`, a ```block of code```,
 * [words](https://a.link), lines starting "> " quoted, "- " or "1. " a list.
 * A message is kept as it was typed; this reads it into pieces to show, and
 * into plain words for where it can't be shown (a notification, a preview).
 * A backslash before a mark keeps it as itself: \*not italic\*.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "bold" | "italic" | "strike"; children: Inline[] };

export type Block =
  | { kind: "lines"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "quote"; children: Inline[] }
  | { kind: "list"; ordered: boolean; start: number; items: Inline[][] };

const BULLET = /^\s*[-*•]\s+/;
const NUMBERED = /^\s*(\d{1,6})[.)]\s+/;
const QUOTE = /^>\s?/;
const FENCE = "```";

/** A message's blocks: runs of plain lines, code, quotes and lists, in order. */
export function readMessage(body: string): Block[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let plain: string[] = [];
  const flush = () => {
    if (!plain.length) return;
    blocks.push({ kind: "lines", children: readInline(plain.join("\n")) });
    plain = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trimStart().startsWith(FENCE)) {
      const opened = line.trimStart().slice(FENCE.length);
      // All on one line: ```like this```.
      const shut = opened.indexOf(FENCE);
      if (shut >= 0) {
        flush();
        blocks.push({ kind: "code", text: opened.slice(0, shut) });
        const rest = opened.slice(shut + FENCE.length);
        if (rest.trim()) plain.push(rest.trimStart());
        continue;
      }
      // Over lines, to the line that ends it; with none, it's not code after all.
      const end = lines.findIndex((one, n) => n > i && one.trimEnd().endsWith(FENCE));
      if (end > 0) {
        flush();
        // What follows the opening marks is a language's name (```js), when it's one word.
        const first = /^[\w+#.-]*$/.test(opened.trim()) ? [] : [opened];
        const last = lines[end].trimEnd().slice(0, -FENCE.length);
        blocks.push({ kind: "code", text: [...first, ...lines.slice(i + 1, end), ...(last.trim() ? [last] : [])].join("\n") });
        i = end;
        continue;
      }
    }
    if (QUOTE.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) quoted.push(lines[i].replace(QUOTE, ""));
      i--;
      blocks.push({ kind: "quote", children: readInline(quoted.join("\n")) });
      continue;
    }
    const numbered = NUMBERED.exec(line);
    if (numbered || BULLET.test(line)) {
      flush();
      const ordered = !!numbered;
      const marker = ordered ? NUMBERED : BULLET;
      const items: Inline[][] = [];
      for (; i < lines.length && marker.test(lines[i]); i++) items.push(readInline(lines[i].replace(marker, "")));
      i--;
      blocks.push({ kind: "list", ordered, start: numbered ? Number(numbered[1]) : 1, items });
      continue;
    }
    plain.push(line);
  }
  flush();
  return blocks;
}

/**
 * What a mark wraps: from a character that isn't a space up to one that isn't,
 * a backslash keeping whatever follows it as itself (so \* never closes).
 */
const inside = (closing = "") => String.raw`((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s\\${closing}]))`;

/**
 * The marks, each a pattern for what it wraps. Opening marks sit against what
 * they wrap and closing ones too ("2 * 3 * 4" stays sums); a single star or an
 * underscore only counts between words' edges ("2*3*4" and snake_case_names
 * stay as they are).
 */
type Mark = "escape" | "code" | "link" | "url" | "bold" | "strike" | "italic";
const MARKS: Array<{ kind: Mark; pattern: RegExp }> = [
  { kind: "escape", pattern: /\\([\\*_~`[\]>#-])/g },
  { kind: "code", pattern: /`([^`\n]+)`/g },
  // An address may hold brackets of its own, a pair deep: …/wiki/Thing_(film).
  { kind: "link", pattern: /\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g },
  { kind: "url", pattern: /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]}*_~]/gi },
  { kind: "bold", pattern: new RegExp(String.raw`\*\*(?=\S)${inside()}\*\*(?!\*)`, "g") },
  { kind: "strike", pattern: new RegExp(String.raw`~~(?=\S)${inside()}~~`, "g") },
  { kind: "italic", pattern: new RegExp(String.raw`(?<![\p{L}\p{N}*])\*(?=[^\s*])${inside("*")}\*(?![\p{L}\p{N}*])`, "gu") },
  { kind: "italic", pattern: new RegExp(String.raw`(?<![\p{L}\p{N}_])_(?=[^\s_])${inside("_")}_(?![\p{L}\p{N}_])`, "gu") },
];
/** Inside a link's words: no other link (one link can't hold another). */
const UNLINKED = MARKS.filter(({ kind }) => kind !== "link" && kind !== "url");

const count = (text: string, char: string) => text.split(char).length - 1;

/** A run of words, with whatever marks are in it. */
export function readInline(text: string, marks = MARKS): Inline[] {
  const out: Inline[] = [];
  const say = (words: string) => {
    if (!words) return;
    const last = out[out.length - 1];
    if (last?.kind === "text") last.text += words;
    else out.push({ kind: "text", text: words });
  };
  let at = 0;
  while (at < text.length) {
    // The mark that comes first; on a tie, the one listed first.
    let found: { kind: Mark; match: RegExpExecArray } | null = null;
    for (const { kind, pattern } of marks) {
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (match && (!found || match.index < found.match.index)) found = { kind, match };
    }
    if (!found) break;
    const { kind, match } = found;
    let end = match.index + match[0].length;
    say(text.slice(at, match.index));
    if (kind === "escape") say(match[1]);
    else if (kind === "code") out.push({ kind: "code", text: match[1] });
    else if (kind === "link") out.push({ kind: "link", href: match[2], children: readInline(match[1], UNLINKED) });
    else if (kind === "url") {
      // A closing bracket ends an address only when it closes one the address opened.
      let href = match[0];
      while (text[end] === ")" && count(href, "(") > count(href, ")")) href += text[end++];
      out.push({ kind: "link", href, children: [{ kind: "text", text: href }] });
    } else out.push({ kind, children: readInline(match[1], marks) });
    at = end;
  }
  say(text.slice(at));
  return out;
}

const plainInline = (pieces: Inline[]): string => pieces.map((one) => ("children" in one ? plainInline(one.children) : one.text)).join("");

/** A message as plain words, its marks taken out: for notifications, previews and searches. */
export function plainMessage(body: string): string {
  return readMessage(body)
    .map((block) =>
      block.kind === "code"
        ? block.text
        : block.kind === "list"
          ? block.items.map((item, n) => `${block.ordered ? `${block.start + n}.` : "•"} ${plainInline(item)}`).join("\n")
          : plainInline(block.children),
    )
    .join("\n");
}
