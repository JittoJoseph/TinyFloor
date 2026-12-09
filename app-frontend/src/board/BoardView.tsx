"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { react } from "@tldraw/state";
import { usePresence, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import { BOARD_COLORS, BOARD_SIZES, checkShape, type BoardColor, type BoardDoc, type BoardShape } from "shared-protocol/board";
import {
  BoardEllipse,
  BoardHand,
  BoardMarker,
  BoardNote,
  BoardPen,
  BoardRect,
  BoardSelect,
  BoardText,
  BringFront,
  ChevronDown,
  Copy,
  Eraser,
  FitScreen,
  Minus,
  Plus,
  Redo,
  SendBack,
  Trash2,
  Undo,
  X,
} from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { Avatar, FacesCount } from "@/components/character/Avatar";
import { boards } from "@/lib/boards";
import { EASE_OUT } from "@/lib/ease";
import { touchFirst } from "@/lib/touch";
import { BoardEditor, countEditorActions, type ToolId } from "./editor";
import { BoardSurface } from "./BoardSurface";
import { INK, PAPER, STROKE } from "./model";
import { useValue } from "./useValue";
import { countYourChanges } from "./sync";
import { tally } from "@/lib/usage";

// How much gets drawn and wiped, for the board's summary (lib/usage.ts): counts, never what.
countYourChanges((added, removed) => {
  if (added.length) tally("board", "shapes_drawn", added.length);
  // By kind, as drawn_pen, drawn_marker, drawn_rect, drawn_ellipse, drawn_arrow, drawn_line, drawn_text, drawn_sticky: which tools are used.
  for (const kind of added) tally("board", `drawn_${kind}`);
  if (removed) tally("board", "shapes_removed", removed);
});
countEditorActions((what) => tally("board", what));

type Icon = (props: { className?: string }) => ReactNode;
/** A straight line and a straight arrow, drawn as they'll come out (the icon set's are curved or boxed). */
const StraightLine: Icon = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className={className} aria-hidden>
    <path d="M5 19 19 5" />
  </svg>
);
const StraightArrow: Icon = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M5 19 19 5M10 5h9v9" />
  </svg>
);
const SHAPE_TOOLS: { id: ToolId; Icon: Icon }[] = [
  { id: "rect", Icon: BoardRect },
  { id: "ellipse", Icon: BoardEllipse },
  { id: "arrow", Icon: StraightArrow },
  { id: "line", Icon: StraightLine },
];
/** E is the floor's key for what's at hand, and closes the board as it opened it; the eraser is X. */
const SHORTCUTS: Record<string, ToolId> = { v: "select", h: "hand", p: "pen", m: "marker", x: "eraser", r: "rect", o: "ellipse", a: "arrow", l: "line", t: "text", n: "sticky" };
const KEY_OF = Object.fromEntries(Object.entries(SHORTCUTS).map(([key, tool]) => [tool, key.toUpperCase()])) as Record<ToolId, string>;
const CLIPBOARD = "tinyfloor/board";
let copied: BoardShape[] = [];

/** The board's own tools are light, like the board: paper with its pens beside it, whatever the app's theme. */
const panel = "squircle rounded-[22px] border border-neutral-200/90 bg-white/95 text-neutral-800 shadow-[0_6px_24px_-8px_rgb(0_0_0/0.18),0_1px_2px_rgb(0_0_0/0.06)]";
/** Opening: a fade, the board settling a few pixels into place. */
const EASE_CSS = `cubic-bezier(${EASE_OUT.join(", ")})`;
const SETTLE_FROM = "translateY(6px) scale(0.99)";
const OPEN_MS = 170;
const CLOSE_MS = 120;

/**
 * A whiteboard, open over the floor: the board, and its tools on it.
 *
 * It grows out of the board on the wall it was opened from (`from`), and
 * shrinks back into it on closing. The tools are few and say what they are:
 * a toolbar along the bottom (a tooltip names each, with its key), colours
 * and sizes just above it for the tool in hand or what's selected, a small
 * bar over a selection for what can be done to it, undo and zoom in the
 * corners. Who else is at the board is at the top right, each in their own
 * colour, as their pointers are. `aside` is what sits beside the board in a
 * call or a meeting (the people in it).
 */
