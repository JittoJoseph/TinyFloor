"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { OfficeLayout } from "shared-protocol/layout";
import type { RoomKind } from "shared-protocol/plan";
import { ChevronDown, Copy, Swap, Trash2 } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { IconButton } from "@/components/ui/IconButton";
import { Menu, MenuItem, useCloseMenu } from "@/components/ui/Menu";
import type { BoardView } from "@/lib/editor/board";
import {
  carpetRect,
  deleteCarpet,
  setCarpetFloor,
  deleteItems,
  deleteRoom,
  deskKey,
  DESK_WOODS,
  duplicateItems,
  FLOOR_ORDER,
  hidePiece,
  isDesk,
  MEETING,
  roomOf,
  setDeskWood,
  setRoom,
  swapItems,
  swapPiece,
  swapsFor,
  woodOf,
  type DeskWood,
} from "@/lib/editor/model";
import { change, notify, useEditor } from "@/lib/editor/store";
import { useItemName } from "./Library";
import { FloorTile, Sprite } from "./Sprite";

const ROOM_KINDS: RoomKind[] = ["meeting", "kitchen", "lounge", "library", "quiet"];
const WOOD_COLORS: Record<DeskWood, string> = { maple: "#d9b27c", oak: "#a87a4d", beech: "#e3c49a", white: "#f1efe9" };

