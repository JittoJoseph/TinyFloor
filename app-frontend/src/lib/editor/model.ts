import atlas from "shared-protocol/catalog/atlas.json";
import itemsJson from "shared-protocol/catalog/items.json";
import { exitPatio, planShell, roomAt, sharedWall, type Plan, type PlanRoom, type Rect, type RoomKind } from "shared-protocol/plan";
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
  givesWay?: boolean;
  /** Where someone sits in it, and its solid base: in pixels from its top left. */
  seats?: Array<{ x: number; y: number }>;
  colliders?: Array<[number, number, number, number]>;
}
const CATALOG = (itemsJson as unknown as { items: CatalogEntry[] }).items;
export const CATALOG_BY_ID = new Map(CATALOG.map((item) => [item.id, item]));
/** A layout without the trees, bushes, flowers and stones put down from before: the grounds grow their own now (build/floor.js). */
export function withoutGrowth(layout: OfficeLayout): OfficeLayout {
  const items = layout.items.filter((item) => !CATALOG_BY_ID.get(item.item)?.givesWay);
  return items.length === layout.items.length ? layout : { ...layout, items };
}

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
/** Most reached for first: plants and chairs go everywhere, a copier once. */
export const SHELVES = ["plants", "seating", "tables", "decor", "storage", "kitchen", "tech"] as const;
export type Shelf = (typeof SHELVES)[number];
const PLACEABLE = new Set<string>(["tables", "seating", "storage", "plants", "decor", "kitchen", "tech", "structure", "outside"]);
export const placeable = (id: string) => {
  const item = CATALOG_BY_ID.get(id);
  if (!item || !FRAMES[id]) return false;
  if (isDesk(id)) return true;
  if (item.cluster || item.generated || item.givesWay) return false;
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
  key: "huddle" | "team" | "office" | "booth" | "lounge" | "quiet" | "library" | "cafe" | "empty";
  kind: RoomKind;
  size: [number, number];
  floor: string;
  /** What's in it, from its top-left corner (its wall's), in tiles. */
  items: Array<[string, number, number]>;
}

/** Chairs round a table, a tile in from its ends and two apart: facing it from behind, and with their backs to you in front. */
const round = (table: [number, number], seats: number): Array<[string, number, number]> =>
  Array.from({ length: seats }, (_, i): Array<[string, number, number]> => [
    ["chair-black-mesh", table[0] + 1 + i * 2, table[1] - 1],
    ["chair-black-back", table[0] + 1 + i * 2, table[1] + 2],
  ]).flat();

/**
 * In the order the panel shows them, most wanted first: somewhere to work,
 * somewhere to talk, somewhere to take a break, then a bare room. No meeting
 * room: an office has its one (walking in joins the meeting), kept, and moved
 * rather than added.
 */
export const ROOM_PRESETS: RoomPreset[] = [
  // A team's own room: four desks, two and two, facing the same way.
  { key: "team", kind: "quiet", size: [13, 15], floor: "plank", items: [[0, 0], [1, 0], [0, 1], [1, 1]].map(([c, r]): [string, number, number] => ["desk-single-maple", 2 + c * 4, 3 + r * 5]) },
  // A room of one's own: a desk, and a door that shuts out the hall.
  { key: "office", kind: "quiet", size: [8, 9], floor: "oak", items: [["desk-single-maple", 2, 3]] },
  // A table for four, for a quick call or a pair working something through.
  { key: "huddle", kind: "meeting", size: [9, 9], floor: "sage", items: [["meeting-table-small", 2, 4], ...round([2, 4], 2)] },
  // Room for one, for a call.
  { key: "booth", kind: "quiet", size: [6, 7], floor: "rose", items: [["armchair", 3, 2]] },
  { key: "cafe", kind: "kitchen", size: [13, 9], floor: "oak", items: [["meeting-table-small", 2, 4], ["meeting-table-small", 7, 4]] },
  { key: "lounge", kind: "lounge", size: [7, 12], floor: "rose", items: [] },
  { key: "quiet", kind: "quiet", size: [8, 8], floor: "sage", items: [["sofa-two", 3, 3]] },
  { key: "library", kind: "library", size: [7, 10], floor: "cream", items: [] },
  // Walls and a floor, for whatever it's going to be: room on its floor for a team area.
  { key: "empty", kind: "quiet", size: [13, 14], floor: "cream", items: [] },
];

// ---------- areas ----------

/**
 * A furnished corner put down inside a room: a carpet with desks on it, or a
 * rug with chairs round a table. It's moved by its carpet or its rug, and
 * whatever stands on that goes with it.
 */