export default function BoardView({ doc, aside }: { doc: BoardDoc; aside?: ReactNode }) {
  const t = useTranslations("board");
  const reduce = useReducedMotion();
  const editor = useMemo(() => new BoardEditor(() => boards.connectTo(doc), boards.cacheKey(doc)), [doc]);
  const framed = useRef(false);
  const status = useValue(editor.sync.status);
  const full = useValue(editor.sync.full);
  const close = () => boards.close();

  useEffect(() => {
    editor.start();
    // A handle for looking into it while developing.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __board?: BoardEditor }).__board = editor;
    return () => editor.stop();
  }, [editor]);

  // The floor stops listening to keys while the board is open: typing a note mustn't walk you away.
  useEffect(() => {
    window.dispatchEvent(new Event("chatFocused"));
    return () => {
      window.dispatchEvent(new Event("chatBlurred"));
    };
  }, []);

  useKeys(editor, close);

  // Opened, it shows what's on it: framed to fit (never zoomed past 100%), once it's there to frame.
  useEffect(
    () =>
      react("board framing", () => {
        if (!editor.sync.ready.get() || framed.current) return;
        framed.current = true;
        editor.fit();
      }),
    [editor],
  );
  /** The shapes' menu, open above the toolbar (where colours and sizes otherwise are). */
  const [shapesOpen, setShapesOpen] = useState(false);

  // Opening and closing: a short fade with the board settling a few pixels
  // into place, as the browser's own animation of opacity and transform (run
  // off the page's thread). Quick both ways: the board is there as soon as
  // you reach for it.
  const card = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const [present, safeToRemove] = usePresence();
  useLayoutEffect(() => {
    const options = { duration: reduce ? 100 : OPEN_MS, easing: EASE_CSS, fill: "backwards" as const };
    card.current?.animate([{ opacity: 0, transform: reduce ? "none" : SETTLE_FROM }, { opacity: 1, transform: "none" }], options);
    backdrop.current?.animate([{ opacity: 0 }, { opacity: 1 }], options);
  }, [reduce]);
  useEffect(() => {
    if (present) return;
    const options = { duration: reduce ? 80 : CLOSE_MS, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" as const };
    backdrop.current?.animate([{ opacity: 1 }, { opacity: 0 }], options);
    const out = card.current?.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: reduce ? "none" : SETTLE_FROM }], options);
    if (out) out.onfinish = () => safeToRemove?.();
    else safeToRemove?.();
  }, [present, safeToRemove, reduce]);

  return (
    <div className="fixed inset-x-0 bottom-0 top-(--titlebar) z-[70] flex flex-col gap-2 p-2 sm:flex-row md:start-[72px] md:ps-0" role="dialog" aria-label={t(`title.${kindOf(doc)}`)}>
      {/* The theme's own frame round it, solid: the board and what's beside it stand on it, not on the floor showing
          through. From a tablet up the app's rail stays beside it, as round any other page, and the board sits where
          the page does. */}
      <div ref={backdrop} aria-hidden className="absolute inset-0 bg-rail" />
      {/* Plain round corners and no blur behind: either, over two screen-sized canvases, cost a frame its whole time. */}
      <div ref={card} className="squircle relative min-w-0 flex-1 overflow-hidden rounded-[26px] bg-white shadow-[0_0_0_1px_var(--ui-border-strong)]">
        <BoardSurface editor={editor} />
        <EmptyHint editor={editor} status={status} />

        <div className="pointer-events-none absolute inset-0">
          <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-2 sm:inset-x-3 sm:top-3">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={close}
                aria-label={t("close")}
                // The one dark thing on the board, so the way out is never hunted for.
                className="pointer-events-auto flex h-10 squircle shrink-0 cursor-pointer items-center gap-1.5 rounded-[16px] bg-neutral-900 pe-1.5 ps-3.5 text-[13px] font-medium text-white shadow-[0_6px_20px_-8px_rgb(0_0_0/0.45)] outline-none transition-colors hover:bg-neutral-800 focus-visible:ring-2 focus-visible:ring-neutral-900/30 focus-visible:ring-offset-2"
              >
                <X className="size-4" />
                <span className={touchFirst() ? "pe-2" : undefined}>{t("done")}</span>
                {!touchFirst() && (
                  // The same key that opened it, closes it.
                  <kbd className="ms-1 squircle inline-flex size-7 items-center justify-center rounded-[10px] bg-white/15 font-sans text-[12px] font-semibold text-white/90">E</kbd>
                )}
              </button>
              <span className="hidden truncate text-[13px] font-medium text-neutral-500 sm:block">
                {t(`title.${kindOf(doc)}`)}
                {status === "offline" && <span className="ms-2 text-neutral-400">· {t("status.offline")}</span>}
                {full && <span className="ms-2 text-neutral-400">· {t("status.full")}</span>}
              </span>
              <div className="sm:hidden">
                <History editor={editor} />
              </div>
            </div>
            <People editor={editor} />
          </div>

          {status === "denied" ? (
            // Not yours to draw on (a meeting you've left): nothing to pick up.
            <div className="pointer-events-auto absolute inset-0 top-16 flex items-center justify-center bg-white/70">
              <p className="text-[14px] font-medium text-neutral-500">{t("status.denied")}</p>
            </div>
          ) : (
            <>
              <SelectionBar editor={editor} />
              <div className="absolute inset-x-2 bottom-2 flex flex-col items-center gap-2 sm:bottom-3">
                {!shapesOpen && <StylePanel editor={editor} />}
                <Toolbar editor={editor} shapesOpen={shapesOpen} setShapesOpen={setShapesOpen} />
              </div>
              <div className="absolute bottom-3 start-3 hidden sm:block">
                <History editor={editor} />
              </div>
              <div className="absolute bottom-3 end-3 hidden lg:block">
                <Zoom editor={editor} />
              </div>
            </>
          )}
        </div>
      </div>
      {/* The call beside it: a column on the right, or a strip under it on a phone. */}
      {aside && <div className="relative flex shrink-0">{aside}</div>}
    </div>
  );
}