/** What can be done to what's selected, floating over it (under it when there's no room above). */
export function SelectionBar({ view, area }: { view: BoardView; area: { w: number; h: number; left: number; right: number } }) {
  const selection = useEditor((s) => s.selection);
  const box = view.selection;
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const watcher = new ResizeObserver(() => setSize({ w: element.offsetWidth, h: element.offsetHeight }));
    watcher.observe(element);
    return () => watcher.disconnect();
  });
  let left = 0;
  let top = 0;
  let below = false;
  if (box) {
    const lo = area.left + 8;
    left = Math.min(Math.max(lo, box.x + box.w / 2 - size.w / 2), Math.max(lo, area.w - area.right - size.w - 8));
    top = box.y - size.h - 12;
    if (top < 72) {
      top = Math.min(box.y + box.h + 12, area.h - size.h - 64);
      below = true;
    }
  }
  const key = selection ? JSON.stringify(selection) : "none";
  return (
    <AnimatePresence>
      {box && selection && (
        <motion.div
          key={key}
          ref={ref}
          role="toolbar"
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: below ? -6 : 6 }}
          animate={{ opacity: size.w ? 1 : 0, scale: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, transition: { duration: 0.1 } }}
          transition={{ type: "spring", stiffness: 520, damping: 34, mass: 0.7 }}
          style={{ left, top, transformOrigin: below ? "top center" : "bottom center" }}
          className="ink absolute z-10 flex h-11 items-center gap-0.5 rounded-xl bg-popover px-1.5 text-foreground shadow-[0_10px_30px_-10px_rgb(0_0_0/0.45)]"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Body />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Body() {
  const t = useTranslations("editor");
  const name = useItemName();
  const selection = useEditor((s) => s.selection);
  const layout = useEditor((s) => s.layout);
  const claims = useEditor((s) => s.claims);
  const pieces = useEditor((s) => s.built?.pieces);
  if (!selection || !layout) return null;

  if (selection.kind === "room") {
    const room = roomOf(layout, selection.id);
    if (!room) return null;
    const main = room.id === layout.plan.main;
    const kept = main || room.id === MEETING;
    const [x0, y0, x1, y1] = room.rect;
    const title = main ? t("mainRoom") : room.id === MEETING ? t("meetingRoom") : t(`kinds.${room.kind}`);
    return (
      <>
        <Title>{title}</Title>
        <span className="pe-2 text-[12px] tabular-nums text-muted-foreground">
          {x1 - x0 + 1} × {y1 - y0 + 1}
        </span>
        <Divider />
        <FloorMenu floor={room.floor} onPick={(floor) => change(setRoom(layout, room.id, { floor }))} />
        {!kept && (
          <Menu
            side="bottom"
            align="start"
            width={184}
            trigger={
              <Pick label={t("type")}>
                {t("type")}
              </Pick>
            }
          >
            {ROOM_KINDS.map((kind) => (
              <MenuItem key={kind} checked={room.kind === kind} onSelect={() => change(setRoom(layout, room.id, { kind }))}>
                {t(`kinds.${kind}`)}
              </MenuItem>
            ))}
          </Menu>
        )}
        {!kept && (
          <>
            <Divider />
            <IconButton
              label={t("delete")}
              icon={<Trash2 />}
              size="sm"
              onClick={() => {
                change(deleteRoom(layout, room.id), null);
                notify(t("roomDeleted", { room: title }), true);
              }}
            />
          </>
        )}
      </>
    );
  }

  if (selection.kind === "carpet") {
    const room = roomOf(layout, selection.room);
    const rect = room && carpetRect(room, selection.index);
    const floor = room?.carpets?.[selection.index]?.[4];
    if (!room || !rect || !floor) return null;
    return (
      <>
        <Title>{t("carpet")}</Title>
        <span className="pe-2 text-[12px] tabular-nums text-muted-foreground">
          {rect[2] - rect[0] + 1} × {rect[3] - rect[1] + 1}
        </span>
        <Divider />
        <FloorMenu floor={floor} onPick={(one) => change(setCarpetFloor(layout, room.id, selection.index, one))} />
        <Divider />
        <IconButton label={t("remove")} icon={<Trash2 />} size="sm" onClick={() => change(deleteCarpet(layout, room.id, selection.index), null)} />
      </>
    );
  }

  if (selection.kind === "piece") {
    const piece = pieces?.find((one) => one.key === selection.key);
    const swaps = piece ? swapsFor(piece.frame) : [];
    return (
      <>
        <Title>{piece ? name(piece.frame) : t("byOffice")}</Title>
        {swaps.length > 1 && piece && (
          <>
            <Divider />
            <SwapMenu current={piece.frame} options={swaps} onPick={(item) => change(swapPiece(layout, selection.key, item))} />
          </>
        )}
        <Divider />
        <IconButton label={t("remove")} icon={<Trash2 />} size="sm" onClick={() => change(hidePiece(layout, selection.key), null)} />
      </>
    );
  }

  const items = layout.items.filter((item) => selection.ids.includes(item.id));
  if (!items.length) return null;
  const allDesks = items.every((item) => isDesk(item.item));
  const sameThing = items.every((item) => item.item === items[0].item);
  const owner = items.length === 1 && allDesks ? claims.find((claim) => claim.desk === deskKey(items[0].id))?.name : undefined;
  const title =
    items.length > 1 ? (allDesks ? t("desks", { count: items.length }) : t("selected", { count: items.length })) : allDesks ? (owner ? t("deskOf", { name: owner }) : t("desk")) : name(items[0].item);
  const ids = items.map((item) => item.id);
  const swaps = !allDesks && sameThing ? swapsFor(items[0].item) : [];
  const remove = (next: OfficeLayout) => {
    change(next, null);
    if (items.length > 1) notify(t("itemsDeleted", { count: items.length }), true);
  };
  return (
    <>
      <Title>{title}</Title>
      {allDesks && (
        <>
          <Divider />
          <div className="flex items-center gap-1.5 px-1.5" role="radiogroup" aria-label={t("wood")}>
            {DESK_WOODS.map((one) => (
              <FloorSwatch
                key={one}
                small
                color={WOOD_COLORS[one]}
                active={items.every((item) => woodOf(item.item) === one)}
                label={t(`woods.${one}`)}
                onPick={() => change(setDeskWood(layout, ids, one))}
              />
            ))}
          </div>
        </>
      )}
      {swaps.length > 1 && (
        <>
          <Divider />
          <SwapMenu current={items[0].item} options={swaps} onPick={(item) => change(swapItems(layout, ids, item))} />
        </>
      )}
      <Divider />
      <IconButton
        label={t("duplicate")}
        icon={<Copy />}
        size="sm"
        onClick={() => {
          const copied = duplicateItems(layout, ids);
          change(copied.layout, { kind: "items", ids: copied.ids });
        }}
      />
      <IconButton label={t("delete")} icon={<Trash2 />} size="sm" onClick={() => remove(deleteItems(layout, ids))} />
    </>
  );
}

function Title({ children }: { children: ReactNode }) {
  return <span className="max-w-[200px] truncate px-2 text-[13px] font-medium">{children}</span>;
}

function Divider() {
  return <span className="mx-1 h-5 w-px bg-border" aria-hidden />;
}

/** A button in the bar that opens a choice. */
function Pick({ label, children, ...rest }: { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...rest}
      className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:bg-muted"
    >
      {children}
      <ChevronDown className="size-3.5 text-muted-foreground" />
    </button>
  );
}