export interface AreaPreset {
  key: "pair" | "team" | "team6" | "desk" | "table" | "sitting";
  /** How much floor it takes, in tiles. */
  size: [number, number];
  /** The carpet under it, the whole of its size, if it has one (a rug is one of its things). */
  carpet?: string;
  /** What's in it, from its top left, in pixels. */
  items: Array<[string, number, number]>;
}

const AREA_DESK = "desk-single-maple";
/** A desk's floor with its chair, in tiles, rounded up. */
const deskTiles = () => footprint(AREA_DESK).map((n) => Math.ceil(n / TILE)) as [number, number];
const EGG = ["egg-chair-teal", "egg-chair-mustard", "egg-chair-coral", "egg-chair-lilac"];

/** The carpet desks sit on, as Campus's teams do. */
export const DESK_CARPET = "sage";

/** Desks in rows on one carpet, facing the same way: a tile of carpet either side and below, their backs on its top edge. */
function deskArea(key: "pair" | "team" | "team6", cols: number, rows: number): AreaPreset {
  return {
    key,
    get size(): [number, number] {
      const [w, h] = footprint(AREA_DESK);
      return [Math.ceil(((cols - 1) * DESK_STEP[0] + w) / TILE) + 2, Math.ceil(((rows - 1) * DESK_STEP[1] + h) / TILE) + 1];
    },
    carpet: DESK_CARPET,
    get items() {
      return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c): [string, number, number] => [AREA_DESK, TILE + c * DESK_STEP[0], r * DESK_STEP[1]])).flat();
    },
  };
}

/** In the order the panel shows them, most wanted first: a team's desks, a desk on its own, then a table and somewhere to sit. */
export const AREA_PRESETS: AreaPreset[] = [
  deskArea("team", 2, 2),
  deskArea("team6", 3, 2),
  deskArea("pair", 2, 1),
  {
    // One desk on its own carpet, out in the room: a tile of carpet either side and below, as a team area has.
    key: "desk",
    get size(): [number, number] {
      const [w, h] = deskTiles();
      return [w + 2, h + 1];
    },
    carpet: DESK_CARPET,
    items: [[AREA_DESK, TILE, 0]],
  },
  {
    // A table for four out in a room, on its own carpet: it comes with its chairs, two behind it and two in front.
    key: "table",
    size: [7, 6],
    carpet: "oak",
    items: [["meeting-table-small", TILE, 2 * TILE]],
  },
  {
    // A rug, a low table on it, two chairs behind it facing you and two in front with their backs to you.
    // On whole tiles, as everything put down is, and every chair's feet on the rug, so the rug carries them all.
    key: "sitting",
    size: [4, 4],
    items: [
      ["ours-rug-sunset", 0, TILE],
      ["coffee-table", TILE, TILE],
      ...EGG.map((chair, i): [string, number, number] => [i < 2 ? chair : `${chair}-back`, (i % 2) * 3 * TILE, i < 2 ? 0 : 2 * TILE]),
    ],
  },
];

/** A room's carpets, where they are on the floor: [x0, y0, x1, y1] in tiles, both ends in. */
export function carpetRect(room: PlanRoom, index: number): Rect | null {
  const carpet = room.carpets?.[index];
  if (!carpet) return null;
  const [x0, y0] = room.rect;
  return [x0 + carpet[0], y0 + carpet[1], x0 + carpet[2], y0 + carpet[3]];
}

/** The floor of a room carpets can go on: inside its walls. */
const carpetFloor = ([x0, y0, x1, y1]: Rect): Rect => [x0 + 1, y0 + 2, x1 - 1, y1 - 2];

const overlapsRect = (a: Rect, b: Rect) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The most carpets a room keeps (layout.ts takes no more). */
const MOST_CARPETS = 8;

/**
 * Where an area goes with its top left at this tile: in the room it lands in,
 * all on its floor, not over another carpet or anything already standing
 * there. Null when it can't go there.
 */