const kindOf = (doc: BoardDoc) => (doc === "office" ? "office" : doc.startsWith("meeting-") ? "meeting" : "call");


/** Keys while the board is open: the tools' letters, undo, copy and paste, delete, Escape. */
function useKeys(editor: BoardEditor, close: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      editor.shiftHeld = event.shiftKey;
      if (key === " ") {
        editor.setSpace(true);
        event.preventDefault();
        return;
      }
      if (key === "escape") {
        // Escape steps back one thing at a time: a selection, then the board.
        if (editor.selection.get().size) editor.select([]);
        else close();
        return;
      }
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) editor.redo();
        else editor.undo();
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        editor.redo();
        return;
      }
      if (mod && key === "a") {
        event.preventDefault();
        editor.selectAll();
        return;
      }
      if (mod && key === "d") {
        event.preventDefault();
        editor.duplicate();
        return;
      }
      if (mod && (key === "=" || key === "+")) {
        event.preventDefault();
        editor.zoomBy(1.25);
        return;
      }
      if (mod && key === "-") {
        event.preventDefault();
        editor.zoomBy(0.8);
        return;
      }
      if (key === "delete" || key === "backspace") {
        editor.deleteSelected();
        return;
      }
      if (event.shiftKey && key === "1") {
        editor.fit();
        return;
      }
      if (mod || event.altKey) return;
      if (key === "]") return editor.restack("front");
      if (key === "[") return editor.restack("back");
      const tool = SHORTCUTS[key];
      if (tool) editor.setTool(tool);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      editor.shiftHeld = event.shiftKey;
      if (event.key === " ") editor.setSpace(false);
    };
    const onCopy = (event: ClipboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest("input, textarea")) return;
      const shapes = [...editor.selection.get()].map((id) => editor.get(id)).filter((shape): shape is NonNullable<typeof shape> => !!shape);
      if (!shapes.length) return;
      copied = shapes.map((shape) => ({ ...shape }) as BoardShape);
      event.clipboardData?.setData("text/plain", JSON.stringify({ [CLIPBOARD]: copied }));
      event.preventDefault();
    };
    const onPaste = (event: ClipboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest("input, textarea")) return;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      const center = editor.toBoard(editor.viewport.w / 2, editor.viewport.h / 2);
      try {
        const shapes = (JSON.parse(text)[CLIPBOARD] as unknown[]).map(checkShape).filter((shape): shape is BoardShape => !!shape);
        if (shapes.length) {
          event.preventDefault();
          return editor.paste(shapes, 0, center);
        }
      } catch {
        // Not shapes: text, put on the board as a text.
      }
      if (text.trim()) {
        event.preventDefault();
        editor.paste(
          [{ id: "shape:pasted", typeName: "shape", kind: "text", x: 0, y: 0, index: "a0", by: editor.me, w: text.length > 60 ? 480 : 0, text: text.slice(0, 4000), color: editor.style.get().color, size: "m" }],
          0,
          center,
        );
      } else if (copied.length) {
        editor.paste(copied, 24);
      }
    };
    // E closes the board, as it opened it. Taken first and kept from going further: the floor wakes as the
    // board closes, and the same press reaching it would do whatever is at hand there (open the board
    // again, sit you down).
    const onClose = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "e" || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea, [contenteditable]")) return;
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    // Keys let go of while the window was elsewhere never say so: none taken as still held.
    const onBlur = () => {
      editor.shiftHeld = false;
      editor.setSpace(false);
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onClose, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onClose, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [editor, close]);
}

