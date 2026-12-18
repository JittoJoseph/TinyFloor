"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, Building2, Check, Desk, DoorOpen, FitScreen, Keyboard, MoreHorizontal, Redo, Sofa, Trash2, Undo } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { track } from "web-shared/lib/analytics";
import { useOffice } from "@/components/app/OfficeShell";
import { IconButton } from "@/components/ui/IconButton";
import { Button } from "@/components/motion/button/base";
import { Loader } from "@/components/motion/loader";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Modal } from "@/components/ui/Modal";
import { EASE_OUT } from "@/lib/ease";
import type { RoomKind } from "shared-protocol/plan";
import type { LayoutProblem } from "shared-protocol/layout";
import type { Board } from "@/lib/editor/board";
import { isDesk, layoutChanges, type LayoutChanges } from "@/lib/editor/model";
import { discardDraft, draftDesks, hasChanges, loadTheirs, publish, redo, resetToDefault, undo, useEditor } from "@/lib/editor/store";

/**
 * Up in the corner, kept short: undo and redo, what's left to fix if
 * anything is, and publishing (which says Published once it's out).
 */
export function Actions({ board, onShortcuts, onPublish }: { board: Board | null; onShortcuts: () => void; onPublish: () => void }) {
  const t = useTranslations("editor");
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const changed = useEditor(hasChanges);
  const ready = useEditor((s) => s.status === "ready");
  const reduce = useReducedMotion();
  return (
    <div
      className="absolute end-3 top-3 z-20 flex h-12 items-center gap-0.5 rounded-2xl border border-border bg-card p-1.5 shadow-[var(--ui-shadow)]"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <IconButton label={t("undo")} icon={<Undo />} onClick={undo} disabled={!canUndo} side="bottom" size="sm" />
      <IconButton label={t("redo")} icon={<Redo />} onClick={redo} disabled={!canRedo} side="bottom" size="sm" />
      {ready && <Problems board={board} />}
      <Menu
        side="bottom"
        align="end"
        width={232}
        trigger={
          <button
            type="button"
            aria-label={t("more")}
            title={t("more")}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:bg-muted [&_svg]:size-[18px]"
          >
            <MoreHorizontal />
          </button>
        }
      >
        <MenuItem icon={<FitScreen />} hint={<Keys keys={["Shift", "1"]} />} onSelect={() => board?.fit()}>
          {t("fit")}
        </MenuItem>
        <MenuItem icon={<Keyboard />} hint={<Keys keys={["?"]} />} onSelect={onShortcuts}>
          {t("shortcuts")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<Building2 />}
          onSelect={() => {
            track("layout_reset");
            void resetToDefault(t("layoutReset")).then(() => board?.fit());
          }}
        >
          {t("resetLayout")}
        </MenuItem>
        <MenuItem icon={<Trash2 />} danger disabled={!changed} onSelect={() => {
            track("layout_discarded");
            discardDraft(t("discarded"));
          }}>
          {t("discard")}
        </MenuItem>
      </Menu>
      <motion.button
        type="button"
        layout={!reduce}
        disabled={!ready || !changed}
        onClick={onPublish}
        transition={{ type: "spring", stiffness: 520, damping: 38 }}
        className={cn(
          "ms-1 flex h-9 items-center gap-1.5 rounded-xl px-4 text-[13px] font-medium outline-none transition-[background-color,color,opacity] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card active:scale-[0.98] disabled:pointer-events-none",
          changed || !ready ? "bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40" : "bg-muted text-muted-foreground",
        )}
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={changed || !ready ? "publish" : "published"}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: EASE_OUT }}
            className="flex items-center gap-1.5"
          >
            {!changed && ready && <Check className="size-4" />}
            {changed || !ready ? t("publish") : t("statusPublished")}
          </motion.span>
        </AnimatePresence>
      </motion.button>
    </div>
  );
}

