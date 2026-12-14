import atlas from "shared-protocol/catalog/atlas.json";
import itemsJson from "shared-protocol/catalog/items.json";
import { planShell, roomAt, type PlanRoom, type Rect, type RoomKind } from "shared-protocol/plan";
import type { LayoutItem, OfficeLayout } from "shared-protocol/layout";
import { isStretchy, naturalCols, STRETCH } from "shared-protocol/frames";

// What the office editor does to a layout (shared-protocol layout.ts), each a
// function from one layout to the next: the editor keeps every one it made,
// so undo is the one before. Nothing here is heavy; working a layout out into
// a floor happens in the editor's worker.

export const TILE = 32;
/** The main meeting room: walking in joins the office's call. Always there. */
export const MEETING = "meeting";

const FRAMES = atlas.frames as unknown as Record<string, [number, number, number, number]>;

export interface CatalogEntry {
  id: string;
  name: string;
  category: string;
  mount?: string;
  cluster?: unknown;
  generated?: unknown;
}
const CATALOG = (itemsJson as unknown as { items: CatalogEntry[] }).items;
export const CATALOG_BY_ID = new Map(CATALOG.map((item) => [item.id, item]));

/** Desks are single desks, one per person, in four woods: the one they're made in shows on the floor. */
export const DESK_WOODS = ["maple", "oak", "beech", "white"] as const;
export type DeskWood = (typeof DESK_WOODS)[number];
export const deskItem = (wood: DeskWood) => `desk-single-${wood}`;
export const isDesk = (item: string) => item.startsWith("desk-single-");
export const woodOf = (item: string): DeskWood => (item.replace("desk-single-", "") as DeskWood) ?? "maple";
/** A desk's frame on the atlas, and its chair's, where the desk puts it. */
export const deskFrame = (wood: DeskWood) => `desks-single-${wood}-1-n4`;
export const DESK_CHAIR = { frame: "chair-black-back", x: 64, y: 64 };
/** The key the floor knows a desk by: whose it is goes with it. */
export const deskKey = (id: string) => `${id}/front-0`;

/** What the panel offers to put down, by shelf. Desks have their own. */
export const SHELVES = ["tables", "seating", "storage", "plants", "decor", "kitchen", "tech", "outside"] as const;
export type Shelf = (typeof SHELVES)[number];
const PLACEABLE = new Set<string>(["tables", "seating", "storage", "plants", "decor", "kitchen", "tech", "structure", "outside"]);
export const placeable = (id: string) => {
  const item = CATALOG_BY_ID.get(id);
  if (!item || !FRAMES[id]) return false;
  if (isDesk(id)) return true;
  if (item.cluster || item.generated) return false;
  return PLACEABLE.has(item.category) && (item.mount === "floor" || item.mount === "rug");
};
export const SHELF_ITEMS: Record<Shelf, string[]> = Object.fromEntries(
  SHELVES.map((shelf) => [
    shelf,
    CATALOG.filter((item) => placeable(item.id) && !isDesk(item.id) && (item.category === shelf || (shelf === "storage" && item.category === "structure"))).map(
      (item) => item.id,
    ),
  ]),
) as Record<Shelf, string[]>;

/** An item's picture size, in pixels. */
export function frameSize(frame: string): [number, number] {
  const found = FRAMES[frame];
  return found ? [found[2], found[3]] : [TILE, TILE];
}

/** A meeting table: made to measure, longer or shorter a tile at a time. */
export const isTable = (item: string) => isStretchy(CATALOG_BY_ID.get(item));
/** How many middle tiles a table has: its size's, or its picture's. */
export const tableCols = (entry: Pick<LayoutItem, "item" | "size">) => entry.size?.cols ?? naturalCols(CATALOG_BY_ID.get(entry.item));
export const TABLE_LIMITS = { min: STRETCH.min, max: STRETCH.max, cap: STRETCH.cap, step: STRETCH.step };