/** An empty board says where to start, until the first thing is on it. */
function EmptyHint({ editor, status }: { editor: BoardEditor; status: string }) {
  const t = useTranslations("board");
  const count = useValue(editor.count);
  const own = useValue(editor.own);
  if (count || own || status !== "open") return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <p className="rounded-full bg-neutral-100/80 px-4 py-2 text-[13px] font-medium text-neutral-500">{t("empty")}</p>
    </div>
  );
}

/** A button on the board's tools, with its name (and key) shown above it on hover. */
function ToolButton({
  label,
  shortcut,
  on,
  onClick,
  children,
  className,
}: {
  label: string;
  shortcut?: string;
  on?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "group/tool relative flex size-10 shrink-0 cursor-pointer items-center justify-center squircle rounded-[15px] transition-colors duration-100",
        on ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100",
        className,
      )}
    >
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 mb-2 hidden -translate-x-1/2 items-center gap-1.5 whitespace-nowrap squircle rounded-[11px] bg-neutral-900 px-2 py-1 text-[12px] font-medium text-white opacity-0 shadow-md transition-opacity delay-300 duration-100 group-hover/tool:opacity-100 [@media(hover:hover)]:flex"
      >
        {label}
        {shortcut && <kbd className="rounded bg-white/15 px-1 font-sans text-[11px] text-white/80">{shortcut}</kbd>}
      </span>
    </button>
  );
}