export function areaSpot(layout: OfficeLayout, preset: AreaPreset, [tx, ty]: [number, number]): { room: string; rect: Rect } | null {
  const [w, h] = preset.size;
  const rect: Rect = [tx, ty, tx + w - 1, ty + h - 1];
  const room = roomAt(layout.plan, tx + Math.floor(w / 2), ty + Math.floor(h / 2));
  if (!room) return null;
  const [fx0, fy0, fx1, fy1] = carpetFloor(room.rect);
  if (rect[0] < fx0 || rect[1] < fy0 || rect[2] > fx1 || rect[3] > fy1) return null;
  if (preset.carpet && (room.carpets?.length ?? 0) >= MOST_CARPETS) return null;
  if ((room.carpets ?? []).some((_, i) => overlapsRect(carpetRect(room, i)!, rect))) return null;
  const [px0, py0, px1, py1] = [rect[0] * TILE, rect[1] * TILE, (rect[2] + 1) * TILE, (rect[3] + 1) * TILE];
  const clear = layout.items.every((item) => {
    const [iw, ih] = footprint(item);
    // Its floor: the lower part of what's drawn (a tall thing's top hangs over the floor behind it).
    const [x0, y0, x1, y1] = [item.x, item.y + Math.max(0, ih - TILE * 2), item.x + iw, item.y + ih];
    return x1 <= px0 || x0 >= px1 || y1 <= py0 || y0 >= py1;
  });
  return clear ? { room: room.id, rect } : null;
}

/** An area put down: its carpet on the room's floor, and its things on it. */
export function addArea(layout: OfficeLayout, preset: AreaPreset, spot: { room: string; rect: Rect }): { layout: OfficeLayout; ids: string[]; carpet: number | null } {
  const room = roomOf(layout, spot.room);
  if (!room) return { layout, ids: [], carpet: null };
  const [x0, y0] = room.rect;
  const [tx, ty, tx1, ty1] = spot.rect;
  let carpet: number | null = null;
  let next = layout;
  if (preset.carpet) {
    const carpets = [...(room.carpets ?? []), [tx - x0, ty - y0, tx1 - x0, ty1 - y0, preset.carpet] as [number, number, number, number, string]];
    carpet = carpets.length - 1;
    next = { ...next, plan: { ...next.plan, rooms: next.plan.rooms.map((one) => (one.id === room.id ? { ...one, carpets } : one)) } };
  }
  const ids: string[] = [];
  for (const [item, px, py] of preset.items) {
    const added = addItem(next, item, tx * TILE + px, ty * TILE + py);
    next = added.layout;
    ids.push(added.id);
  }
  return { layout: next, ids, carpet };
}

/** What stands on a carpet: its feet on it. */
export function itemsOnCarpet(layout: OfficeLayout, rect: Rect): string[] {
  const [px0, py0, px1, py1] = [rect[0] * TILE, rect[1] * TILE, (rect[2] + 1) * TILE, (rect[3] + 1) * TILE];
  return layout.items
    .filter((item) => {
      const [w, h] = footprint(item);
      const [fx, fy] = [item.x + w / 2, item.y + h - 1];
      return fx >= px0 && fx < px1 && fy >= py0 && fy < py1;
    })
    .map((item) => item.id);
}

/** Where a carpet can be moved to, by whole tiles: kept on its room's floor and off the room's other carpets. */
export function carpetCanGo(layout: OfficeLayout, roomId: string, index: number, rect: Rect): boolean {
  const room = roomOf(layout, roomId);
  if (!room) return false;
  const [fx0, fy0, fx1, fy1] = carpetFloor(room.rect);
  if (rect[0] < fx0 || rect[1] < fy0 || rect[2] > fx1 || rect[3] > fy1) return false;
  return (room.carpets ?? []).every((_, i) => i === index || !overlapsRect(carpetRect(room, i)!, rect));
}

const withCarpets = (layout: OfficeLayout, roomId: string, carpets: NonNullable<PlanRoom["carpets"]>): OfficeLayout => ({
  ...layout,
  plan: { ...layout.plan, rooms: layout.plan.rooms.map((one) => (one.id === roomId ? { ...one, carpets } : one)) },
});

/** A carpet moved, and everything standing on it with it. */
export function moveCarpet(layout: OfficeLayout, roomId: string, index: number, dx: number, dy: number): OfficeLayout {
  const room = roomOf(layout, roomId);
  const rect = room && carpetRect(room, index);
  if (!room || !rect || (!dx && !dy)) return layout;
  const on = new Set(itemsOnCarpet(layout, rect));
  const carpets = room.carpets!.map((carpet, i) => (i === index ? ([carpet[0] + dx, carpet[1] + dy, carpet[2] + dx, carpet[3] + dy, carpet[4]] as typeof carpet) : carpet));
  return withAnchors({ ...withCarpets(layout, roomId, carpets), items: shiftItems(layout.items, on, dx * TILE, dy * TILE) });
}

