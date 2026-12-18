"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Desk, DoorOpen, LayoutGrid, Search, Sofa } from "web-shared/components/ui/icons";
import { TILE } from "shared-protocol/shell";
import { cn } from "web-shared/lib/utils";
import { useOffice } from "@/components/app/OfficeShell";
import { IconButton } from "@/components/ui/IconButton";
import { EASE_OUT } from "@/lib/ease";
import {
  AREA_PRESETS,
  CATALOG_BY_ID,
  DESK_CARPET,
  DESK_CHAIR,
  DESK_GROUPS,
  DESK_WOODS,
  deskFrame,
  frameSize,
  groupOffsets,
  isDesk,
  ROOM_PRESETS,
  SHELVES,
  SHELF_ITEMS,
  type DeskGroup,
  type DeskWood,
  type Shelf,
} from "@/lib/editor/model";
import { startPlacing, stopPlacing, useEditor, type Placing } from "@/lib/editor/store";
import { ScenePicture, Thing, thingFit } from "./Sprite";

type Tab = "rooms" | "areas" | "desks" | "furniture";
const TABS: Array<{ key: Tab; icon: ReactNode }> = [
  { key: "rooms", icon: <DoorOpen /> },
  { key: "areas", icon: <LayoutGrid /> },
  { key: "desks", icon: <Desk /> },
  { key: "furniture", icon: <Sofa /> },
];
const FURNITURE: readonly Shelf[] = SHELVES;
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
 * be put on the floor, by kind, each with what's in it. Picking one puts it
 * under the pointer, to click down on the map; picking it again (or Esc)
 * lets it go.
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
      className="relative z-20 flex h-full shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card"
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
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4 pt-1 [scrollbar-gutter:stable]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: EASE_OUT }}
          >
            {tab === "rooms" && <Rooms />}
            {tab === "areas" && <Areas />}
            {tab === "desks" && <Desks />}
            {tab === "furniture" && <Things shelves={FURNITURE} />}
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
              "relative flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-[9px] text-[11.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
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

/** The box a card's picture sits in, inside its padding. */
const PICTURE: [number, number] = [116, 84];

/**
 * One thing to pick, as a card: its picture on a quiet panel, then its name
 * and what's in it.
 */
function Card({ active, onClick, picture, title, note }: { active: boolean; onClick: () => void; picture: ReactNode; title: string; note?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="group flex min-w-0 flex-col rounded-xl p-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <span
        className={cn(
          "relative flex h-[100px] w-full items-center justify-center overflow-hidden rounded-[10px] bg-muted/70 transition-[background-color,box-shadow] duration-150",
          active ? "bg-muted shadow-[inset_0_0_0_1.5px_var(--ui-foreground)]" : "group-hover:bg-muted",
        )}
      >
        <span className="transition-transform duration-200 ease-out group-hover:-translate-y-0.5">{picture}</span>
      </span>
      <span className="block truncate px-1 pt-2 text-[13px] leading-tight text-foreground">{title}</span>
      {note && <span className="line-clamp-2 block px-1 pb-1 pt-0.5 text-[12px] leading-tight text-muted-foreground">{note}</span>}
    </button>
  );
}

function Cards({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-1 gap-y-2">{children}</div>;
}

/** Walled rooms, joined onto the office, each with what's in it. */
function Rooms() {
  const t = useTranslations("editor");
  const placing = useEditor((s) => s.placing);
  const previews = useEditor((s) => s.previews);
  return (
    <Cards>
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
            note={t(`presetNotes.${preset.key}`)}
            picture={
              <AnimatePresence initial={false} mode="popLayout">
                {src ? (
                  <motion.img
                    key="room"
                    src={src}
                    alt=""
                    draggable={false}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.25, ease: EASE_OUT }}
                    style={{ maxWidth: PICTURE[0], maxHeight: PICTURE[1] }}
                    className="block object-contain drop-shadow-[0_1px_1.5px_rgb(0_0_0/0.14)]"
                  />
                ) : (
                  <motion.span key="wait" exit={{ opacity: 0 }} className="block size-16 rounded-md bg-foreground/[0.05]" />
                )}
              </AnimatePresence>
            }
          />
        );
      })}
    </Cards>
  );
}

/** Furnished corners, put down inside a room: desks on a carpet, a table, somewhere to sit. */
function Areas() {
  const t = useTranslations("editor");
  const placing = useEditor((s) => s.placing);
  return (
    <Cards>
      {AREA_PRESETS.map((preset) => {
        const mine: Placing = { kind: "area", preset: preset.key };
        const active = samePlacing(placing, mine);
        const frames = preset.items.flatMap(([item, x, y]) =>
          isDesk(item)
            ? [
                { frame: deskFrame("maple"), x, y },
                { frame: DESK_CHAIR.frame, x: x + DESK_CHAIR.x, y: y + DESK_CHAIR.y },
              ]
            : [{ frame: item, x, y }],
        );
        const [w, h] = preset.size;
        return (
          <Card
            key={preset.key}
            active={active}
            onClick={() => toggle(active, mine)}
            title={t(`areas.${preset.key}`)}
            note={t(`areaNotes.${preset.key}`)}
            picture={<ScenePicture frames={frames} size={[w * 32, h * 32]} floor={preset.carpet} box={PICTURE} className="rounded-[3px] shadow-[0_1px_2px_rgb(0_0_0/0.12)]" />}
          />
        );
      })}
    </Cards>
  );
}