function Toolbar({ editor, shapesOpen, setShapesOpen }: { editor: BoardEditor; shapesOpen: boolean; setShapesOpen: (open: boolean | ((open: boolean) => boolean)) => void }) {
  const t = useTranslations("board");
  const tool = useValue(editor.tool);
  const [lastShape, setLastShape] = useState<ToolId>("rect");
  const menu = useRef<HTMLDivElement>(null);
  // Pressing anywhere else puts the menu away.
  useEffect(() => {
    if (!shapesOpen) return;
    const away = (event: PointerEvent) => !menu.current?.contains(event.target as Node) && setShapesOpen(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      setShapesOpen(false);
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape, true);
    };
  }, [shapesOpen, setShapesOpen]);
  const shapeTool = SHAPE_TOOLS.find((one) => one.id === tool);
  const shown = SHAPE_TOOLS.find((one) => one.id === (shapeTool?.id ?? lastShape))!;
  // Fingers don't need the hand: two of them move the board.
  const touch = touchFirst();

  const pick = (id: ToolId) => {
    setShapesOpen(false);
    editor.setTool(id);
  };
  const button = (id: ToolId, ToolIcon: Icon) => (
    <ToolButton key={id} label={t(`tools.${id}`)} shortcut={KEY_OF[id]} on={tool === id} onClick={() => pick(id)}>
      <ToolIcon className="size-5" />
    </ToolButton>
  );

  return (
    <div ref={menu} className="pointer-events-auto relative max-w-full">
      {shapesOpen && (
        <div className={cn(panel, "absolute bottom-full left-1/2 z-10 mb-2 flex -translate-x-1/2 gap-1 p-1.5")}>
          {SHAPE_TOOLS.map(({ id, Icon: ShapeIcon }) => (
            <ToolButton
              key={id}
              label={t(`tools.${id}`)}
              shortcut={KEY_OF[id]}
              on={tool === id}
              onClick={() => {
                setLastShape(id);
                pick(id);
              }}
            >
              <ShapeIcon className="size-5" />
            </ToolButton>
          ))}
        </div>
      )}
      <div className={cn(panel, "flex items-center gap-0.5 overflow-x-auto p-1.5 scrollbar-none")}>
        {button("select", BoardSelect)}
        {!touch && button("hand", BoardHand)}
        <Separator />
        {button("pen", BoardPen)}
        {button("marker", BoardMarker)}
        {button("eraser", Eraser)}
        <Separator />
        <ToolButton
          label={t("shapes")}
          on={!!shapeTool}
          onClick={() => {
            if (!shapeTool) editor.setTool(shown.id);
            setShapesOpen((open) => !open);
          }}
          className="w-12 gap-0.5"
        >
          <shown.Icon className="size-5" />
          <ChevronDown className="size-3 opacity-60" />
        </ToolButton>
        {button("text", BoardText)}
        {button("sticky", BoardNote)}
      </div>
    </div>
  );
}

const Separator = () => <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-neutral-200" />;

/** The colours and sizes for the tool in hand, or for what's selected. */
function StylePanel({ editor }: { editor: BoardEditor }) {
  const t = useTranslations("board");
  const tool = useValue(editor.tool);
  const style = useValue(editor.style);
  const selection = useValue(editor.selection);
  const editing = useValue(editor.editing);
  useValue(editor.version);
  const selected = [...selection].map((id) => editor.get(id)).filter((shape): shape is NonNullable<typeof shape> => !!shape);
  const kinds = new Set(selected.map((shape) => shape.kind));
  const picking = tool === "select" && selected.length > 0;
  const notes = picking ? kinds.has("sticky") && kinds.size === 1 : tool === "sticky";
  const lines = picking ? [...kinds].some((kind) => kind !== "sticky") : ["pen", "marker", "rect", "ellipse", "arrow", "line", "text"].includes(tool);
  const fills = picking ? kinds.has("rect") || kinds.has("ellipse") : tool === "rect" || tool === "ellipse";
  if ((!notes && !lines) || (editing && !notes)) return null;

  const first = selected[0];
  const color = picking && first && first.kind !== "sticky" ? first.color : style.color;
  const note = picking && first?.kind === "sticky" ? first.color : style.note;
  const size = picking && first && "size" in first ? first.size : style.size;
  const fill = picking && first && "fill" in first ? first.fill : style.fill;
  const paper = notes && !lines;

  return (
    <div className={cn(panel, "pointer-events-auto flex max-w-full items-center gap-0 overflow-x-auto px-1.5 py-1 sm:gap-0.5 scrollbar-none")}>
      {BOARD_COLORS.map((one) => (
        <Swatch key={one} color={one} note={paper} on={(paper ? note : color) === one} title={t(`colors.${one}`)} onClick={() => editor.setStyle(paper ? { note: one } : { color: one })} />
      ))}
      {lines && (
        <>
          <Separator />
          {BOARD_SIZES.map((one) => (
            <button
              key={one}
              type="button"
              title={t(`sizes.${one}`)}
              aria-label={t(`sizes.${one}`)}
              aria-pressed={size === one}
              onClick={() => editor.setStyle({ size: one })}
              className={cn("flex size-[26px] shrink-0 cursor-pointer items-center justify-center squircle rounded-[11px] transition-colors hover:bg-neutral-100 sm:size-8", size === one && "bg-neutral-100")}
            >
              <span className={cn("rounded-full", size === one ? "bg-neutral-900" : "bg-neutral-500")} style={{ width: Math.min(16, STROKE[one] + 3), height: Math.min(16, STROKE[one] + 3) }} />
            </button>
          ))}
        </>
      )}
      {fills && (
        <>
          <Separator />
          <button
            type="button"
            title={t("fill")}
            aria-label={t("fill")}
            aria-pressed={fill}
            onClick={() => editor.setStyle({ fill: !fill })}
            className={cn("flex size-[26px] shrink-0 cursor-pointer items-center justify-center squircle rounded-[11px] transition-colors hover:bg-neutral-100 sm:size-8", fill && "bg-neutral-100")}
          >
            <span className="size-4 rounded-[5px] border-2" style={{ borderColor: INK[color], background: fill ? PAPER[color] : "transparent" }} />
          </button>
        </>
      )}
    </div>
  );
}