/** A carpet made bigger or smaller: what stands on it stays where it is. */
export function resizeCarpet(layout: OfficeLayout, roomId: string, index: number, rect: Rect): OfficeLayout {
  const room = roomOf(layout, roomId);
  if (!room?.carpets?.[index]) return layout;
  const [x0, y0] = room.rect;
  const carpets = room.carpets.map((carpet, i) => (i === index ? ([rect[0] - x0, rect[1] - y0, rect[2] - x0, rect[3] - y0, carpet[4]] as typeof carpet) : carpet));
  return withAnchors(withCarpets(layout, roomId, carpets));
}

export function setCarpetFloor(layout: OfficeLayout, roomId: string, index: number, floor: string): OfficeLayout {
  const room = roomOf(layout, roomId);
  if (!room?.carpets?.[index]) return layout;
  return withCarpets(layout, roomId, room.carpets.map((carpet, i) => (i === index ? ([...carpet.slice(0, 4), floor] as typeof carpet) : carpet)));
}

/** A carpet taken up: what stood on it stays where it is. */
export function deleteCarpet(layout: OfficeLayout, roomId: string, index: number): OfficeLayout {
  const room = roomOf(layout, roomId);
  if (!room?.carpets?.[index]) return layout;
  return withCarpets(layout, roomId, room.carpets.filter((_, i) => i !== index));
}

/** Each room's floor, as the swatches show it. */
/** Each floor's colour, its tile's average (the floor sheet's): what stands for it before its picture is in, and on the map's outlines. */
export const FLOOR_COLORS: Record<string, string> = {
  plank: "#a8a8a8",
  "plank-light": "#a9a9a9",
  graphite: "#686767",
  olive: "#675f4b",
  tile: "#686868",
  "olive-tile": "#685f4b",
  maroon: "#674a4f",
  mauve: "#674a4f",
  oak: "#bca088",
  cream: "#e0d8cd",
  sage: "#848d88",
  rose: "#a88784",
};
/** The floors, in the order they're offered: the light ones first. */
export const FLOOR_ORDER = ["cream", "oak", "sage", "rose", "plank", "plank-light", "graphite", "tile", "olive", "olive-tile", "maroon", "mauve"];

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

/**
 * Whether something this size, at x, y in pixels, stands inside a room's
 * walls: clear of the walls either side, its foot on the floor above the
 * front wall's two rows, its top half free to lean on the back wall (as a
 * desk's does).
 */
export function fitsIn([rx0, ry0, rx1, ry1]: Rect, x: number, y: number, w: number, h: number): boolean {
  return x >= (rx0 + 1) * TILE && x + w <= rx1 * TILE && y + h / 2 >= (ry0 + 2) * TILE && y + h <= (ry1 - 1) * TILE;
}

/**
 * How far a room's walls can come in and still keep everything standing in it
 * inside them: [the most its left wall can be, its top, the least its right
 * wall can be, its bottom], in tiles. Null when nothing stands in it.
 */
export function roomLimit(layout: OfficeLayout, id: string): Rect | null {
  const room = roomOf(layout, id);
  const inside = room ? itemsIn(layout, room.rect).filter((item) => !givesWay(item.item)) : [];
  if (!inside.length) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const item of inside) {
    const [w, h] = footprint(item);
    x0 = Math.min(x0, Math.floor(item.x / TILE) - 1);
    y0 = Math.min(y0, Math.floor((item.y + h / 2) / TILE) - 2);
    x1 = Math.max(x1, Math.ceil((item.x + w) / TILE));
    y1 = Math.max(y1, Math.ceil((item.y + h) / TILE) + 1);
  }
  return [x0, y0, x1, y1];
}

/** What a wall coming in takes away rather than stopping at: plants, lamps and rugs. */
export const givesWay = (item: string) => {
  const category = CATALOG_BY_ID.get(item)?.category;
  return category === "plants" || category === "decor";
};

/** The rooms with a way in from the hall, leaving one out: room to room, through doorways (plan.ts connections). */
function reachable(plan: Plan, without?: string): Set<string> {
  const rooms = plan.rooms.filter((room) => room.id !== without);
  const seen = new Set([plan.main]);
  const queue = rooms.filter((room) => room.id === plan.main);
  while (queue.length) {
    const from = queue.shift()!;
    for (const room of rooms) {
      if (seen.has(room.id)) continue;
      const wall = sharedWall(from.rect, room.rect);
      if (!wall || wall.to - wall.from + 1 < (room.door?.width ?? 2) + 2) continue;
      seen.add(room.id);
      queue.push(room);
    }
  }
  return seen;
}

/** The rooms that hang off this one: their only way to the hall is through it. They go where it goes. */
export function hangingOff(plan: Plan, id: string): string[] {
  if (id === plan.main) return [];
  const all = reachable(plan);
  const without = reachable(plan, id);
  return [...all].filter((one) => one !== id && !without.has(one));
}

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

