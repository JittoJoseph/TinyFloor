"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Desk, DoorOpen, Search, Sofa, Tree } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { useOffice } from "@/components/app/OfficeShell";
import { IconButton } from "@/components/ui/IconButton";
import { EASE_OUT } from "@/lib/ease";
import {
  CATALOG_BY_ID,
  DESK_CHAIR,
  DESK_GROUPS,
  DESK_WOODS,
  deskFrame,
  groupOffsets,
  isDesk,
  ROOM_PRESETS,
  SHELF_ITEMS,
  type DeskGroup,
  type DeskWood,
  type Shelf,
} from "@/lib/editor/model";
import { startPlacing, stopPlacing, useEditor, type Placing } from "@/lib/editor/store";
import { Sprite } from "./Sprite";

type Tab = "rooms" | "desks" | "furniture" | "outdoors";
const TABS: Array<{ key: Tab; icon: ReactNode }> = [
  { key: "rooms", icon: <DoorOpen /> },
  { key: "desks", icon: <Desk /> },
  { key: "furniture", icon: <Sofa /> },
  { key: "outdoors", icon: <Tree /> },
];
const FURNITURE: Shelf[] = ["tables", "seating", "storage", "plants", "decor", "kitchen", "tech"];
export const PANEL_WIDTH = 304;
const SPRING = { type: "spring", stiffness: 520, damping: 40 } as const;

const samePlacing = (a: Placing, b: Placing) => JSON.stringify(a) === JSON.stringify(b);
const toggle = (active: boolean, placing: Placing) => (active ? stopPlacing() : startPlacing(placing));

export function useItemName() {
  const t = useTranslations("editor.items");
  return (id: string) => (t.has(id as never) ? t(id as never) : (CATALOG_BY_ID.get(id)?.name ?? id));
}

/**
 * The panel down the left: the office's name and the way back, and what can
 * be put on the floor, by kind. Picking one puts it under the pointer, to
 * click down on the map; picking it again (or Esc) lets it go.
 */
export function Library({ onBack }: { onBack: () => void }) {
  const t = useTranslations("editor");
  const { office } = useOffice();
  const [tab, setTab] = useState<Tab>("rooms");
  const reduce = useReducedMotion();

  return (
    <motion.aside
      initial={reduce ? { opacity: 0 } : { opacity: 0, x: -16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, ease: EASE_OUT }}
      style={{ width: PANEL_WIDTH }}
      className="absolute bottom-3 start-3 top-3 z-20 flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--ui-shadow)]"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <header className="flex h-14 shrink-0 items-center gap-1.5 ps-2 pe-3">
        <IconButton label={t("back")} icon={<ArrowLeft />} onClick={onBack} side="bottom" size="sm" />
        <div className="min-w-0 flex-1 ps-0.5">
          <h1 className="truncate text-[14px] font-medium leading-tight text-foreground">{t("title")}</h1>
          <p className="truncate text-[12px] leading-tight text-muted-foreground">{office.name}</p>
        </div>
      </header>
      <Tabs tab={tab} onTab={setTab} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-1 [scrollbar-gutter:stable]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: EASE_OUT }}
          >
            {tab === "rooms" && <Rooms />}
            {tab === "desks" && <Desks />}
            {tab === "furniture" && <Things shelves={FURNITURE} />}
            {tab === "outdoors" && <Things shelves={["outside"]} />}
          </motion.div>
        </AnimatePresence>
      </div>
      <Usage />
    </motion.aside>
  );
}

function Tabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const t = useTranslations("editor");
  const reduce = useReducedMotion();
  return (
    <div className="mx-3 mb-2 grid shrink-0 grid-cols-4 gap-0.5 rounded-xl bg-muted p-1" role="tablist" aria-label={t("title")}>
      {TABS.map(({ key, icon }) => {
        const active = tab === key;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onTab(key)}
            className={cn(
              "relative flex h-[52px] min-w-0 flex-col items-center justify-center gap-1 rounded-[9px] text-[11.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId="editor-tab"
                className="absolute inset-0 rounded-[9px] bg-card shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_1px_var(--ui-border)]"
                transition={reduce ? { duration: 0 } : SPRING}
              />
            )}
            <span className="relative [&_svg]:size-[18px]">{icon}</span>
            <span className="relative max-w-full truncate px-1 leading-none">{t(`tabs.${key}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

function Lead({ children }: { children: ReactNode }) {
  return <p className="px-1 pb-3 pt-1 text-[12.5px] leading-snug text-muted-foreground">{children}</p>;
}

/** A card to pick something by: its picture over its name. */
function Card({
  active,
  onClick,
  picture,
  title,
  meta,
  className,
  wide = false,
}: {
  active: boolean;
  onClick: () => void;
  picture: ReactNode;
  title: string;
  meta?: string;
  className?: string;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "group flex min-w-0 rounded-xl p-1.5 text-start outline-none transition-[background-color,box-shadow,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.98]",
        wide ? "items-center gap-3" : "flex-col gap-1.5",
        active ? "bg-muted shadow-[inset_0_0_0_1.5px_var(--ui-foreground)]" : "hover:bg-muted",
        className,
      )}
    >
      <span
        className={cn(
          "relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[color-mix(in_oklab,var(--ui-muted)_70%,var(--ui-background))] transition-transform duration-200 group-hover:scale-[1.015]",
          wide ? "h-16 w-[104px]" : "aspect-[4/3] w-full",
        )}
      >
        {picture}
      </span>
      <span className={cn("min-w-0", !wide && "px-0.5 pb-0.5")}>
        <span className="block truncate text-[12.5px] leading-tight text-foreground">{title}</span>
        {meta && <span className="mt-0.5 block truncate text-[11.5px] tabular-nums leading-tight text-muted-foreground">{meta}</span>}
      </span>
    </button>
  );
}

function Rooms() {
  const t = useTranslations("editor");
  const placing = useEditor((s) => s.placing);
  const previews = useEditor((s) => s.previews);
  return (
    <>
      <Lead>{t("roomsNote")}</Lead>
      <div className="grid grid-cols-2 gap-1">
        {ROOM_PRESETS.map((preset) => {
          const mine: Placing = { kind: "room", preset: preset.key };
          const active = samePlacing(placing, mine);
          const src = previews[preset.key];
          return (
            <Card
              key={preset.key}
              active={active}
              onClick={() => toggle(active, mine)}
              title={t(`presets.${preset.key}`)}
              meta={`${preset.size[0] + 1} × ${preset.size[1] + 1}`}
              picture={
                <AnimatePresence initial={false}>
                  {src ? (
                    <motion.img
                      key="room"
                      src={src}
                      alt=""
                      draggable={false}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.25, ease: EASE_OUT }}
                      className="absolute inset-2 size-[calc(100%-1rem)] object-contain drop-shadow-[0_1px_1px_rgb(0_0_0/0.12)]"
                    />
                  ) : (
                    <motion.span key="wait" exit={{ opacity: 0 }} className="absolute inset-3 animate-pulse rounded-md bg-foreground/[0.05]" />
                  )}
                </AnimatePresence>
              }
            />
          );
        })}
      </div>
    </>
  );
}

const WOOD_COLORS: Record<DeskWood, string> = { maple: "#d9b27c", oak: "#a87a4d", beech: "#e3c49a", white: "#f1efe9" };

function groupFrames(wood: DeskWood, group: DeskGroup) {
  return groupOffsets(group).flatMap(([x, y]) => [
    { frame: deskFrame(wood), x, y },
    { frame: DESK_CHAIR.frame, x: x + DESK_CHAIR.x, y: y + DESK_CHAIR.y },
  ]);
}

function Desks() {
  const t = useTranslations("editor");
  const placing = useEditor((s) => s.placing);
  const [wood, setWood] = useState<DeskWood>(placing?.kind === "desks" ? placing.wood : "maple");
  const pickWood = (one: DeskWood) => {
    setWood(one);
    // Already putting desks down: they come in the new wood.
    if (placing?.kind === "desks") startPlacing({ ...placing, wood: one });
  };
  return (
    <>
      <Lead>{t("desksNote")}</Lead>
      <div className="flex flex-col gap-1">
        {DESK_GROUPS.map(({ key, cols, rows }) => {
          const mine: Placing = { kind: "desks", wood, group: key };
          const active = placing?.kind === "desks" && placing.group === key;
          return (
            <Card
              key={key}
              wide
              active={active}
              onClick={() => toggle(active, mine)}
              title={t(`groups.${key}`)}
              meta={t("groupCount", { count: cols * rows })}
              picture={<Sprite size={key === "one" ? 52 : 88} frames={groupFrames(wood, key)} />}
            />
          );
        })}
      </div>
      <div className="mt-4 px-1">
        <p className="text-[12px] font-medium text-muted-foreground">{t("wood")}</p>
        <div className="mt-2 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={t("wood")}>
          {DESK_WOODS.map((one) => (
            <button
              key={one}
              type="button"
              role="radio"
              aria-checked={wood === one}
              onClick={() => pickWood(one)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg py-2 text-[11.5px] outline-none transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/60",
                wood === one ? "bg-muted text-foreground shadow-[inset_0_0_0_1.5px_var(--ui-foreground)]" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <span className="size-5 rounded-full border border-black/15 shadow-[inset_0_-2px_0_rgb(0_0_0/0.08)]" style={{ background: WOOD_COLORS[one] }} />
              {t(`woods.${one}`)}
            </button>
          ))}
        </div>
      </div>
      <Capacity />
    </>
  );
}

/** Desks against the people in the office: whether everyone has one. */
function Capacity() {
  const t = useTranslations("editor");
  const layout = useEditor((s) => s.layout);
  const { overview } = useOffice();
  const desks = layout ? layout.items.filter((item) => isDesk(item.item)).length : 0;
  const people = Math.max(1, overview.members.length);
  const short = Math.max(0, people - desks);
  const reduce = useReducedMotion();
  if (!layout) return null;
  return (
    <div className="mx-1 mt-5 rounded-xl border border-border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12.5px] text-foreground">{t("tabs.desks")}</p>
        <p className="text-[12px] tabular-nums text-muted-foreground">{t("deskCount", { desks, people })}</p>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <motion.div
          className={cn("h-full rounded-full", short ? "bg-signal" : "bg-foreground")}
          initial={false}
          animate={{ width: `${Math.min(100, (desks / people) * 100)}%` }}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 32 }}
        />
      </div>
      <p className={cn("mt-2 text-[12px]", short ? "text-signal" : "text-muted-foreground")}>{short ? t("deskShort", { count: short }) : t("deskEnough")}</p>
    </div>
  );
}

function Things({ shelves }: { shelves: Shelf[] }) {
  const t = useTranslations("editor");
  const name = useItemName();
  const placing = useEditor((s) => s.placing);
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState<Shelf | "all">("all");
  const q = query.trim().toLowerCase();
  const shown = shelves.filter((one) => shelf === "all" || one === shelf || !!q);
  const items = [...new Set(shown.flatMap((one) => SHELF_ITEMS[one]))].filter((id) => !q || name(id).toLowerCase().includes(q));
  const reduce = useReducedMotion();
  return (
    <>
      <label className="relative mb-2 block">
        <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && (query ? setQuery("") : event.currentTarget.blur())}
          placeholder={t("search")}
          className="h-9 w-full rounded-lg border border-border bg-background ps-8 pe-3 text-[13px] text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground focus:border-foreground/35 focus:ring-4 focus:ring-foreground/[0.06]"
        />
      </label>
      {shelves.length > 1 && !q && (
        <div className="-mx-3 mb-2 flex gap-1 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
          {(["all", ...shelves] as const).map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={shelf === one}
              onClick={() => setShelf(one)}
              className={cn(
                "relative h-7 shrink-0 rounded-full px-2.5 text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
                shelf === one ? "text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {shelf === one && <motion.span layoutId="editor-shelf" className="absolute inset-0 rounded-full bg-foreground" transition={reduce ? { duration: 0 } : SPRING} />}
              <span className="relative">{one === "all" ? t("all") : t(`shelves.${one}`)}</span>
            </button>
          ))}
        </div>
      )}
      {!items.length && <p className="px-1 py-8 text-center text-[13px] text-muted-foreground">{t("noResults", { query })}</p>}
      <div className="grid grid-cols-3 gap-1">
        {items.map((id) => {
          const mine: Placing = { kind: "item", item: id };
          const active = samePlacing(placing, mine);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              title={name(id)}
              onClick={() => toggle(active, mine)}
              className={cn(
                "group flex min-w-0 flex-col items-center gap-1 rounded-xl p-1.5 outline-none transition-[background-color,box-shadow,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97]",
                active ? "bg-muted shadow-[inset_0_0_0_1.5px_var(--ui-foreground)]" : "hover:bg-muted",
              )}
            >
              <span className="flex aspect-square w-full items-center justify-center rounded-lg bg-[color-mix(in_oklab,var(--ui-muted)_70%,var(--ui-background))]">
                <Sprite size={48} frames={[{ frame: id }]} className="transition-transform duration-200 group-hover:-translate-y-0.5" />
              </span>
              <span className="line-clamp-2 w-full text-center text-[11.5px] leading-tight text-foreground">{name(id)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** How full the office is, once it's getting near what it can hold. */
function Usage() {
  const t = useTranslations("editor");
  const used = useEditor((s) => s.layout?.items.length ?? 0);
  const max = useEditor((s) => s.limits.items);
  if (used < max * 0.85) return null;
  return (
    <p className={cn("shrink-0 border-t border-border px-4 py-2.5 text-[12px] tabular-nums", used >= max ? "text-signal" : "text-muted-foreground")}>
      {t("itemsUsed", { used, max })}
    </p>
  );
}