function Swatch({ color, note, on, title, onClick }: { color: BoardColor; note: boolean; on: boolean; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
      className="flex size-[26px] shrink-0 cursor-pointer items-center justify-center squircle rounded-[11px] transition-colors hover:bg-neutral-100 sm:size-8"
    >
      <span
        className={cn("size-4 rounded-full transition-transform sm:size-5", note && "rounded-[6px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]", on && "scale-90 ring-2 ring-neutral-900 ring-offset-2 ring-offset-white")}
        style={{ background: note ? PAPER[color] : INK[color] }}
      />
    </button>
  );
}

/** What can be done to what's selected, just above it. */
function SelectionBar({ editor }: { editor: BoardEditor }) {
  const t = useTranslations("board");
  const selection = useValue(editor.selection);
  const tool = useValue(editor.tool);
  const editing = useValue(editor.editing);
  const camera = useValue(editor.camera);
  const lifted = useValue(editor.lifted);
  useValue(editor.version);
  // Not while it's being moved, resized or typed in: it'd be in the way.
  if (!selection.size || tool !== "select" || editing || lifted.size) return null;
  const frame = editor.selectionFrame();
  if (!frame) return null;
  const top = (frame.y - camera.y) * camera.z;
  const center = (frame.x + frame.w / 2 - camera.x) * camera.z;
  const below = top < 72;
  const y = below ? (frame.y + frame.h - camera.y) * camera.z + 14 : top - 14;
  const x = Math.min(Math.max(center, 110), editor.viewport.w - 110);

  const action = (label: string, onClick: () => void, icon: ReactNode, danger = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn("flex size-9 cursor-pointer items-center justify-center squircle rounded-[11px] transition-colors", danger ? "text-red-600 hover:bg-red-50" : "hover:bg-neutral-100")}
    >
      {icon}
    </button>
  );
  return (
    <div
      className={cn(panel, "pointer-events-auto absolute flex items-center gap-0.5 squircle rounded-[15px] p-1")}
      style={{ left: x, top: y, transform: `translate(-50%, ${below ? "0" : "-100%"})` }}
    >
      {action(t("duplicate"), () => editor.duplicate(), <Copy className="size-[18px]" />)}
      {action(t("front"), () => editor.restack("front"), <BringFront className="size-[18px]" />)}
      {action(t("back"), () => editor.restack("back"), <SendBack className="size-[18px]" />)}
      <Separator />
      {action(t("delete"), () => editor.deleteSelected(), <Trash2 className="size-[18px]" />, true)}
    </div>
  );
}