/** How much floor something takes, in pixels, from its top left: a desk with its chair, a table at its length. */
export function footprint(entry: string | Pick<LayoutItem, "item" | "size">): [number, number] {
  const item = typeof entry === "string" ? entry : entry.item;
  if (typeof entry !== "string" && entry.size && isTable(item)) return [STRETCH.cap * 2 + tableCols(entry) * STRETCH.step, frameSize(item)[1]];
  if (isDesk(item)) {
    const [w, h] = frameSize(deskFrame(woodOf(item)));
    return [w, Math.max(h, DESK_CHAIR.y + frameSize(DESK_CHAIR.frame)[1])];
  }
  return frameSize(item);
}

// ---------- rooms ----------

export interface RoomPreset {
  key: "meeting" | "lounge" | "quiet" | "library" | "cafe";
  kind: RoomKind;
  size: [number, number];
  floor: string;
  /** What's in it, from its top-left corner (its wall's), in tiles. */
  items: Array<[string, number, number]>;
}

export const ROOM_PRESETS: RoomPreset[] = [
  {
    key: "meeting",
    kind: "meeting",
    size: [12, 11],
    floor: "cream",
    items: [["meeting-table", 3, 5], ...[0, 1, 2].flatMap((i): Array<[string, number, number]> => [["chair-black-mesh", 4 + i * 2, 4], ["chair-black-back", 4 + i * 2, 7]])],
  },
  { key: "lounge", kind: "lounge", size: [7, 12], floor: "rose", items: [] },
  { key: "quiet", kind: "quiet", size: [8, 8], floor: "sage", items: [["sofa-two", 3, 3]] },
  { key: "library", kind: "library", size: [7, 10], floor: "cream", items: [] },
  { key: "cafe", kind: "kitchen", size: [13, 9], floor: "oak", items: [["meeting-table-small", 2, 4], ["meeting-table-small", 7, 4]] },
];

/** Each room's floor, as the swatches show it. */
export const FLOOR_COLORS: Record<string, string> = {
  plank: "#b98a5e",
  "plank-light": "#d7b48a",
  graphite: "#5d6068",
  olive: "#8a8a5c",
  tile: "#c9c6bd",
  "olive-tile": "#a3a47a",
  maroon: "#86484a",
  mauve: "#a78597",
  oak: "#c19a6b",
  cream: "#e6dcc5",
  sage: "#a9b79a",
  rose: "#d6a9a2",
};

export const roomOf = (layout: OfficeLayout, id: string) => layout.plan.rooms.find((room) => room.id === id) ?? null;

/** Inside a room's walls, in tiles: where its floor is. */
export const interior = ([x0, y0, x1, y1]: Rect): Rect => [x0 + 1, y0 + 2, x1 - 1, y1 - 1];

/** Whether something put down stands in a room: its middle on the room's floor. */
function standsIn(item: LayoutItem, rect: Rect): boolean {
  const [w, h] = footprint(item);
  const tx = (item.x + w / 2) / TILE;
  const ty = (item.y + h / 2) / TILE;
  const [x0, y0, x1, y1] = interior(rect);
  return tx >= x0 && tx < x1 + 1 && ty >= y0 && ty < y1 + 1;
}

export const itemsIn = (layout: OfficeLayout, rect: Rect) => layout.items.filter((item) => standsIn(item, rect));

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
export function newId(prefix: string, taken: { has(id: string): boolean }): string {
  for (;;) {
    let id = `${prefix}-`;
    for (let i = 0; i < 5; i++) id += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
    if (!taken.has(id)) return id;
  }
}

const slug = (item: string) => (isDesk(item) ? "desk" : item.replace(/[^a-z0-9]+/g, "").slice(0, 10) || "item");

/**
 * The spots the floor keeps for the main meeting room, worked out from where
 * it is: the room itself (walking in joins the call), its biggest table (sat
 * round, with the meeting's tag on it) and the middle of its top wall (the
 * whiteboard).
 */