/** Anything to fix, as a count; open, each one, with the way to it on the map. */
function Problems({ board }: { board: Board | null }) {
  const t = useTranslations("editor");
  const problems = useEditor((s) => s.problems);
  // Kept from the last check while the next one runs, so it doesn't flicker as things are moved.
  const [shown, setShown] = useState<LayoutProblem[]>([]);
  if (problems && problems !== shown && JSON.stringify(problems) !== JSON.stringify(shown)) setShown(problems);
  return (
    <AnimatePresence initial={false}>
      {shown.length > 0 && (
        <motion.div
          key="problems"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.14, ease: EASE_OUT }}
          className="ms-1"
        >
          <Menu
            side="bottom"
            align="end"
            width={288}
            trigger={
              <button
                type="button"
                className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-signal outline-none transition-colors hover:bg-signal/10 focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:bg-signal/10"
              >
                <AlertTriangle className="size-4" />
                <span className="tabular-nums">{shown.length}</span>
                <span className="sr-only">{t("statusProblems", { count: shown.length })}</span>
              </button>
            }
          >
            <p className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-muted-foreground">{t("statusProblems", { count: shown.length })}</p>
            {shown.map((problem, i) => {
              const box = board?.problemBox(problem);
              return (
                <MenuItem key={i} disabled={!box} onSelect={() => box && board?.show(box)}>
                  {t(`problems.${problem.code}`)}
                </MenuItem>
              );
            })}
          </Menu>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex items-center gap-0.5">
      {keys.map((key) => (
        <kbd key={key} className="min-w-[18px] rounded-[5px] border border-border bg-muted px-1 text-center font-sans text-[11px] leading-[17px] text-muted-foreground">
          {key}
        </kbd>
      ))}
    </span>
  );
}

// ---------- the review ----------

type Line = { icon: ReactNode; text: string; detail?: string };
type ChangeKey =
  | "roomsAdded" | "roomsRemoved" | "roomsResized" | "roomsMoved" | "roomsRestyled"
  | "desksAdded" | "desksRemoved" | "desksMoved" | "desksRestyled"
  | "thingsAdded" | "thingsRemoved" | "thingsMoved" | "thingsResized" | "thingsSwapped"
  | "decorRemoved" | "decorMoved" | "decorSwapped";
type ShortcutKey = "select" | "selectMore" | "selectArea" | "move" | "moveFar" | "duplicate" | "delete" | "undo" | "redo" | "pan" | "zoom" | "fit" | "stop";
type KeyWord = "clickKey" | "dragKey" | "scrollKey" | "spaceKey";
const KEY_WORDS: Record<string, KeyWord> = { Click: "clickKey", Drag: "dragKey", Scroll: "scrollKey", Space: "spaceKey" };

function useChanges(): LayoutChanges | null {
  const layout = useEditor((s) => s.layout);
  const published = useEditor((s) => s.published);
  return useMemo(() => (layout && published ? layoutChanges(published, layout) : null), [layout, published]);
}

function useLines(): Line[] {
  const t = useTranslations("editor");
  const changes = useChanges();
  if (!changes) return [];
  const { rooms, desks, things, decorations } = changes;
  const lines: Line[] = [];
  const room = <DoorOpen />;
  const desk = <Desk />;
  const thing = <Sofa />;
  const add = (count: number, icon: ReactNode, key: ChangeKey, detail?: string) => count > 0 && lines.push({ icon, text: t(`changes.${key}`, { count }), detail });
  add(rooms.added.length, room, "roomsAdded", rooms.added.map((kind) => t(`kinds.${kind as RoomKind}`)).join(", "));
  add(rooms.removed, room, "roomsRemoved");
  add(rooms.resized, room, "roomsResized");
  add(rooms.moved, room, "roomsMoved");
  add(rooms.restyled, room, "roomsRestyled");
  add(desks.added, desk, "desksAdded");
  add(desks.removed, desk, "desksRemoved");
  add(desks.moved, desk, "desksMoved");
  add(desks.restyled, desk, "desksRestyled");
  add(things.added, thing, "thingsAdded");
  add(things.removed, thing, "thingsRemoved");
  add(things.moved, thing, "thingsMoved");
  add(things.resized, thing, "thingsResized");
  add(things.swapped, thing, "thingsSwapped");
  add(decorations.removed, thing, "decorRemoved");
  add(decorations.moved, thing, "decorMoved");
  add(decorations.swapped, thing, "decorSwapped");
  return lines;
}