/**
 * A room moved: what's in it goes with it, and anything the floor keeps for
 * it there; so do the rooms that hang off it (carry), and theirs.
 */
export function moveRoom(layout: OfficeLayout, id: string, rect: Rect, carry = true): OfficeLayout {
  const room = roomOf(layout, id);
  if (!room) return layout;
  const [dx, dy] = [rect[0] - room.rect[0], rect[1] - room.rect[1]];
  if (!dx && !dy && rect[2] === room.rect[2] && rect[3] === room.rect[3]) return layout;
  const going = new Set([id, ...(carry ? hangingOff(layout.plan, id) : [])]);
  const rooms = layout.plan.rooms.filter((one) => going.has(one.id));
  const moving = new Set(rooms.flatMap((one) => itemsIn(layout, one.rect).map((item) => item.id)));
  const to = (one: PlanRoom): Rect => (one.id === id ? rect : [one.rect[0] + dx, one.rect[1] + dy, one.rect[2] + dx, one.rect[3] + dy]);
  // What the floor keeps for a room (its walls' things, its sitting area, and people's changes to them) is keyed by
  // the room, not where it is: it goes along as it is, one of them moved somewhere in it too.
  const ofMoving = (key: string) => [...going].some((one) => key.startsWith(`room:${one}/`) || key.startsWith(`wall:${one}:`) || key.startsWith(`side:left:${one}:`) || key.startsWith(`side:right:${one}:`));
  const overrides = Object.fromEntries(
    Object.entries(layout.overrides).map(([key, change]) => [key, change.at && ofMoving(key) ? { ...change, at: [change.at[0] + dx * TILE, change.at[1] + dy * TILE] as [number, number] } : change]),
  );
  return settle(layout, {
    ...layout,
    plan: { ...layout.plan, rooms: layout.plan.rooms.map((one) => (going.has(one.id) ? { ...one, rect: to(one) } : one)) },
    items: shiftItems(layout.items, moving, dx * TILE, dy * TILE),
    overrides,
  });
}

/**
 * A room's own carpets, doorway and doors out are kept from its top-left
 * corner: when that corner moves (its top or left wall pulled), they're moved
 * back by as much, so they stay where they are in the world, and kept on the
 * room's new floor and walls.
 */
function resized(plan: Plan, room: PlanRoom, rect: Rect): PlanRoom {
  const [dx, dy] = [rect[0] - room.rect[0], rect[1] - room.rect[1]];
  const [w, h] = [rect[2] - rect[0], rect[3] - rect[1]];
  const next: PlanRoom = { ...room, rect };
  if (room.carpets) {
    const carpets = room.carpets
      .map(([x0, y0, x1, y1, floor]) => [Math.max(1, x0 - dx), Math.max(2, y0 - dy), Math.min(w - 1, x1 - dx), Math.min(h - 2, y1 - dy), floor] as [number, number, number, number, string])
      .filter(([x0, y0, x1, y1]) => x0 <= x1 && y0 <= y1);
    if (carpets.length) next.carpets = carpets;
    else delete next.carpets;
  }
  if (room.exits) {
    next.exits = room.exits.map((exit) => {
      const across = exit.side === "top" || exit.side === "bottom";
      const width = exit.width ?? 2;
      const [lo, hi] = across ? [1, w - width] : [4, h - 1 - width];
      return { ...exit, at: Math.min(hi, Math.max(lo, exit.at - (across ? dx : dy))) };
    });
  }
  if (room.door?.at !== undefined) {
    const at = room.door.at;
    // Which wall its doorway is in: the one shared with a room next to it that has the doorway's place along it.
    const wall = plan.rooms
      .filter((other) => other.id !== room.id)
      .map((other) => sharedWall(room.rect, other.rect))
      .find((one) => one && (one.across ? room.rect[0] : room.rect[1]) + at >= one.from - 1 && (one.across ? room.rect[0] : room.rect[1]) + at <= one.to);
    if (wall) next.door = { ...room.door, at: Math.max(0, at - (wall.across ? dx : dy)) };
  }
  return next;
}

/**
 * After rooms moved or grew: a path off a door out goes with the door, and
 * what stood outside where the building now is (a tree the hall grew over, or
 * grew up to) is cleared away. Then the meeting room's spots, worked out again.
 */