export function withAnchors(layout: OfficeLayout): OfficeLayout {
  const room = roomOf(layout, MEETING);
  if (!room) return layout;
  const [x0, y0, x1, y1] = room.rect;
  const zone = { name: MEETING, x: (x0 + 1) * TILE, y: (y0 + 2) * TILE, width: (x1 - x0 - 1) * TILE, height: (y1 - y0 - 3) * TILE };
  const tables = layout.items
    .filter((item) => /^meeting-table/.test(item.item) && standsIn(item, room.rect))
    .map((item) => ({ item, size: footprint(item) }))
    .sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1]);
  const table = tables[0] && { x: tables[0].item.x, y: tables[0].item.y, width: tables[0].size[0], height: tables[0].size[1] };
  const whiteboard = { x: ((x0 + x1 + 1) / 2) * TILE - 48, y: y0 * TILE, width: 96, height: 64 };
  return { ...layout, anchors: { zones: [zone], ...(table ? { table } : {}), whiteboard } };
}

/** The plan's problems that are about this room, or any more than it had: whether a room can be where it's being put. */
export function roomFits(layout: OfficeLayout, id: string, rect: Rect): boolean {
  const before = planShell(layout.plan).problems.length;
  const plan = { ...layout.plan, rooms: layout.plan.rooms.map((room) => (room.id === id ? { ...room, rect } : room)) };
  const problems = planShell(plan).problems;
  return problems.length <= before && !problems.some((problem) => problem.startsWith(`the ${id} `) || problem.startsWith(`the ${id}'`));
}

function shiftItems(items: LayoutItem[], ids: Set<string>, dx: number, dy: number): LayoutItem[] {
  return items.map((item) => (ids.has(item.id) ? { ...item, x: item.x + dx, y: item.y + dy } : item));
}

/** A room moved: what's in it goes with it, and anything the floor keeps for it there. */
export function moveRoom(layout: OfficeLayout, id: string, rect: Rect): OfficeLayout {
  const room = roomOf(layout, id);
  if (!room) return layout;
  const [dx, dy] = [rect[0] - room.rect[0], rect[1] - room.rect[1]];
  if (!dx && !dy && rect[2] === room.rect[2] && rect[3] === room.rect[3]) return layout;
  const moving = new Set(itemsIn(layout, room.rect).map((item) => item.id));
  const oldKey = `room:${room.rect.join(",")}/`;
  const newKey = `room:${rect.join(",")}/`;
  const overrides = Object.fromEntries(Object.entries(layout.overrides).map(([key, change]) => [key.startsWith(oldKey) ? newKey + key.slice(oldKey.length) : key, change]));
  return withAnchors({
    ...layout,
    plan: { ...layout.plan, rooms: layout.plan.rooms.map((one) => (one.id === id ? { ...one, rect } : one)) },
    items: shiftItems(layout.items, moving, dx * TILE, dy * TILE),
    overrides,
  });
}

/**
 * A room made bigger or smaller. The hall's walls carry the rooms off them:
 * moving its top wall up moves every room above it up as far, so they stay
 * against it.
 */
export function resizeRoom(layout: OfficeLayout, id: string, rect: Rect): OfficeLayout {
  const room = roomOf(layout, id);
  if (!room) return layout;
  let next: OfficeLayout = { ...layout, plan: { ...layout.plan, rooms: layout.plan.rooms.map((one) => (one.id === id ? { ...one, rect } : one)) } };
  if (id === layout.plan.main) {
    const [ox0, oy0, ox1, oy1] = room.rect;
    const [nx0, ny0, nx1, ny1] = rect;
    for (const other of layout.plan.rooms) {
      if (other.id === id) continue;
      const [x0, y0, x1, y1] = other.rect;
      let dx = 0;
      let dy = 0;
      if (y1 <= oy0 + 1) dy = ny0 - oy0;
      else if (y0 >= oy1 - 1) dy = ny1 - oy1;
      else if (x1 <= ox0) dx = nx0 - ox0;
      else if (x0 >= ox1) dx = nx1 - ox1;
      if (dx || dy) next = moveRoom(next, other.id, [x0 + dx, y0 + dy, x1 + dx, y1 + dy]);
    }
  }
  return withAnchors(next);
}

