import { createContext, useContext, type ReactNode } from "react";
import { readMessage, type Block, type Inline } from "shared-protocol/chatFormat";
import { cn } from "web-shared/lib/utils";
import { mentionSpans } from "@/lib/mentions";

type Mentioned = Array<{ id: string; displayName: string }>;

/** On a dark bubble (the team's words, as the team sees them), everything takes the bubble's own colour. */
const Inverted = createContext(false);
const LOOK = {
  plain: {
    link: "text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand",
    strong: "font-semibold text-foreground",
    code: "rounded-[5px] bg-foreground/[0.07] px-[5px] py-px font-mono text-[0.88em] text-foreground",
    pre: "squircle overflow-x-auto rounded-[10px] border border-border bg-foreground/[0.04] px-3 py-2 font-mono text-[12.5px] leading-[1.55] text-foreground",
    quote: "whitespace-pre-wrap border-s-[3px] border-foreground/15 ps-2.5 text-foreground/75",
  },
  inverted: {
    link: "underline decoration-current/50 underline-offset-2 hover:decoration-current",
    strong: "font-semibold",
    code: "rounded-[5px] bg-background/15 px-[5px] py-px font-mono text-[0.88em]",
    pre: "squircle overflow-x-auto rounded-[10px] bg-background/10 px-3 py-2 font-mono text-[12.5px] leading-[1.55]",
    quote: "whitespace-pre-wrap border-s-[3px] border-current/30 ps-2.5 opacity-80",
  },
};
const useLook = () => LOOK[useContext(Inverted) ? "inverted" : "plain"];

/**
 * A message as it was meant to look (shared-protocol chatFormat): its words
 * bold, slanted or struck, its code in type, its quotes and lists set apart,
 * its links opening and its mentions marked. `after` goes on the end of the
 * last line (that it was edited, say).
 */
export function Formatted({
  text,
  mentioned = [],
  me,
  after,
  inverted = false,
}: {
  text: string;
  mentioned?: Mentioned;
  me?: string;
  after?: ReactNode;
  inverted?: boolean;
}) {
  const blocks = readMessage(text);
  const last = blocks[blocks.length - 1];
  const inLast = last && (last.kind === "lines" || last.kind === "quote");
  return (
    <Inverted.Provider value={inverted}>
      {blocks.map((block, n) => (
        <BlockOf key={n} block={block} mentioned={mentioned} me={me} after={inLast && n === blocks.length - 1 ? after : null} />
      ))}
      {!inLast && after && <p>{after}</p>}
    </Inverted.Provider>
  );
}

function BlockOf({ block, mentioned, me, after }: { block: Block; mentioned: Mentioned; me?: string; after: ReactNode }) {
  const look = useLook();
  switch (block.kind) {
    case "lines":
      return (
        <p className="whitespace-pre-wrap">
          <Pieces pieces={block.children} mentioned={mentioned} me={me} />
          {after}
        </p>
      );
    case "quote":
      return (
        <blockquote className={look.quote}>
          <Pieces pieces={block.children} mentioned={mentioned} me={me} />
          {after}
        </blockquote>
      );
    case "code":
      return (
        <pre dir="ltr" className={look.pre}>
          {block.text}
        </pre>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List start={block.ordered && block.start !== 1 ? block.start : undefined} className={cn("ps-5", block.ordered ? "list-decimal" : "list-disc")}>
          {block.items.map((item, n) => (
            <li key={n} className="ps-0.5 marker:text-muted-foreground">
              <Pieces pieces={item} mentioned={mentioned} me={me} />
            </li>
          ))}
        </List>
      );
    }
  }
}

function Pieces({ pieces, mentioned, me }: { pieces: Inline[]; mentioned: Mentioned; me?: string }) {
  const look = useLook();
  return pieces.map((piece, n) => {
    switch (piece.kind) {
      case "text":
        return <Mentions key={n} text={piece.text} mentioned={mentioned} me={me} />;
      case "code":
        return (
          <code key={n} className={look.code}>
            {piece.text}
          </code>
        );
      case "link":
        return (
          <a key={n} href={piece.href} target="_blank" rel="noopener noreferrer nofollow ugc" className={look.link}>
            <Pieces pieces={piece.children} mentioned={mentioned} me={me} />
          </a>
        );
      case "bold":
        return (
          <strong key={n} className={look.strong}>
            <Pieces pieces={piece.children} mentioned={mentioned} me={me} />
          </strong>
        );
      case "italic":
        return (
          <em key={n}>
            <Pieces pieces={piece.children} mentioned={mentioned} me={me} />
          </em>
        );
      case "strike":
        return (
          <s key={n} className="decoration-foreground/50">
            <Pieces pieces={piece.children} mentioned={mentioned} me={me} />
          </s>
        );
    }
  });
}

/** Words, with whoever they mention marked: you more strongly. */
function Mentions({ text, mentioned, me }: { text: string; mentioned: Mentioned; me?: string }) {
  const spans = mentionSpans(text, mentioned);
  if (!spans.length) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const span of spans) {
    if (span.start > at) parts.push(text.slice(at, span.start));
    parts.push(
      <span
        key={span.start}
        className={cn("rounded-[5px] px-[3px] py-px font-medium", span.person.id === me ? "bg-brand/20 text-foreground" : "bg-brand/10 text-brand")}
      >
        {text.slice(span.start, span.end)}
      </span>,
    );
    at = span.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}