function settle(before: OfficeLayout, next: OfficeLayout): OfficeLayout {
  const patios = (layout: OfficeLayout) =>
    new Map(layout.plan.rooms.flatMap((room) => (room.exits ?? []).map((exit, n) => [`${room.id}/${n}`, exitPatio(room.rect, exit)] as const)));
  const [was, now] = [patios(before), patios(next)];
  const near = ([x, y]: [number, number], [x0, y0, x1, y1]: Rect) => Math.max(x0 - x, 0, x - x1) <= 1.5 && Math.max(y0 - y, 0, y - y1) <= 1.5;
  const paving = next.plan.paving?.map((area) => {
    if (!("path" in area)) return area;
    const door = [...was].find(([, patio]) => near(area.path[0], patio))?.[0];
    const [from, to] = [door && was.get(door), door && now.get(door)];
    if (!from || !to || (from[0] === to[0] && from[1] === to[1])) return area;
    return { ...area, path: area.path.map(([x, y]) => [x + to[0] - from[0], y + to[1] - from[1]] as [number, number]) };
  });
  const covered = (layout: OfficeLayout, [x, y]: [number, number]) =>
    layout.plan.rooms.some(({ rect: [x0, y0, x1, y1] }) => x >= x0 && x <= x1 && y >= y0 && y <= y1) ||
    [...patios(layout).values()].some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  const foot = (item: LayoutItem): [number, number] => {
    const [w, h] = footprint(item);
    return [Math.floor((item.x + w / 2) / TILE), Math.floor((item.y + h - 1) / TILE)];
  };
  // Or whose picture now reaches over the building: a tree by a wall the hall grew up to.
  const overs = (layout: OfficeLayout, item: LayoutItem) => {
    const [w, h] = footprint(item);
    const [l, t, r, b] = [item.x / TILE, item.y / TILE, (item.x + w) / TILE, (item.y + h) / TILE];
    return layout.plan.rooms.some(({ rect: [x0, y0, x1, y1] }) => l < x1 + 1 && r > x0 && t < y1 + 1 && b > y0);
  };
  // Anything that stood out on the grounds: a tree, or a planter or bench someone put outside. Where it stood
  // before is where it was then (what a room carried went with it, and was indoors), not where it is now.
  const earlier = new Map(before.items.map((item) => [item.id, item]));
  const gone = (item: LayoutItem) => {
    const then = earlier.get(item.id) ?? item;
    return (covered(next, foot(item)) && !covered(before, foot(then))) || (overs(next, item) && !overs(before, then));
  };
  const items = next.items.filter((item) => !gone(item));
  return withAnchors({ ...next, ...(paving ? { plan: { ...next.plan, paving } } : {}), items: items.length === next.items.length ? next.items : items });
}

/**
 * A room made bigger or smaller. Its walls carry the rooms off them: moving
 * the hall's top wall up moves every room above it up as far, so they stay
 * against it; a room's, the rooms hanging off it on that side.
 */
export function resizeRoom(layout: OfficeLayout, id: string, rect: Rect): OfficeLayout {
  const room = roomOf(layout, id);
  if (!room) return layout;
  // A plant or a lamp a wall comes in over goes: it doesn't hold a wall back.
  const left = new Set(
    itemsIn(layout, room.rect)
      .filter((item) => givesWay(item.item) && !fitsIn(rect, item.x, item.y, ...footprint(item)))
      .map((item) => item.id),
  );
  if (left.size) layout = { ...layout, items: layout.items.filter((item) => !left.has(item.id)) };
  let next: OfficeLayout = { ...layout, plan: { ...layout.plan, rooms: layout.plan.rooms.map((one) => (one.id === id ? resized(layout.plan, one, rect) : one)) } };
  // The rooms beyond a wall that moves go with it, each as far as the wall it's against. For the hall: the rooms
  // against it, and those hanging off them going as their room goes (one beyond that line but off a room beside
  // the hall stays with that room). For a room: those hanging off it.
  const groups: Array<{ lead: PlanRoom; rooms: string[] }> =
    id === layout.plan.main
      ? layout.plan.rooms.filter((one) => one.id !== id && sharedWall(room.rect, one.rect)).map((one) => ({ lead: one, rooms: [one.id, ...hangingOff(layout.plan, one.id)] }))
      : hangingOff(layout.plan, id).map((one) => ({ lead: roomOf(layout, one)!, rooms: [one] }));
  const [ox0, oy0, ox1, oy1] = room.rect;
  const [nx0, ny0, nx1, ny1] = rect;
  const moved = new Set<string>();
  for (const { lead, rooms } of groups) {
    const [x0, y0, x1, y1] = lead.rect;
    let dx = 0;
    let dy = 0;
    if (y1 <= oy0 + 1) dy = ny0 - oy0;
    else if (y0 >= oy1 - 1) dy = ny1 - oy1;
    else if (x1 <= ox0) dx = nx0 - ox0;
    else if (x0 >= ox1) dx = nx1 - ox1;
    if (!dx && !dy) continue;
    // Each moved once, by itself: none is carried by another as well.
    for (const one of rooms) {
      const other = roomOf(layout, one);
      if (!other || moved.has(one)) continue;
      moved.add(one);
      const [a0, b0, a1, b1] = other.rect;
      next = moveRoom(next, one, [a0 + dx, b0 + dy, a1 + dx, b1 + dy], false);
    }
  }
  return settle(layout, next);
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
    const one: LayoutItem = { id: newId(slug(item), taken), item, x: (rect[0] + tx) * TILE, y: (rect[1] + ty) * TILE, ...(isDesk(item) ? { size: { cols: 1, sides: 1 } } : {}) };
    taken.add(one.id);
    return one;
  });
  const room: PlanRoom = { id, kind: preset.kind, rect, floor: preset.floor };
  // What stood on the grounds where it goes is cleared away first (settle), then what comes with it put in.
  const built = settle(layout, { ...layout, plan: { ...layout.plan, rooms: [...layout.plan.rooms, room] } });
  return { layout: { ...built, items: [...built.items, ...items] }, id };
}