export function setRoom(layout: OfficeLayout, id: string, change: Partial<Pick<PlanRoom, "floor" | "kind">>): OfficeLayout {
  return { ...layout, plan: { ...layout.plan, rooms: layout.plan.rooms.map((room) => (room.id === id ? { ...room, ...change } : room)) } };
}

/** A room taken away, and everything in it. The hall and the main meeting room stay. */
export function deleteRoom(layout: OfficeLayout, id: string): OfficeLayout {
  const room = roomOf(layout, id);
  if (!room || id === layout.plan.main || id === MEETING) return layout;
  const gone = new Set(itemsIn(layout, room.rect).map((item) => item.id));
  return {
    ...layout,
    plan: { ...layout.plan, rooms: layout.plan.rooms.filter((one) => one.id !== id) },
    items: layout.items.filter((item) => !gone.has(item.id)),
  };
}

/** A room from a preset, at a place the plan says it can go. */
export function addRoom(layout: OfficeLayout, preset: RoomPreset, rect: Rect): { layout: OfficeLayout; id: string } {
  const ids = new Set(layout.plan.rooms.map((room) => room.id));
  const id = newId(preset.key, ids);
  const taken = new Set(layout.items.map((item) => item.id));
  const items = preset.items.map(([item, tx, ty]) => {
    const one: LayoutItem = { id: newId(slug(item), taken), item, x: (rect[0] + tx) * TILE, y: (rect[1] + ty) * TILE };
    taken.add(one.id);
    return one;
  });
  const room: PlanRoom = { id, kind: preset.kind, rect, floor: preset.floor };
  return { layout: { ...layout, plan: { ...layout.plan, rooms: [...layout.plan.rooms, room] }, items: [...layout.items, ...items] }, id };
}

// ---------- things on the floor ----------

export function addItem(layout: OfficeLayout, item: string, x: number, y: number): { layout: OfficeLayout; id: string } {
  const id = newId(slug(item), new Set(layout.items.map((one) => one.id)));
  const one: LayoutItem = { id, item, x, y, ...(isDesk(item) ? { size: { cols: 1, sides: 1 } } : {}) };
  return { layout: withAnchors({ ...layout, items: [...layout.items, one] }), id };
}

export function moveItems(layout: OfficeLayout, ids: string[], dx: number, dy: number): OfficeLayout {
  if (!dx && !dy) return layout;
  return withAnchors({ ...layout, items: shiftItems(layout.items, new Set(ids), dx, dy) });
}

export function deleteItems(layout: OfficeLayout, ids: string[]): OfficeLayout {
  const gone = new Set(ids);
  return withAnchors({ ...layout, items: layout.items.filter((item) => !gone.has(item.id)) });
}

/** Copies, a step to the right of the originals (below, when that's off the grounds). */
/** Copies, put down beside the originals where nothing else stands, in the same room. */
export function duplicateItems(layout: OfficeLayout, ids: string[]): { layout: OfficeLayout; ids: string[] } {
  const chosen = layout.items.filter((item) => ids.includes(item.id));
  if (!chosen.length) return { layout, ids: [] };
  const box = (item: LayoutItem, dx = 0, dy = 0) => {
    const [w, h] = footprint(item);
    return { x: item.x + dx, y: item.y + dy, w, h };
  };
  const left = Math.min(...chosen.map((item) => item.x));
  const right = Math.max(...chosen.map((item) => item.x + footprint(item)[0]));
  const step = Math.max(1, Math.ceil((right - left) / TILE));
  const [W, H] = layout.plan.size;
  // What's already standing, rugs aside: a rug is under things, not in their way.
  const standing = layout.items.filter((item) => !isRug(item.item)).map((item) => box(item));
  const roomOfBox = (b: { x: number; y: number; w: number; h: number }) => {
    const at = roomAt(layout.plan, Math.floor((b.x + b.w / 2) / TILE), Math.floor((b.y + b.h - 1) / TILE));
    return at?.id ?? null;
  };
  const rooms = chosen.map((item) => roomOfBox(box(item)));
  const fits = (dx: number, dy: number) =>
    chosen.every((item, i) => {
      const b = box(item, dx, dy);
      if (b.x < 0 || b.y < 0 || b.x + b.w > W * TILE || b.y + b.h > H * TILE) return false;
      if (roomOfBox(b) !== rooms[i]) return false;
      if (isRug(item.item)) return true;
      return standing.every((o) => b.x >= o.x + o.w || b.x + b.w <= o.x || b.y >= o.y + o.h || b.y + b.h <= o.y);
    });
  // Nearest first, starting from just to the right.
  const offsets: Array<[number, number]> = [];
  for (let ty = -16; ty <= 16; ty++) for (let tx = -16; tx <= 16; tx++) if (tx || ty) offsets.push([tx, ty]);
  offsets.sort((p, q) => Math.hypot(p[0] - step, p[1]) - Math.hypot(q[0] - step, q[1]));
  const found = offsets.find(([tx, ty]) => fits(tx * TILE, ty * TILE)) ?? [step, 0];
  const taken = new Set(layout.items.map((item) => item.id));
  const copies = chosen.map((item) => {
    const id = newId(slug(item.item), taken);
    taken.add(id);
    return { ...item, id, x: item.x + found[0] * TILE, y: item.y + found[1] * TILE };
  });
  return { layout: withAnchors({ ...layout, items: [...layout.items, ...copies] }), ids: copies.map((copy) => copy.id) };
}

