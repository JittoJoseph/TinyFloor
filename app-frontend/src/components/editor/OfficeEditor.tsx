"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { OfficeLayout } from "shared-protocol/layout";
import { ArrowLeft, FitScreen, Minus, Plus } from "web-shared/components/ui/icons";
import { track } from "web-shared/lib/analytics";
import { holdLight } from "web-shared/lib/theme";
import { useRouter } from "@/lib/i18n/navigation";
import { officePath } from "@/lib/links";
import { useOffice } from "@/components/app/OfficeShell";
import { EditorHostProvider, useEditorHost, type EditorHost } from "./host";
import { IconButton } from "@/components/ui/IconButton";
import { Button } from "@/components/motion/button/base";
import { Loader } from "@/components/motion/loader";
import { EASE_OUT } from "@/lib/ease";
import { Board, type BoardView } from "@/lib/editor/board";
import { carpetCanGo, carpetRect, deleteCarpet, deleteItems, deleteRoom, duplicateItems, hidePiece, MEETING, moveCarpet, moveItems, roomOf, TILE } from "@/lib/editor/model";
import {
  change,
  closeEditor,
  dismissNote,
  dropStaleDraft,
  editor,
  hasChanges,
  notify,
  openEditor,
  redo,
  select,
  stopPlacing,
  takeStaleDraft,
  undo,
  useEditor,
} from "@/lib/editor/store";
import { Library } from "./Library";
import { Actions, LeaveDialog, PublishDialog, ShortcutsDialog } from "./Publish";
import { SelectionBar } from "./SelectionBar";

const NARROW = 900;
const GAP = 12;

/**
 * The office editor (docs/customization.md): the office's floor as it'll be,
 * to arrange, filling the window, with what it needs floating over it. Rooms,
 * desks and furniture from the panel on the left; click anything to select
 * it, drag it to move it, a room's edges to resize it. Kept as a draft on
 * this device until it's published, when everyone in the office sees it.
 */
export function OfficeEditor() {
  const t = useTranslations("editor");
  const host = useEditorHost();
  const admin = host.canEdit;
  const [narrow, setNarrow] = useState(false);
  const back = host.back;

  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < NARROW);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  // The editor is light, whatever the app's theme: the floor's colours read true on it.
  useEffect(() => holdLight(), []);

  useEffect(() => {
    if (!admin) return;
    void openEditor(host.officeId, host.staff);
    track("layout_editor_opened", { staff: host.staff });
    return () => closeEditor();
  }, [admin, host.officeId, host.staff]);

  const content = (
    <motion.div
      className="fixed inset-0 z-[90] flex flex-col bg-background text-foreground"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
    >
      {!admin || narrow ? <Note onBack={back} text={!admin ? t("adminsOnly") : t("narrow")} backLabel={t("back")} /> : <Workspace onBack={back} />}
    </motion.div>
  );
  return typeof document === "undefined" ? null : createPortal(content, document.body);
}

function Note({ text, onBack, backLabel }: { text: string; onBack: () => void; backLabel: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-6 text-center">
      <p className="max-w-sm text-[15px] text-foreground">{text}</p>
      <Button variant="secondary" size="sm" onClick={onBack}>
        <ArrowLeft className="size-4" />
        {backLabel}
      </Button>
    </div>
  );
}

type Dialog = "publish" | "leave" | "shortcuts" | null;

function Workspace({ onBack }: { onBack: () => void }) {
  const status = useEditor((s) => s.status);
  const [board, setBoard] = useState<Board | null>(null);
  const [view, setView] = useState<BoardView>({ selection: null, busy: false, zoom: 1 });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const areaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = areaRef.current;
    if (!element) return;
    const watcher = new ResizeObserver(() => setArea({ w: element.clientWidth, h: element.clientHeight }));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  // The library has its own column; the map is all of the rest. Fitting keeps clear of what floats over the map.
  const left = 0;
  useEffect(() => board?.setInsets({ left: GAP * 2, top: 64 + GAP, right: GAP * 2, bottom: 56 }), [board]);

  const leave = () => {
    if (hasChanges(editor.get())) setDialog("leave");
    else onBack();
  };

  const help = useCallback(() => setDialog("shortcuts"), []);
  useShortcuts(board, dialog === null, help);

  return (
    <div className="flex min-h-0 flex-1 gap-3 bg-[color-mix(in_oklab,var(--ui-background)_70%,var(--ui-muted))] p-3">
      <Library onBack={leave} />
      <div ref={areaRef} className="relative min-w-0 flex-1 overflow-hidden rounded-2xl border border-border bg-[color-mix(in_oklab,var(--ui-background)_55%,var(--ui-muted))]">
        {status === "ready" && <Canvas onBoard={setBoard} onView={setView} />}
        <AnimatePresence>
          {status === "loading" && (
            <motion.div key="loading" className="absolute inset-0 flex items-center justify-center" style={{ paddingInlineStart: left }} exit={{ opacity: 0 }}>
              <Loader variant="dots" size={22} />
            </motion.div>
          )}
        </AnimatePresence>
        {status === "failed" && <Failed />}
        {status === "ready" && (
          <>
            <SelectionBar view={view} area={{ ...area, left: 0, right: 0 }} />
            <Zoom board={board} zoom={view.zoom} />
            <Foot busy={view.busy} left={left} />
            <StaleDraft left={left} />
          </>
        )}
        <Actions board={board} onShortcuts={help} onPublish={() => setDialog("publish")} />
      </div>
      <PublishDialog open={dialog === "publish"} onClose={() => setDialog(null)} onLeave={onBack} board={board} />
      <LeaveDialog open={dialog === "leave"} onStay={() => setDialog(null)} onLeave={onBack} />
      <ShortcutsDialog open={dialog === "shortcuts"} onClose={() => setDialog(null)} />
    </div>
  );
}