// ---------- things on the floor ----------

export function addItem(layout: OfficeLayout, item: string, x: number, y: number): { layout: OfficeLayout; id: string } {
  const taken = new Set(layout.items.map((one) => one.id));
  const id = newId(slug(item), taken);
  const one: LayoutItem = { id, item, x, y, ...(isDesk(item) ? { size: { cols: 1, sides: 1 } } : {}) };
  // A meeting table comes with its chairs, as a desk does: behind it facing you, and in front with their backs to you.
  const chairs = isTable(item) ? tableSeats(one, ["chair-black-mesh", "chair-black-back"], taken) : [];
  return { layout: withAnchors({ ...layout, items: [...layout.items, ...chairs, one] }), id };
}

/** Chairs along both sides of a table, where they're drawn up to it: `kinds` is the one behind it and the one in front. */
function tableSeats(table: LayoutItem, [behind, front]: [string, string], taken: Set<string>): LayoutItem[] {
  const [, h] = footprint(table);
  const sides: Array<[string, number]> = [
    [behind, table.y + TILE - footprint(behind)[1]],
    [front, table.y + h - TILE],
  ];
  return sides.flatMap(([item, y]) =>
    chairPlaces(tableCols(table)).map((tile) => {
      const id = newId(slug(item), taken);
      taken.add(id);
      return { id, item, x: table.x + STRETCH.cap + tile * STRETCH.step, y };
    }),
  );
}

const attached = new WeakMap<OfficeLayout, Map<string, string>>();
/** Each chair drawn up to a meeting table, and its table: in the editor they're one thing, picked, moved, copied and taken away together. */
export function chairsAtTables(layout: OfficeLayout): Map<string, string> {
  let found = attached.get(layout);
  if (!found) {
    found = new Map();
    for (const table of layout.items) if (isTable(table.item)) for (const chair of tableChairs(layout, table).flat()) found.set(chair.id, table.id);
    attached.set(layout, found);
  }
  return found;
}

/** What's picked when this is: a chair at a table is its table. */
export const ownerOf = (layout: OfficeLayout, id: string) => chairsAtTables(layout).get(id) ?? id;

/** These, and the chairs drawn up to any table among them. */
export function withChairs(layout: OfficeLayout, ids: string[]): string[] {
  const chosen = new Set(ids);
  const chairs = [...chairsAtTables(layout)].filter(([chair, table]) => chosen.has(table) && !chosen.has(chair)).map(([chair]) => chair);
  return chairs.length ? [...ids, ...chairs] : ids;
}

export function moveItems(layout: OfficeLayout, ids: string[], dx: number, dy: number): OfficeLayout {
  if (!dx && !dy) return layout;
  return withAnchors({ ...layout, items: shiftItems(layout.items, new Set(withChairs(layout, ids)), dx, dy) });
}

export function deleteItems(layout: OfficeLayout, ids: string[]): OfficeLayout {
  const gone = new Set(withChairs(layout, ids));
  return withAnchors({ ...layout, items: layout.items.filter((item) => !gone.has(item.id)) });
}