const isRug = (item: string) => CATALOG_BY_ID.get(item)?.mount === "rug";

export function setDeskWood(layout: OfficeLayout, ids: string[], wood: DeskWood): OfficeLayout {
  const chosen = new Set(ids);
  return { ...layout, items: layout.items.map((item) => (chosen.has(item.id) && isDesk(item.item) ? { ...item, item: deskItem(wood) } : item)) };
}

/** Something the office filled in by itself, taken away. */
export function hidePiece(layout: OfficeLayout, key: string): OfficeLayout {
  return { ...layout, overrides: { ...layout.overrides, [key]: { hidden: true } } };
}

/** Something the office filled in by itself, moved: by where it stands now. */
export function movePiece(layout: OfficeLayout, key: string, x: number, y: number): OfficeLayout {
  return { ...layout, overrides: { ...layout.overrides, [key]: { ...layout.overrides[key], at: [x, y] } } };
}

export const isWholeTile = (value: number) => value % TILE === 0;
export const snap = (value: number) => Math.round(value / TILE) * TILE;

// ---------- desks in groups ----------

/** How far apart desks stand, side by side and row to row, as in the office's own banks. */
export const DESK_STEP: [number, number] = [128, 160];

/** Desks put down together: one, a row, or a block of two rows. */
export const DESK_GROUPS = [
  { key: "one", cols: 1, rows: 1 },
  { key: "row", cols: 4, rows: 1 },
  { key: "block", cols: 4, rows: 2 },
] as const;
export type DeskGroup = (typeof DESK_GROUPS)[number]["key"];

/** Where each desk of a group stands, from the first one's top left. */
export function groupOffsets(group: DeskGroup): Array<[number, number]> {
  const { cols, rows } = DESK_GROUPS.find((one) => one.key === group) ?? DESK_GROUPS[0];
  const offsets: Array<[number, number]> = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) offsets.push([col * DESK_STEP[0], row * DESK_STEP[1]]);
  return offsets;
}

/** Several of one thing put down at once. */
export function addItems(layout: OfficeLayout, item: string, spots: Array<{ x: number; y: number }>): { layout: OfficeLayout; ids: string[] } {
  let next = layout;
  const ids: string[] = [];
  for (const spot of spots) {
    const added = addItem(next, item, spot.x, spot.y);
    next = added.layout;
    ids.push(added.id);
  }
  return { layout: next, ids };
}

// ---------- swapping ----------

/** The shelf the panel keeps a thing on. */
export function shelfOf(item: string): Shelf | null {
  return SHELVES.find((shelf) => SHELF_ITEMS[shelf].includes(item)) ?? null;
}