function Failed() {
  const t = useTranslations("editor");
  const host = useEditorHost();
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
      <p className="text-[14px] text-muted-foreground">{t("loadFailed")}</p>
      <Button variant="secondary" size="sm" onClick={() => void openEditor(host.officeId, host.staff)}>
        {t("retry")}
      </Button>
    </div>
  );
}

function Canvas({ onBoard, onView }: { onBoard: (board: Board | null) => void; onView: (view: BoardView) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const made = new Board(canvas, onView);
    onBoard(made);
    // The theme changing: outlines and labels follow it.
    const watcher = new MutationObserver(() => made.readColors());
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => {
      watcher.disconnect();
      made.destroy();
      onBoard(null);
    };
  }, [onBoard, onView]);
  return (
    <motion.canvas
      ref={ref}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3, ease: EASE_OUT }}
      className="absolute inset-0 size-full touch-none select-none outline-none"
    />
  );
}

// ---------- over the map ----------

/**
 * The foot of the map: a note about something just done (with Undo when it
 * can be), or else what the pointer can do here.
 */
function Foot({ busy, left }: { busy: boolean; left: number }) {
  const t = useTranslations("editor");
  const placing = useEditor((s) => s.placing);
  const selection = useEditor((s) => s.selection);
  const note = useEditor((s) => s.note);
  const reduce = useReducedMotion();
  const hint = placing ? (placing.kind === "room" ? t("placingRoomHint") : t("placingHint")) : !selection && !busy ? t("hint") : null;
  const key = note ? `note-${note.id}` : hint;
  return (
    <div className="pointer-events-none absolute bottom-4 end-[180px] flex justify-center" style={{ insetInlineStart: left + 8 }}>
      <AnimatePresence mode="wait">
        {key && (
          <motion.div
            key={key}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 6, transition: { duration: 0.12 } }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className={
              note
                ? "ink pointer-events-auto flex h-10 items-center gap-3 rounded-xl bg-popover ps-4 pe-1.5 text-[13px] text-foreground shadow-[0_10px_30px_-10px_rgb(0_0_0/0.45)]"
                : "flex h-8 items-center rounded-full border border-border bg-card px-3.5 text-[12.5px] text-muted-foreground shadow-[var(--ui-shadow)]"
            }
          >
            {note ? (
              <>
                <span>{note.text}</span>
                {note.undo ? (
                  <button
                    type="button"
                    onClick={() => {
                      undo();
                      dismissNote();
                    }}
                    className="h-7 rounded-lg px-2.5 text-[13px] font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    {t("undo")}
                  </button>
                ) : (
                  <span className="w-1" />
                )}
              </>
            ) : (
              hint
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Zoom({ board, zoom }: { board: Board | null; zoom: number }) {
  const t = useTranslations("editor");
  return (
    <div
      className="absolute bottom-3 end-3 z-10 flex h-11 items-center gap-0.5 rounded-xl border border-border bg-card p-1 shadow-[var(--ui-shadow)]"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <IconButton label={t("zoomOut")} icon={<Minus />} size="sm" onClick={() => board?.zoomBy(1 / 1.5)} />
      <button
        type="button"
        title={t("fit")}
        onClick={() => board?.fit()}
        className="h-8 w-12 rounded-lg text-center text-[12px] tabular-nums text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        {Math.round(zoom * 100)}%
      </button>
      <IconButton label={t("zoomIn")} icon={<Plus />} size="sm" onClick={() => board?.zoomBy(1.5)} />
      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
      <IconButton label={t("fit")} icon={<FitScreen />} size="sm" onClick={() => board?.fit()} />
    </div>
  );
}

function StaleDraft({ left }: { left: number }) {
  const t = useTranslations("editor");
  const stale = useEditor((s) => s.staleDraft);
  return (
    <div className="pointer-events-none absolute end-3 top-[76px] flex justify-center" style={{ insetInlineStart: left }}>
      <AnimatePresence>
        {stale && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="pointer-events-auto flex max-w-[560px] items-center gap-4 rounded-2xl border border-border bg-card px-4 py-3 shadow-[var(--ui-shadow)]"
          >
            <div className="min-w-0">
              <p className="text-[13px] font-medium">{t("staleTitle")}</p>
              <p className="text-[12.5px] text-muted-foreground">{t("staleNote")}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="ghost" size="sm" onClick={dropStaleDraft}>
                {t("staleDrop")}
              </Button>
              <Button variant="secondary" size="sm" onClick={takeStaleDraft}>
                {t("staleUse")}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------- keys ----------

function useShortcuts(board: Board | null, active: boolean, onHelp: () => void) {
  const t = useTranslations("editor");
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      // A menu open over the map has the keys.
      if (document.querySelector("[data-morph-popover-portal]")) return;
      const state = editor.get();
      const layout = state.layout;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key === "?") {
        event.preventDefault();
        onHelp();
        return;
      }
      if (event.key === "Escape") {
        if (state.placing) stopPlacing();
        else select(null);
        return;
      }
      if (!layout) return;
      const selection = state.selection;
      if ((event.key === "Delete" || event.key === "Backspace") && selection) {
        event.preventDefault();
        if (selection.kind === "items") {
          change(deleteItems(layout, selection.ids), null);
          if (selection.ids.length > 1) notify(t("itemsDeleted", { count: selection.ids.length }), true);
        } else if (selection.kind === "piece") change(hidePiece(layout, selection.key), null);
        else if (selection.kind === "carpet") change(deleteCarpet(layout, selection.room, selection.index), null);
        else if (selection.kind === "room") {
          const room = roomOf(layout, selection.id);
          if (!room || room.id === layout.plan.main || room.id === MEETING) return;
          change(deleteRoom(layout, selection.id), null);
          notify(t("roomDeleted", { room: t(`kinds.${room.kind}`) }), true);
        }
        return;
      }
      if (mod && key === "d" && selection?.kind === "items") {
        event.preventDefault();
        const copied = duplicateItems(layout, selection.ids);
        change(copied.layout, { kind: "items", ids: copied.ids });
        return;
      }
      if (mod && key === "a") {
        event.preventDefault();
        select({ kind: "items", ids: layout.items.map((item) => item.id) });
        return;
      }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (arrows[event.key] && selection?.kind === "items") {
        event.preventDefault();
        const step = (event.shiftKey ? 4 : 1) * TILE;
        const [dx, dy] = arrows[event.key];
        change(nudge(layout, selection.ids, dx * step, dy * step));
        return;
      }
      if (arrows[event.key] && selection?.kind === "carpet") {
        event.preventDefault();
        const step = event.shiftKey ? 4 : 1;
        const [dx, dy] = arrows[event.key];
        const room = roomOf(layout, selection.room);
        const rect = room && carpetRect(room, selection.index);
        const to = rect && ([rect[0] + dx * step, rect[1] + dy * step, rect[2] + dx * step, rect[3] + dy * step] as typeof rect);
        if (to && carpetCanGo(layout, selection.room, selection.index, to)) change(moveCarpet(layout, selection.room, selection.index, dx * step, dy * step));
        return;
      }
      if (!mod && (event.key === "=" || event.key === "+")) board?.zoomBy(1.25);
      else if (!mod && event.key === "-") board?.zoomBy(1 / 1.25);
      else if (event.shiftKey && (event.key === "!" || event.code === "Digit1")) board?.fit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [board, active, onHelp, t]);
}

/** A step with the arrow keys, kept on the grounds. */
function nudge(layout: OfficeLayout, ids: string[], dx: number, dy: number): OfficeLayout {
  const [W, H] = layout.plan.size;
  const chosen = layout.items.filter((item) => ids.includes(item.id));
  const fits = chosen.every((item) => item.x + dx >= 0 && item.y + dy >= 0 && item.x + dx < W * TILE && item.y + dy < H * TILE);
  return fits ? moveItems(layout, ids, dx, dy) : layout;
}

/** The editor from inside the office, for its admins: Back goes to the office. */
export function OfficeEditorInOffice() {
  const { office, overview } = useOffice();
  const router = useRouter();
  const back = useCallback(() => router.push(officePath(office.id)), [router, office.id]);
  const host = useMemo<EditorHost>(
    () => ({ officeId: office.id, officeName: office.name, people: overview.members.length, canEdit: office.role === "admin", staff: false, back }),
    [office.id, office.name, overview.members.length, office.role, back],
  );
  return (
    <EditorHostProvider value={host}>
      <OfficeEditor />
    </EditorHostProvider>
  );
}