/** Copies, a step to the right of the originals (below, when that's off the grounds). */
/** Copies, put down beside the originals where nothing else stands, in the same room. */
export function duplicateItems(layout: OfficeLayout, picked: string[]): { layout: OfficeLayout; ids: string[] } {
  // A table's chairs are copied with it; what's picked afterwards is the copies of what was picked.
  const ids = withChairs(layout, picked);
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
  return { layout: withAnchors({ ...layout, items: [...layout.items, ...copies] }), ids: copies.filter((_, i) => picked.includes(chosen[i].id)).map((copy) => copy.id) };
}

const isRug = (item: string) => CATALOG_BY_ID.get(item)?.mount === "rug";

/**
 * What's carried when these are moved: them, and whatever stands on a rug
 * among them (its feet on the rug), so a sitting area moves as one. A thing
 * on a rug moved by itself goes alone.
 */
export function withWhatsOnRugs(layout: OfficeLayout, ids: string[]): string[] {
  const rugs = layout.items.filter((item) => ids.includes(item.id) && isRug(item.item));
  if (!rugs.length) return ids;
  const on = layout.items.filter((item) => {
    if (ids.includes(item.id) || isRug(item.item)) return false;
    const [w, h] = footprint(item);
    const [fx, fy] = [item.x + w / 2, item.y + h - 1];
    return rugs.some((rug) => {
      const [rw, rh] = footprint(rug);
      return fx >= rug.x && fx < rug.x + rw && fy >= rug.y && fy < rug.y + rh;
    });
  });
  return [...ids, ...on.map((item) => item.id)];
}

/** The same for what the office set out by itself: its sitting area's rug carries its table and chairs. */
export function piecesWithRug(keys: string[], key: string): string[] {
  if (!key.endsWith("/rug")) return [key];
  const area = key.slice(0, -"rug".length);
  return [key, ...keys.filter((one) => one !== key && one.startsWith(area) && !one.slice(area.length).includes("/"))];
}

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

/**
 * A table at a new length, its left end moved by `dx` when it grew or shrank
 * on the left. The chairs along its sides go with it: each side that had
 * chairs gets them again along the new length, two tiles apart from end to
 * end, in the chairs it had (a new one like the last), so a longer table
 * seats more and a shorter one fewer.
 */
export function resizeTable(layout: OfficeLayout, id: string, cols: number, dx: number): OfficeLayout {
  const n = Math.max(STRETCH.min, Math.min(STRETCH.max, Math.round(cols)));
  const table = layout.items.find((item) => item.id === id && isTable(item.item));
  if (!table) return layout;
  const resized = { ...table, x: table.x + dx, size: { cols: n, sides: 1 } };
  const sides = tableChairs(layout, table);
  const gone = new Set(sides.flat().map((chair) => chair.id));
  const taken = new Set(layout.items.map((item) => item.id));
  const places = chairPlaces(n).map((tile) => resized.x + STRETCH.cap + tile * STRETCH.step);
  const seated = sides.flatMap((chairs) =>
    places.map((x, i): LayoutItem => {
      const was = chairs[i];
      if (was) return { ...was, x };
      const one: LayoutItem = { id: newId(slug(chairs.at(-1)!.item), taken), item: chairs.at(-1)!.item, x, y: chairs[0].y };
      taken.add(one.id);
      return one;
    }),
  );
  return withAnchors({
    ...layout,
    items: [...layout.items.filter((item) => !gone.has(item.id)).map((item) => (item.id === id ? resized : item)), ...seated],
  });
}

/** The chairs drawn up to a table, behind it and in front, each side left to right; a side with none is left out. */
export function tableChairs(layout: OfficeLayout, table: LayoutItem): LayoutItem[][] {
  const [w, h] = footprint(table);
  const chairs = layout.items.filter((item) => {
    if (item.id === table.id || CATALOG_BY_ID.get(item.item)?.category !== "seating") return false;
    const [cw] = footprint(item);
    return cw <= TILE && item.x >= table.x && item.x + cw <= table.x + w;
  });
  const behind = chairs.filter((chair) => {
    const bottom = chair.y + footprint(chair)[1];
    return bottom > table.y && bottom <= table.y + h / 2;
  });
  const front = chairs.filter((chair) => chair.y >= table.y + h / 2 && chair.y <= table.y + h);
  return [behind, front].filter((side) => side.length).map((side) => side.sort((a, b) => a.x - b.x));
}

/** Where chairs go along a table so many tiles long, by tile: two apart, the first and last a tile in from its ends. */
export function chairPlaces(cols: number): number[] {
  const count = Math.ceil(cols / 2);
  if (count === 1) return [Math.floor((cols - 1) / 2)];
  return Array.from({ length: count }, (_, i) => Math.round((i * (cols - 1)) / (count - 1)));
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