/** Things swapped for another, where they stand: their bottom middle kept, so a taller one grows up from the same spot. */
export function swapItems(layout: OfficeLayout, ids: string[], item: string): OfficeLayout {
  const chosen = new Set(ids);
  const [nw, nh] = footprint(item);
  return withAnchors({
    ...layout,
    items: layout.items.map((one) => {
      if (!chosen.has(one.id) || isDesk(one.item) || one.item === item) return one;
      const [w, h] = footprint(one.item);
      const x = snap(one.x + w / 2 - nw / 2);
      const y = snap(one.y + h - nh);
      return { ...one, item, x: Math.max(0, x), y: Math.max(0, y) };
    }),
  });
}

/**
 * What something can be swapped for: the things on its own shelf, or for
 * something the office filled in, the things like it (a picture for a
 * picture, a plant for a plant), hung or stood the same way.
 */
export function swapsFor(item: string): string[] {
  const entry = CATALOG_BY_ID.get(item);
  if (!entry) return [];
  // Like for like: a rug for a rug, not the lamp on the same shelf.
  const shelf = shelfOf(item);
  if (shelf) return SHELF_ITEMS[shelf].filter((id) => CATALOG_BY_ID.get(id)?.mount === entry.mount);
  return CATALOG.filter((one) => one.category === entry.category && one.mount === entry.mount && !one.cluster && !one.generated && FRAMES[one.id]).map((one) => one.id);
}

/** Something the office filled in, swapped for something like it. */
export function swapPiece(layout: OfficeLayout, key: string, item: string): OfficeLayout {
  return { ...layout, overrides: { ...layout.overrides, [key]: { ...layout.overrides[key], item } } };
}

// ---------- what changed ----------

export interface LayoutChanges {
  rooms: { added: string[]; removed: number; moved: number; resized: number; restyled: number };
  desks: { added: number; removed: number; moved: number; restyled: number };
  things: { added: number; removed: number; moved: number; resized: number; swapped: number };
  decorations: { removed: number; moved: number; swapped: number };
}

/** What a draft changes from the layout everyone has, counted, for the review before publishing. */
export function layoutChanges(before: OfficeLayout, after: OfficeLayout): LayoutChanges {
  const roomsBefore = new Map(before.plan.rooms.map((room) => [room.id, room]));
  const roomsAfter = new Map(after.plan.rooms.map((room) => [room.id, room]));
  const rooms: LayoutChanges["rooms"] = { added: [], removed: 0, moved: 0, resized: 0, restyled: 0 };
  for (const room of after.plan.rooms) {
    const old = roomsBefore.get(room.id);
    if (!old) {
      rooms.added.push(room.kind);
      continue;
    }
    const [a, b] = [old.rect, room.rect];
    if (a[2] - a[0] !== b[2] - b[0] || a[3] - a[1] !== b[3] - b[1]) rooms.resized++;
    else if (a[0] !== b[0] || a[1] !== b[1]) rooms.moved++;
    if (old.floor !== room.floor || old.kind !== room.kind) rooms.restyled++;
  }
  for (const room of before.plan.rooms) if (!roomsAfter.has(room.id)) rooms.removed++;

  // Things that only moved because their room did aren't moves of their own.
  const carried = (item: LayoutItem) => {
    const room = before.plan.rooms.find((one) => standsIn(item, one.rect));
    const now = room && roomsAfter.get(room.id);
    return room && now ? [(now.rect[0] - room.rect[0]) * TILE, (now.rect[1] - room.rect[1]) * TILE] : [0, 0];
  };
  const itemsBefore = new Map(before.items.map((item) => [item.id, item]));
  const itemsAfter = new Map(after.items.map((item) => [item.id, item]));
  const desks: LayoutChanges["desks"] = { added: 0, removed: 0, moved: 0, restyled: 0 };
  const things: LayoutChanges["things"] = { added: 0, removed: 0, moved: 0, resized: 0, swapped: 0 };
  for (const item of after.items) {
    const old = itemsBefore.get(item.id);
    const desk = isDesk(item.item);
    if (!old) {
      if (desk) desks.added++;
      else things.added++;
      continue;
    }
    const [dx, dy] = carried(old);
    const moved = item.x !== old.x + dx || item.y !== old.y + dy;
    if (desk) {
      if (moved) desks.moved++;
      if (old.item !== item.item) desks.restyled++;
    } else {
      const resized = isTable(item.item) && tableCols(old) !== tableCols(item);
      if (old.item !== item.item) things.swapped++;
      else if (resized) things.resized++;
      else if (moved) things.moved++;
    }
  }
  for (const item of before.items) {
    if (itemsAfter.has(item.id)) continue;
    if (isDesk(item.item)) desks.removed++;
    else things.removed++;
  }
  const decorations: LayoutChanges["decorations"] = { removed: 0, moved: 0, swapped: 0 };
  for (const [key, change] of Object.entries(after.overrides)) {
    const old = before.overrides[key];
    if (change.hidden) {
      if (!old?.hidden) decorations.removed++;
      continue;
    }
    if (change.item && change.item !== old?.item) decorations.swapped++;
    if (change.at && JSON.stringify(change.at) !== JSON.stringify(old?.at)) decorations.moved++;
  }
  return { rooms, desks, things, decorations };
}