/** Who else is at the board, as the faces on a shared file: overlapping, each ringed in their colour; pressed, their names. */
function People({ editor }: { editor: BoardEditor }) {
  const t = useTranslations("board");
  const others = useValue(editor.sync.people);
  const self = useValue(editor.sync.self);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false);
    // Escape puts the list away, and only the list: the board stays open.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  // You first, then the others as they came: the pill is there even with only you on it.
  const people = self ? [self, ...others] : others;
  if (!people.length) return null;
  // The faces of the latest to come, so someone arriving shows, then yours; the number says how many in all.
  const shown = [...others.slice(-3).reverse(), ...(self ? [self] : [])].slice(0, 3);
  return (
    <div ref={box} className="pointer-events-auto relative">
      <button
        type="button"
        onClick={() => setOpen((now) => !now)}
        aria-expanded={open}
        aria-label={`${t("here")}: ${people.length}`}
        className={cn(panel, "flex h-11 cursor-pointer items-center rounded-[18px] pe-[13px] ps-[5px] text-neutral-700 transition-colors hover:bg-neutral-50")}
      >
        <FacesCount people={shown} count={people.length} size={32} ring="white" />
      </button>
      {open && (
        <div className={cn(panel, "absolute end-0 top-full mt-2 w-64 p-1.5")}>
          <p className="flex items-baseline justify-between px-2 pb-1 pt-1.5 text-[12px] font-medium text-neutral-500">
            {t("here")}
            <span className="tabular-nums text-neutral-400">{people.length}</span>
          </p>
          <ul className="max-h-[min(60vh,420px)] overflow-y-auto">
            {people.map((person) => (
              <li key={person.id} className="flex h-10 items-center gap-2.5 squircle rounded-[15px] px-2">
                <Avatar id={person.id} character={person.character} size={28} />
                <span className="truncate text-[13px] font-medium text-neutral-800">
                  {person === self ? t("you", { name: person.name }) : person.name}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function History({ editor }: { editor: BoardEditor }) {
  const t = useTranslations("board");
  const steps = useValue(editor.steps);
  return (
    <div className={cn(panel, "pointer-events-auto flex items-center gap-0.5 rounded-[16px] p-1")}>
      <IconButton label={`${t("undo")} (Ctrl+Z)`} disabled={!steps.undo} onClick={() => editor.undo()}>
        <Undo className="size-[18px]" />
      </IconButton>
      <IconButton label={`${t("redo")} (Ctrl+Shift+Z)`} disabled={!steps.redo} onClick={() => editor.redo()}>
        <Redo className="size-[18px]" />
      </IconButton>
    </div>
  );
}

function Zoom({ editor }: { editor: BoardEditor }) {
  const t = useTranslations("board");
  const { z } = useValue(editor.camera);
  return (
    <div className={cn(panel, "pointer-events-auto flex items-center gap-0.5 rounded-[16px] p-1")}>
      <IconButton label={t("zoomOut")} onClick={() => editor.zoomBy(0.8)}>
        <Minus className="size-4" />
      </IconButton>
      <button
        type="button"
        title={t("actualSize")}
        onClick={() => editor.zoomAt(editor.viewport.w / 2, editor.viewport.h / 2, 1)}
        className="squircle h-8 min-w-12 cursor-pointer rounded-[12px] px-1 text-[12px] font-medium tabular-nums transition-colors hover:bg-neutral-100"
      >
        {Math.round(z * 100)}%
      </button>
      <IconButton label={t("zoomIn")} onClick={() => editor.zoomBy(1.25)}>
        <Plus className="size-4" />
      </IconButton>
      <IconButton label={`${t("fit")} (Shift+1)`} onClick={() => editor.fit()}>
        <FitScreen className="size-4" />
      </IconButton>
    </div>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="squircle flex size-8 cursor-pointer items-center justify-center rounded-[12px] text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/**
 * Someone at the board: a circle in their own colour (their name tag's, their
 * pointer's) with their character's head in the middle. `ringed` sets it apart
 * from the one it overlaps.
 */