function FloorSwatch({ color, active, onPick, label, small = false }: { color: string; active: boolean; onPick: () => void; label: string; small?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={label}
      title={label}
      onClick={onPick}
      className={cn(
        "rounded-full border border-black/20 shadow-[inset_0_-2px_0_rgb(0_0_0/0.1)] outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring/60",
        small ? "size-5" : "size-7",
        active && "ring-2 ring-foreground ring-offset-2 ring-offset-popover",
      )}
      style={{ background: color }}
    />
  );
}

/** A floor, picked from the floors as they're laid, each under its name. */
function FloorMenu({ floor, onPick }: { floor: string; onPick: (floor: string) => void }) {
  const t = useTranslations("editor");
  const [hover, setHover] = useState<string | null>(null);
  return (
    <Menu
      side="bottom"
      align="start"
      width={232}
      trigger={
        <Pick label={t("floor")}>
          <FloorTile floor={floor} tile={8} className="size-4 rounded-[5px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.18)]" />
          {t(`floors.${floor}` as never)}
        </Pick>
      }
    >
      <p className="truncate px-2 pb-1 pt-1.5 text-[12px] font-medium text-muted-foreground">{t(`floors.${hover ?? floor}` as never)}</p>
      <div className="grid grid-cols-4 gap-1.5 p-2 pt-1" role="radiogroup" aria-label={t("floor")} onPointerLeave={() => setHover(null)}>
        {FLOOR_ORDER.map((one) => (
          <button
            key={one}
            type="button"
            role="radio"
            aria-checked={floor === one}
            aria-label={t(`floors.${one}` as never)}
            onClick={() => onPick(one)}
            onPointerEnter={() => setHover(one)}
            onFocus={() => setHover(one)}
            className={cn(
              "rounded-lg outline-none ring-offset-2 ring-offset-popover transition-[box-shadow,transform] duration-150 hover:scale-[1.04] focus-visible:ring-2 focus-visible:ring-ring/60",
              floor === one && "ring-2 ring-foreground",
            )}
          >
            <FloorTile floor={one} tile={16} className="aspect-square w-full rounded-lg shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)]" />
          </button>
        ))}
      </div>
    </Menu>
  );
}

/** Something swapped for another like it, picked from their pictures. */
function SwapMenu({ current, options, onPick }: { current: string; options: string[]; onPick: (item: string) => void }) {
  const t = useTranslations("editor");
  return (
    <Menu
      side="bottom"
      align="start"
      width={264}
      trigger={
        <Pick label={t("swap")}>
          <Swap className="size-4" />
          {t("swap")}
        </Pick>
      }
    >
      <SwapGrid current={current} options={options} onPick={onPick} />
    </Menu>
  );
}

function SwapGrid({ current, options, onPick }: { current: string; options: string[]; onPick: (item: string) => void }) {
  const name = useItemName();
  const close = useCloseMenu();
  return (
    <div className="grid max-h-[288px] grid-cols-4 gap-1 overflow-y-auto p-1.5">
      {options.map((id) => (
        <button
          key={id}
          type="button"
          title={name(id)}
          aria-label={name(id)}
          aria-pressed={id === current}
          onClick={() => {
            onPick(id);
            close();
          }}
          className={cn(
            "flex aspect-square items-center justify-center rounded-lg outline-none transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/60",
            id === current ? "bg-muted shadow-[inset_0_0_0_1.5px_var(--ui-foreground)]" : "hover:bg-muted",
          )}
        >
          <Sprite size={44} frames={[{ frame: id }]} />
        </button>
      ))}
    </div>
  );
}