function listNames(names: string[]): string {
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} +${names.length - 3}`;
}

/**
 * Publishing, reviewed first: what the draft changes, whose desk it touches,
 * anything to fix before it can go, then done. Someone else publishing in
 * the meantime is asked about, not overwritten.
 */
export function PublishDialog({ open, onClose, onLeave, board }: { open: boolean; onClose: () => void; onLeave: () => void; board: Board | null }) {
  const t = useTranslations("editor");
  const [done, setDone] = useState(false);
  const close = () => {
    onClose();
    // Back to the review for next time, once it's out of sight.
    setTimeout(() => setDone(false), 250);
  };
  return (
    <Modal open={open} onClose={close} label={t("publishTitle")} closeLabel={t("close")} closeButton={!done} className="sm:max-w-[468px]">
      <AnimatePresence mode="wait" initial={false}>
        {done ? (
          <Done key="done" onClose={close} onLeave={onLeave} />
        ) : (
          <Review key="review" board={board} onClose={close} onDone={() => setDone(true)} />
        )}
      </AnimatePresence>
    </Modal>
  );
}

function Review({ board, onClose, onDone }: { board: Board | null; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("editor");
  const { office } = useOffice();
  const layout = useEditor((s) => s.layout);
  const published = useEditor((s) => s.published);
  const claims = useEditor((s) => s.claims);
  const problems = useEditor((s) => s.problems);
  const publishing = useEditor((s) => s.publishing);
  const conflict = useEditor((s) => s.conflict);
  const [failed, setFailed] = useState(false);
  const lines = useLines();
  const desks = useMemo(() => (layout ? draftDesks(layout) : new Set<string>()), [layout]);
  const losing = claims.filter((claim) => !desks.has(claim.desk)).map((claim) => claim.name);
  const moving = claims
    .filter((claim) => {
      const id = claim.desk.split("/")[0];
      const before = published?.items.find((item) => item.id === id);
      const after = layout?.items.find((item) => item.id === id);
      return desks.has(claim.desk) && before && after && (before.x !== after.x || before.y !== after.y);
    })
    .map((claim) => claim.name);
  const blocked = problems === null || problems.length > 0;

  const go = async (force = false) => {
    setFailed(false);
    const result = await publish(force);
    if (result === "published") {
      track("layout_published", {
        desks: layout ? layout.items.filter((item) => isDesk(item.item)).length : 0,
        items: layout?.items.length ?? 0,
        rooms: layout?.plan.rooms.length ?? 0,
        changes: lines.length,
        desks_lost: losing.length,
        people_moved: moving.length,
        replaced_theirs: force,
      });
      onDone();
    } else if (result === "failed") setFailed(true);
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.16, ease: EASE_OUT }}>
      <div className="px-6 pb-4 pt-6 pe-14">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{t("publishTitle")}</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{t("publishNote", { office: office.name })}</p>
      </div>
      <div className="flex flex-col gap-3 px-6">
        {lines.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-[12px] font-medium text-muted-foreground">{t("changesTitle")}</h3>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {lines.map((line, i) => (
                <motion.li
                  key={line.text}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18, delay: Math.min(i, 8) * 0.025, ease: EASE_OUT }}
                  className="flex min-h-10 items-center gap-3 px-3 py-2 text-[13px] text-foreground"
                >
                  <span className="text-muted-foreground [&_svg]:size-4">{line.icon}</span>
                  <span className="min-w-0 flex-1">{line.text}</span>
                  {line.detail && <span className="max-w-[45%] truncate text-[12.5px] text-muted-foreground">{line.detail}</span>}
                </motion.li>
              ))}
            </ul>
          </section>
        )}
        {(moving.length > 0 || losing.length > 0) && (
          <section className="rounded-xl bg-muted px-3.5 py-3 text-[13px] leading-snug text-foreground">
            <h3 className="mb-1 text-[12px] font-medium text-muted-foreground">{t("peopleTitle")}</h3>
            {moving.length > 0 && <p>{t("movingDesks", { names: listNames(moving), count: moving.length })}</p>}
            {losing.length > 0 && <p className={cn(moving.length > 0 && "mt-1")}>{t("losingDesks", { names: listNames(losing), count: losing.length })}</p>}
          </section>
        )}
        {problems === null && (
          <p className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground">
            <Loader variant="dots" size={14} />
            {t("statusChecking")}
          </p>
        )}
        {problems && problems.length > 0 && (
          <section className="rounded-xl border border-signal/30 bg-signal/[0.06] p-1.5">
            <h3 className="px-2 pb-1 pt-1 text-[12px] font-medium text-signal">{t("problemsTitle")}</h3>
            <ul className="flex flex-col">
              {problems.map((problem, i) => {
                const box = board?.problemBox(problem);
                return (
                  <li key={i} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-[13px] text-foreground">
                    <span className="size-1.5 shrink-0 rounded-full bg-signal" aria-hidden />
                    <span className="min-w-0 flex-1">{t(`problems.${problem.code}`)}</span>
                    {box && (
                      <button
                        type="button"
                        className="shrink-0 rounded-md px-2 py-1 text-[12.5px] font-medium text-foreground outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60"
                        onClick={() => {
                          board?.show(box);
                          onClose();
                        }}
                      >
                        {t("show")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {conflict !== null && (
          <section className="rounded-xl border border-border p-3.5">
            <p className="text-[13px] font-medium text-foreground">{t("conflictTitle")}</p>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">{t("conflictNote")}</p>
          </section>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 px-6 pb-6 pt-5">
        <AnimatePresence>
          {failed && (
            <motion.p initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="me-auto text-[12.5px] text-destructive">
              {t("publishFailed")}
            </motion.p>
          )}
        </AnimatePresence>
        {conflict !== null ? (
          <>
            <Button variant="secondary" size="md" className="h-9 px-4 text-[13px]" onClick={() => void loadTheirs().then(onClose)}>
              {t("loadTheirs")}
            </Button>
            <Button size="md" className="h-9 min-w-[120px] px-4 text-[13px]" disabled={publishing || blocked} onClick={() => void go(true)}>
              {publishing ? <Loader variant="dots" size={14} /> : t("publishMine")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" size="md" className="h-9 px-4 text-[13px]" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button size="md" className="h-9 min-w-[104px] px-4 text-[13px]" disabled={publishing || blocked} onClick={() => void go()}>
              {publishing ? <Loader variant="dots" size={14} /> : t("publishNow")}
            </Button>
          </>
        )}
      </div>
    </motion.div>
  );
}

function Done({ onClose, onLeave }: { onClose: () => void; onLeave: () => void }) {
  const t = useTranslations("editor");
  const { office } = useOffice();
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={{ opacity: 0, scale: reduce ? 1 : 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.22, ease: EASE_OUT }}
      className="flex flex-col items-center px-6 pb-6 pt-9 text-center"
    >
      <motion.span
        initial={reduce ? false : { scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 22, delay: 0.04 }}
        className="flex size-12 items-center justify-center rounded-full bg-foreground text-background"
      >
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.32, delay: 0.16, ease: EASE_OUT }} />
        </svg>
      </motion.span>
      <h2 className="mt-4 text-[17px] font-semibold tracking-tight text-foreground">{t("publishedTitle")}</h2>
      <p className="mt-1 max-w-[300px] text-[13px] leading-5 text-muted-foreground">{t("publishedNote", { office: office.name })}</p>
      <div className="mt-6 flex w-full gap-2">
        <Button variant="secondary" size="md" className="h-9 flex-1 text-[13px]" onClick={onClose}>
          {t("keepEditing")}
        </Button>
        <Button size="md" className="h-9 flex-1 text-[13px]" onClick={onLeave}>
          {t("back")}
        </Button>
      </div>
    </motion.div>
  );
}

// ---------- leaving, and the keys ----------

/** Leaving with changes not yet published: they're kept, but say so. */
export function LeaveDialog({ open, onStay, onLeave }: { open: boolean; onStay: () => void; onLeave: () => void }) {
  const t = useTranslations("editor");
  return (
    <Modal open={open} onClose={onStay} label={t("leaveTitle")} closeLabel={t("close")} className="sm:max-w-[400px]">
      <div className="px-6 pb-2 pt-6 pe-14">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{t("leaveTitle")}</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{t("leaveNote")}</p>
      </div>
      <div className="flex justify-end gap-2 px-6 pb-6 pt-4">
        <Button variant="secondary" size="md" className="h-9 px-4 text-[13px]" onClick={onStay}>
          {t("keepEditing")}
        </Button>
        <Button size="md" className="h-9 px-4 text-[13px]" onClick={onLeave}>
          {t("leave")}
        </Button>
      </div>
    </Modal>
  );
}

const SHORTCUTS: Array<{ key: ShortcutKey; keys: string[] }> = [
  { key: "select", keys: ["Click"] },
  { key: "selectMore", keys: ["Shift", "Click"] },
  { key: "selectArea", keys: ["Shift", "Drag"] },
  { key: "move", keys: ["←", "→", "↑", "↓"] },
  { key: "moveFar", keys: ["Shift", "↑"] },
  { key: "duplicate", keys: ["Ctrl", "D"] },
  { key: "delete", keys: ["Del"] },
  { key: "undo", keys: ["Ctrl", "Z"] },
  { key: "redo", keys: ["Ctrl", "Shift", "Z"] },
  { key: "pan", keys: ["Space", "Drag"] },
  { key: "zoom", keys: ["Ctrl", "Scroll"] },
  { key: "fit", keys: ["Shift", "1"] },
  { key: "stop", keys: ["Esc"] },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("editor");
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <Modal open={open} onClose={onClose} label={t("shortcuts")} closeLabel={t("close")} className="sm:max-w-[420px]">
      <div className="px-6 pb-3 pt-6 pe-14">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{t("shortcuts")}</h2>
      </div>
      <ul className="px-6 pb-6">
        {SHORTCUTS.map(({ key, keys }) => (
          <li key={key} className="flex h-9 items-center justify-between gap-4 border-b border-border text-[13px] text-foreground last:border-0">
            <span>{t(`keys.${key}`)}</span>
            <Keys keys={keys.map((one) => (mac && one === "Ctrl" ? "⌘" : KEY_WORDS[one] ? t(`keys.${KEY_WORDS[one]}`) : one))} />
          </li>
        ))}
      </ul>
    </Modal>
  );
}