const WOOD_COLORS: Record<DeskWood, string> = { maple: "#d9b27c", oak: "#a87a4d", beech: "#e3c49a", white: "#f1efe9" };

/** A group of desks' size in pixels, its chairs in. */
function groupSize(group: DeskGroup): [number, number] {
  const frames = groupFrames("maple", group);
  return [Math.max(...frames.map((f) => f.x + frameSize(f.frame)[0])), Math.max(...frames.map((f) => f.y + frameSize(f.frame)[1]))];
}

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
      <Cards>
        {DESK_GROUPS.map(({ key, cols, rows }) => {
          const mine: Placing = { kind: "desks", wood, group: key };
          const active = placing?.kind === "desks" && placing.group === key;
          // On the carpet desks have on Campus: a tile of it either side and below, as an area of desks has.
          const [w, h] = groupSize(key);
          const size: [number, number] = [(Math.ceil(w / TILE) + 2) * TILE, (Math.ceil(h / TILE) + 1) * TILE];
          const frames = groupFrames(wood, key).map((one) => ({ ...one, x: one.x + TILE }));
          return (
            <Card
              key={key}
              active={active}
              onClick={() => toggle(active, mine)}
              title={t(`groups.${key}`)}
              note={t("groupCount", { count: cols * rows })}
              picture={<ScenePicture frames={frames} size={size} floor={DESK_CARPET} box={key === "one" ? [88, 72] : PICTURE} className="rounded-[3px] shadow-[0_1px_2px_rgb(0_0_0/0.12)]" />}
            />
          );
        })}
      </Cards>
      <div className="px-2 pt-1">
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
    <div className="mx-2 mt-5 rounded-xl border border-border p-3">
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

/**
 * Furniture, every kind of it in view: a search over it all, each kind to
 * show on its own, and otherwise all of them, under their names.
 */
function Things({ shelves }: { shelves: readonly Shelf[] }) {
  const t = useTranslations("editor");
  const name = useItemName();
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState<Shelf | "all">("all");
  const q = query.trim().toLowerCase();
  const reduce = useReducedMotion();
  const matches = (id: string) => !q || name(id).toLowerCase().includes(q);
  // Searching looks through everything; otherwise the kind picked, or each kind under its name.
  const groups = q
    ? [{ key: "found", title: undefined, items: [...new Set(shelves.flatMap((one) => SHELF_ITEMS[one]))].filter(matches) }]
    : shelves.filter((one) => shelf === "all" || one === shelf).map((one) => ({ key: one, title: shelf === "all" ? t(`shelves.${one}`) : undefined, items: SHELF_ITEMS[one] }));
  const empty = groups.every((group) => !group.items.length);
  return (
    <>
      <div className="px-1">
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
        {!q && (
          <div className="mb-1 flex flex-wrap gap-1">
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
      </div>
      {empty && <p className="px-2 py-8 text-center text-[13px] text-muted-foreground">{t("noResults", { query })}</p>}
      {groups.map(
        (group) =>
          group.items.length > 0 && (
            <section key={group.key} className="pb-2">
              {group.title && <h2 className="px-2 pb-1 pt-3 text-[12px] font-medium text-muted-foreground">{group.title}</h2>}
              <ThingGrid items={group.items} />
            </section>
          ),
      )}
    </>
  );
}

/** Columns of the furniture grid, and the room a picture has in one, two or all three of them. */
const THING_WIDTHS: [number, number, number] = [76, 164, 256];
const THING_HEIGHT = 92;

function ThingGrid({ items }: { items: string[] }) {
  const name = useItemName();
  const placing = useEditor((s) => s.placing);
  return (
    <div className="grid grid-flow-dense grid-cols-3 gap-x-1 gap-y-2">
      {items.map((id) => {
        const mine: Placing = { kind: "item", item: id };
        const active = samePlacing(placing, mine);
        const { scale, span } = thingFit(id, THING_WIDTHS, THING_HEIGHT);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            title={name(id)}
            onClick={() => toggle(active, mine)}
            style={{ gridColumn: `span ${span}` }}
            className="group flex min-w-0 flex-col rounded-xl p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span
              className={cn(
                "flex h-[106px] w-full items-center justify-center rounded-[10px] bg-muted/70 transition-[background-color,box-shadow] duration-150",
                active ? "bg-muted shadow-[inset_0_0_0_1.5px_var(--ui-foreground)]" : "group-hover:bg-muted",
              )}
            >
              <Thing id={id} scale={scale} className="drop-shadow-[0_1px_1px_rgb(0_0_0/0.12)] transition-transform duration-200 ease-out group-hover:-translate-y-0.5" />
            </span>
            <span className="line-clamp-2 w-full px-0.5 pt-1.5 text-center text-[11.5px] leading-tight text-foreground">{name(id)}</span>
          </button>
        );
      })}
    </div>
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