// ---------- made longer: tables, runs of desks ----------

/** A table at a new length, its left end moved by `dx` when it grew or shrank on the left. */
export function resizeTable(layout: OfficeLayout, id: string, cols: number, dx: number): OfficeLayout {
  const n = Math.max(STRETCH.min, Math.min(STRETCH.max, Math.round(cols)));
  return withAnchors({
    ...layout,
    items: layout.items.map((item) => (item.id === id && isTable(item.item) ? { ...item, x: item.x + dx, size: { cols: n, sides: 1 } } : item)),
  });
}

export type Side = "n" | "s" | "e" | "w";

/**
 * Desks added along a side of a run of desks, a whole desk at a time, each
 * row (or column) in its own wood; or taken off that side, never the last
 * one of a row. `steps` is how many: more than none adds, fewer takes away.
 */
export function deskRun(layout: OfficeLayout, ids: string[], side: Side, steps: number) {
  const desks = layout.items.filter((item) => ids.includes(item.id) && isDesk(item.item));
  const across = side === "e" || side === "w";
  const [step, far] = across ? [DESK_STEP[0], side === "e" ? 1 : -1] : [DESK_STEP[1], side === "s" ? 1 : -1];
  const lines = new Map<number, LayoutItem[]>();
  for (const desk of desks) {
    const key = across ? desk.y : desk.x;
    lines.set(key, [...(lines.get(key) ?? []), desk]);
  }
  const add: Array<{ x: number; y: number; item: string }> = [];
  const remove: string[] = [];
  for (const line of lines.values()) {
    const along = (desk: LayoutItem) => (across ? desk.x : desk.y);
    line.sort((a, b) => (along(a) - along(b)) * far);
    const end = line[line.length - 1];
    if (steps > 0) {
      // A desk already standing where the next one goes is part of the run: it's passed, not stacked on.
      const standing = (x: number, y: number) => layout.items.some((one) => isDesk(one.item) && one.x === x && one.y === y);
      for (let i = 1, added = 0; added < steps && i <= steps + 24; i++) {
        const x = across ? end.x + far * i * step : end.x;
        const y = across ? end.y : end.y + far * i * step;
        if (standing(x, y)) continue;
        add.push({ x, y, item: end.item });
        added++;
      }
    } else remove.push(...line.slice(Math.max(1, line.length + steps)).map((desk) => desk.id));
  }
  return { add, remove };
}

/** A run of desks made longer or shorter: what's left of it and what was added, selected. */
export function extendDesks(layout: OfficeLayout, ids: string[], run: ReturnType<typeof deskRun>): { layout: OfficeLayout; ids: string[] } {
  let next = run.remove.length ? deleteItems(layout, run.remove) : layout;
  const added: string[] = [];
  for (const spot of run.add) {
    const made = addItem(next, spot.item, spot.x, spot.y);
    next = made.layout;
    added.push(made.id);
  }
  return { layout: next, ids: [...ids.filter((id) => !run.remove.includes(id)), ...added] };
}
