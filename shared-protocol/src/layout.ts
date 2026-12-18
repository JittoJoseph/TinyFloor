// An office's own layout (docs/customization.md, "Layouts"): its rooms (a
// plan, plan.ts), what's placed on its floor, and what's been taken away or
// moved of what the office fills in by itself. The office editor makes one;
// the office's room keeps it and the floor it makes (map.ts Floor), worked out
// the way the lab works out Campus (build/), so it's the same floor wherever
// it's drawn. An office that never changed its layout is on Campus.
//
// Heavy (the catalog and the generator): only the editor and the rooms load
// it, never the floor itself, which is handed the floor ready made.

import itemsJson from "./catalog/items.json";
import artJson from "./catalog/art.json";
import campusLayout from "./catalog/layouts/campus.json";
import campusShell from "./catalog/shells/campus.json";
import { bake, buildFloor, checkTemplate } from "./build/floor.js";
import { compileFloor } from "./build/compile.js";
import { isStretchy, STRETCH } from "./build/catalog.js";
import { FLOORS, TILE, WALLS } from "./shell";
import { MAX_GROUNDS } from "./plan";
import { planShell, type Exit, type Plan, type PlanRoom, type Rect, type RoomKind, type Side } from "./plan";
import type { Floor } from "./map";

export interface LayoutItem {
  id: string;
  item: string;
  /** Its top left, in pixels, on whole tiles. */
  x: number;
  y: number;
  /** A desk's: how many in a row and on how many sides (always one by one: single desks). A meeting table's: how many middle tiles it has (cols). */
  size?: { cols: number; sides: number };
  /** What fills a slot: a desk's chair, by "front-0". */
  choose?: Record<string, string>;
  salt?: number;
}

/** Something the office fills in by itself (along a wall, a sitting area), taken away, moved or swapped, by its key. */
export interface LayoutOverride {
  hidden?: true;
  at?: [number, number];
  item?: string;
}

export interface LayoutAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutAnchors {
  /** The main meeting room: walking in joins the office's call. */
  zones?: Array<LayoutAnchor & { name: string }>;
  /** Its table, sat round. */
  table?: LayoutAnchor;
  /** The spot on its wall the floor keeps for the whiteboard. */
  whiteboard?: LayoutAnchor;
}

export interface OfficeLayout {
  plan: Plan;
  items: LayoutItem[];
  overrides: Record<string, LayoutOverride>;
  seed: number;
  anchors: LayoutAnchors;
}

export interface CatalogItem {
  id: string;
  name: string;
  category: string;
  mount?: string;
  sprite: unknown;
  sortY?: number;
  colliders?: Array<[number, number, number, number]>;
  seats?: Array<{ x: number; y: number; dir: string }>;
  cluster?: { finish: string; step?: number; style?: string };
  givesWay?: boolean;
  [more: string]: unknown;
}

export const CATALOG = itemsJson as unknown as { items: CatalogItem[] };
export const CATALOG_BY_ID: Map<string, CatalogItem> = new Map(CATALOG.items.map((item) => [item.id, item]));
/** Each atlas item's own pixels in its frame: [left, top, right, bottom]. */
export const ART = artJson as unknown as Record<string, [number, number, number, number]>;

/** Room for this much on one floor: Campus has about 200, most of them its trees. */
export const MAX_ITEMS = 600;
export const MAX_ROOMS = 24;
const MAX_OVERRIDES = 800;

export const ROOM_KINDS: RoomKind[] = ["open", "meeting", "kitchen", "lounge", "library", "quiet"];
/** The floors a room can have. */
export const ROOM_FLOORS = Object.keys(FLOORS);
/** The walls inside: one for the whole office. Outside they're brick. */
export const INSIDE_WALLS = Object.keys(WALLS).filter((wall) => wall !== "brick");

/** Desks are single desks: one person, their chair, their setup. One wood each, which whoever has it can change. */
export const DESK_ITEMS = ["desk-single-maple", "desk-single-oak", "desk-single-beech", "desk-single-white"];
/** The categories of what can be put on the floor: not what hangs on a wall or stands on a desk (the office does those). */
const PLACEABLE = new Set(["tables", "seating", "storage", "plants", "decor", "kitchen", "tech", "structure", "outside"]);

/** Whether an admin can put this on the floor. */
export function placeable(id: string): boolean {
  const item = CATALOG_BY_ID.get(id);
  if (!item) return false;
  if (DESK_ITEMS.includes(id)) return true;
  // Trees, bushes, flowers and stones only ever grow: the grounds generate them round the building (build/floor.js).
  if (item.cluster || item.generated || item.givesWay) return false;
  return PLACEABLE.has(item.category) && (item.mount === "floor" || item.mount === "rug");
}

/** Campus as a layout: where every office starts. */
export const CAMPUS_LAYOUT: OfficeLayout = {
  plan: campusShell.plan as unknown as Plan,
  items: campusLayout.items as LayoutItem[],
  overrides: (campusLayout.overrides ?? {}) as Record<string, LayoutOverride>,
  seed: campusLayout.seed,
  anchors: campusLayout.anchors as LayoutAnchors,
};

/** The shell a layout's plan draws, with the plan, as the generator wants it. */
export function layoutShell(layout: OfficeLayout) {
  const { problems, doors, patios, ...shell } = planShell(layout.plan);
  return { shell: { id: "campus", name: "Campus", ...shell, plan: layout.plan }, problems, doors, patios };
}

const asGenerator = (layout: OfficeLayout) => ({ id: "campus", name: "Campus", ...layout });

/** Everything on a layout's floor, as the editor draws it: [{ key, item, x, y, depth, … }] in draw order. */
export function layoutPieces(layout: OfficeLayout, shell = layoutShell(layout).shell) {
  return buildFloor(CATALOG_BY_ID, shell, asGenerator(layout));
}

// ---------- the grounds (grounds.ts) ----------

export { buildingBounds, fitGrounds, GROUND_MARGIN, MAX_GROUNDS } from "./grounds";

/** A layout baked into a template (the lab's, templates/), its version this one. */
export function layoutTemplate(layout: OfficeLayout, version: number) {
  return bake(CATALOG_BY_ID, layoutShell(layout).shell, asGenerator(layout), { version, theme: "startup" });
}

/** A layout's floor: what the floor draws and the room checks. */
export function layoutFloor(layout: OfficeLayout, version: number): Floor {
  return compileFloor(CATALOG, layoutTemplate(layout, version), ART);
}

/** Something stopping a layout from being an office anyone can work in, and where it is. */
export interface LayoutProblem {
  code:
    | "noMeeting"
    | "noDesks"
    | "deskBlocked"
    | "deskOverlap"
    | "seatOverlap"
    | "onWall"
    | "deskUnreachable"
    | "meetingUnreachable"
    | "closedOff"
    | "roomNoWayIn"
    | "roomOverlap"
    | "roomOffGrounds"
    | "roomTooSmall"
    | "doorOut"
    | "walls"
    | "other";
  room?: string;
  /** A desk's key: its bank's, then its side and place ("d-x7k2/front-0"). */
  desk?: string;
  tile?: [number, number];
}

/**
 * A desk put down on another one. Desks side by side share their divider (a
 * few pixels of each other's picture), so only more than half a tile counts.
 */
function stackedDesk(layout: OfficeLayout): string | null {
  const desks = layout.items.filter((item) => DESK_ITEMS.includes(item.item));
  const boxes = desks.map(deskBox);
  for (let i = 0; i < desks.length; i++) for (let j = i + 1; j < desks.length; j++) if (deskOnDesk(boxes[i], boxes[j])) return desks[j].id;
  return null;
}

/** A desk's top, where it is: what can't overlap another's. */
const deskBox = (item: LayoutItem) => {
  const frame = `desks-single-${item.item.slice("desk-single-".length)}-1-n4`;
  const [l, t, r, b] = ART[frame] ?? [0, 0, 32, 32];
  return { x0: item.x + l, y0: item.y + t, x1: item.x + r, y1: item.y + b };
};
type Box = ReturnType<typeof deskBox>;
const deskOnDesk = (a: Box, b: Box) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 16 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 16;

type Shell = ReturnType<typeof layoutShell>["shell"];
/** The wall tile a piece stands on, if it does: under its base (its colliders) or where someone would sit in it. */
function wallUnder(piece: { item: CatalogItem; x: number; y: number }, wall: (x: number, y: number) => boolean): [number, number] | null {
  const spots: Array<[number, number]> = (piece.item.seats ?? []).map((seat: { x: number; y: number }) => [piece.x + seat.x, piece.y + seat.y]);
  for (const [cx, cy, w, h] of piece.item.colliders ?? []) {
    for (let y = cy; y < cy + h; y += 8) for (let x = cx; x < cx + w; x += 8) spots.push([piece.x + x, piece.y + y]);
  }
  return spots.map(([x, y]) => [Math.floor(x / TILE), Math.floor(y / TILE)] as [number, number]).find(([x, y]) => wall(x, y)) ?? null;
}
const wallsOf = (shell: Shell) => (x: number, y: number) => shell.legend[shell.rows[y]?.[x] ?? ""]?.kind === "wall";


/**
 * Something put down standing on a wall: where its base is solid (its
 * colliders) or where someone would sit in it, a wall tile. A room made
 * smaller round its furniture leaves it there. Where the first one is.
 */
function onWall(layout: OfficeLayout, shell: Shell): [number, number] | null {
  const wall = wallsOf(shell);
  for (const piece of layoutPieces(layout, shell)) {
    if (!piece.entry || piece.item.mount === "wall") continue;
    const spot = wallUnder(piece, wall);
    if (spot) return spot;
  }
  return null;
}

const tileIn = (text: string): [number, number] | undefined => {
  const found = text.match(/(\d+),(\d+)/);
  return found ? [Number(found[1]), Number(found[2])] : undefined;
};

/** The plan's problems and the floor's (build/floor.js checkTemplate), each said once, with where. */
export function layoutProblems(layout: OfficeLayout): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const { problems: plan, shell } = layoutShell(layout);
  for (const text of plan) {
    const room = text.match(/^the ([a-z0-9-]+)/)?.[1];
    if (text.includes("runs off the grounds")) problems.push({ code: "roomOffGrounds", room });
    else if (text.includes("too small")) problems.push({ code: "roomTooSmall", room });
    else if (text.includes("overlap")) problems.push({ code: "roomOverlap", room });
    else if (text.includes("no way in") || text.includes("too short for its doorway")) problems.push({ code: "roomNoWayIn", room });
    else if (text.includes("door out") || text.includes("paving off")) problems.push({ code: "doorOut", room });
    else problems.push({ code: "other", room });
  }
  // A plan that can't be built can't be walked either: its own problems are the ones to fix first.
  if (problems.length) return problems;
  const stacked = stackedDesk(layout);
  if (stacked) problems.push({ code: "deskOverlap", desk: stacked });
  const walled = onWall(layout, shell);
  if (walled) problems.push({ code: "onWall", tile: walled });
  const template = layoutTemplate(layout, 1);
  for (const full of checkTemplate(CATALOG_BY_ID, template)) {
    const text = full.replace(/^template [^:]+: /, "");
    const desk = text.match(/^desk (\S+)/)?.[1];
    if (text.includes("has two seats")) problems.push({ code: "seatOverlap", tile: tileIn(text) });
    else if (text.includes("no meeting room") || text.includes("whiteboard")) problems.push({ code: "noMeeting" });
    else if (text === "has no desks") problems.push({ code: "noDesks" });
    else if (desk && text.includes("nowhere to arrive")) problems.push({ code: "deskBlocked", desk });
    else if (desk && text.includes("can't be walked to")) problems.push({ code: "deskUnreachable", desk });
    else if (text.includes("meeting room can't be walked into")) problems.push({ code: "meetingUnreachable" });
    else if (text.includes("tiles from")) problems.push({ code: "closedOff", tile: tileIn(text.replace(/^the \d+ tiles/, "")) });
    else if (/wall/.test(text)) problems.push({ code: "walls", tile: tileIn(text) });
    else problems.push({ code: "other" });
  }
  return problems;
}

// ---------- what's sent in ----------

const isInt = (value: unknown, lo = -Infinity, hi = Infinity): value is number => Number.isInteger(value) && (value as number) >= lo && (value as number) <= hi;
const isId = (value: unknown, max = 40): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]*$/.test(value) && value.length <= max;
const isRect = (value: unknown, w: number, h: number): value is Rect =>
  Array.isArray(value) && value.length === 4 && isInt(value[0], 0, w - 1) && isInt(value[1], 0, h - 1) && isInt(value[2], 0, w - 1) && isInt(value[3], 0, h - 1) && value[0] < value[2] && value[1] < value[3];
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const SIDES: Side[] = ["top", "bottom", "left", "right"];

function cleanAnchor(value: unknown, maxW: number, maxH: number): LayoutAnchor | null {
  if (!isObject(value)) return null;
  const { x, y, width, height } = value;
  if (!isInt(x, 0, maxW) || !isInt(y, 0, maxH) || !isInt(width, 1, maxW) || !isInt(height, 1, maxH)) return null;
  return { x, y, width, height };
}

function cleanRoom(value: unknown, w: number, h: number): PlanRoom | null {
  if (!isObject(value) || !isId(value.id, 32) || !ROOM_KINDS.includes(value.kind as RoomKind) || !isRect(value.rect, w, h)) return null;
  if (typeof value.floor !== "string" || !ROOM_FLOORS.includes(value.floor)) return null;
  const room: PlanRoom = { id: value.id, kind: value.kind as RoomKind, rect: [...value.rect] as Rect, floor: value.floor };
  if (value.door !== undefined) {
    if (!isObject(value.door)) return null;
    const door: PlanRoom["door"] = {};
    if (value.door.width !== undefined) {
      if (!isInt(value.door.width, 1, 6)) return null;
      door.width = value.door.width;
    }
    if (value.door.at !== undefined) {
      if (!isInt(value.door.at, 0, Math.max(w, h))) return null;
      door.at = value.door.at;
    }
    room.door = door;
  }
  if (value.carpets !== undefined) {
    if (!Array.isArray(value.carpets) || value.carpets.length > 8) return null;
    const carpets: NonNullable<PlanRoom["carpets"]> = [];
    for (const carpet of value.carpets) {
      if (!Array.isArray(carpet) || carpet.length !== 5 || !carpet.slice(0, 4).every((n) => isInt(n, 0, Math.max(w, h))) || !ROOM_FLOORS.includes(carpet[4])) return null;
      carpets.push([carpet[0], carpet[1], carpet[2], carpet[3], carpet[4]]);
    }
    room.carpets = carpets;
  }
  if (value.exits !== undefined) {
    if (!Array.isArray(value.exits) || value.exits.length > 4) return null;
    const exits: Exit[] = [];
    for (const exit of value.exits) {
      if (!isObject(exit) || !SIDES.includes(exit.side as Side) || !isInt(exit.at, 0, Math.max(w, h))) return null;
      const clean: Exit = { side: exit.side as Side, at: exit.at };
      if (exit.width !== undefined) {
        if (!isInt(exit.width, 1, 6)) return null;
        clean.width = exit.width;
      }
      if (exit.patio !== undefined) {
        if (!isObject(exit.patio) || !isInt(exit.patio.out, 1, 16) || !isInt(exit.patio.along, 1, 24)) return null;
        clean.patio = { out: exit.patio.out, along: exit.patio.along };
      }
      exits.push(clean);
    }
    room.exits = exits;
  }
  return room;
}

/**
 * A layout as sent in, checked through: every number a whole one and on the
 * grounds, every item one an admin can put down, nothing over the limits. The
 * layout itself, cleaned of anything it doesn't need, or null when it isn't one.
 * Whether it makes an office anyone can work in is layoutProblems'.
 */
export function cleanLayout(value: unknown): OfficeLayout | null {
  if (!isObject(value) || !isObject(value.plan) || !Array.isArray(value.items) || !isObject(value.anchors)) return null;
  const plan = value.plan;
  // Grounds smaller than the least there are now (MIN_GROUNDS) came from before it: they're taken, and grow on the next change.
  if (!Array.isArray(plan.size) || !isInt(plan.size[0], 16, MAX_GROUNDS[0]) || !isInt(plan.size[1], 16, MAX_GROUNDS[1]) || !isId(plan.main, 32)) return null;
  const [w, h] = plan.size as [number, number];
  if (plan.at !== undefined && (!Array.isArray(plan.at) || plan.at.length !== 2 || !isInt(plan.at[0], -4096, 4096) || !isInt(plan.at[1], -4096, 4096))) return null;
  if (!Array.isArray(plan.rooms) || !plan.rooms.length || plan.rooms.length > MAX_ROOMS) return null;
  const rooms: PlanRoom[] = [];
  for (const one of plan.rooms) {
    const room = cleanRoom(one, w, h);
    if (!room || rooms.some((other) => other.id === room.id)) return null;
    rooms.push(room);
  }
  if (!rooms.some((room) => room.id === plan.main)) return null;
  const walls = isObject(plan.walls) ? plan.walls : null;
  if (!walls || typeof walls.inside !== "string" || !INSIDE_WALLS.includes(walls.inside)) return null;
  const paving: NonNullable<Plan["paving"]> = [];
  if (plan.paving !== undefined) {
    if (!Array.isArray(plan.paving) || plan.paving.length > 16) return null;
    for (const area of plan.paving) {
      if (isObject(area) && isRect(area.rect, w, h)) paving.push({ rect: [...area.rect] as Rect });
      else if (
        isObject(area) &&
        Array.isArray(area.path) &&
        area.path.length >= 2 &&
        area.path.length <= 16 &&
        area.path.every((point) => Array.isArray(point) && point.length === 2 && point.every((n) => typeof n === "number" && n >= -4 && n <= Math.max(w, h) + 4)) &&
        typeof area.radius === "number" &&
        area.radius >= 0.5 &&
        area.radius <= 3
      )
        paving.push({ path: area.path.map((point: number[]) => [point[0], point[1]] as [number, number]), radius: area.radius });
      else return null;
    }
  }
  const at = Array.isArray(plan.at) && (plan.at[0] || plan.at[1]) ? ([plan.at[0], plan.at[1]] as [number, number]) : null;
  const cleanPlan: Plan = { size: [w, h], ...(at ? { at } : {}), main: plan.main, rooms, walls: { inside: walls.inside, outside: "brick" }, ...(paving.length ? { paving } : {}) };

  if (value.items.length > MAX_ITEMS) return null;
  const items: LayoutItem[] = [];
  const ids = new Set<string>();
  for (const entry of value.items) {
    // A tree or bush put down from before the grounds grew their own: they do now, so it goes.
    if (isObject(entry) && typeof entry.item === "string" && CATALOG_BY_ID.get(entry.item)?.givesWay) continue;
    if (!isObject(entry) || !isId(entry.id) || ids.has(entry.id) || typeof entry.item !== "string" || !placeable(entry.item)) return null;
    // A tree by the edge stands off it, its canopy hanging over the grounds.
    if (!isInt(entry.x, -4 * TILE, w * TILE) || !isInt(entry.y, -4 * TILE, h * TILE) || entry.x % TILE || entry.y % TILE) return null;
    ids.add(entry.id);
    const item: LayoutItem = { id: entry.id, item: entry.item, x: entry.x, y: entry.y };
    if (DESK_ITEMS.includes(entry.item)) item.size = { cols: 1, sides: 1 };
    // A meeting table made to measure: how many middle tiles it has.
    else if (entry.size !== undefined && isStretchy(CATALOG_BY_ID.get(entry.item))) {
      if (!isObject(entry.size) || !isInt(entry.size.cols, STRETCH.min, STRETCH.max)) return null;
      item.size = { cols: entry.size.cols, sides: 1 };
    }
    if (entry.choose !== undefined) {
      if (!isObject(entry.choose) || Object.keys(entry.choose).length > 4) return null;
      const choose: Record<string, string> = {};
      for (const [slot, chosen] of Object.entries(entry.choose)) {
        if (!/^(front|back)-\d$/.test(slot) || typeof chosen !== "string" || !CATALOG_BY_ID.has(chosen)) return null;
        choose[slot] = chosen;
      }
      item.choose = choose;
    }
    if (entry.salt !== undefined) {
      if (!isInt(entry.salt, 0, 1e9)) return null;
      item.salt = entry.salt;
    }
    items.push(item);
  }

  const overrides: Record<string, LayoutOverride> = {};
  if (value.overrides !== undefined) {
    if (!isObject(value.overrides) || Object.keys(value.overrides).length > MAX_OVERRIDES) return null;
    for (const [key, change] of Object.entries(value.overrides)) {
      if (key.length > 80 || !isObject(change)) return null;
      const clean: LayoutOverride = {};
      if (change.hidden === true) clean.hidden = true;
      if (change.at !== undefined) {
        if (!Array.isArray(change.at) || change.at.length !== 2 || !isInt(change.at[0], -4 * TILE, w * TILE) || !isInt(change.at[1], -4 * TILE, h * TILE)) return null;
        clean.at = [change.at[0], change.at[1]];
      }
      if (change.item !== undefined) {
        if (typeof change.item !== "string" || !CATALOG_BY_ID.has(change.item)) return null;
        clean.item = change.item;
      }
      if (!Object.keys(clean).length) return null;
      overrides[key] = clean;
    }
  }

  if (!isInt(value.seed, 0, 2 ** 31)) return null;
  const anchors: LayoutAnchors = {};
  const [pw, ph] = [w * TILE, h * TILE];
  if (value.anchors.zones !== undefined) {
    if (!Array.isArray(value.anchors.zones) || value.anchors.zones.length > 4) return null;
    anchors.zones = [];
    for (const zone of value.anchors.zones) {
      const rect = cleanAnchor(zone, pw, ph);
      if (!rect || !isObject(zone) || !isId(zone.name, 24)) return null;
      anchors.zones.push({ name: zone.name, ...rect });
    }
  }
  for (const name of ["table", "whiteboard"] as const) {
    if (value.anchors[name] === undefined) continue;
    const rect = cleanAnchor(value.anchors[name], pw, ph);
    if (!rect) return null;
    anchors[name] = rect;
  }
  return { plan: cleanPlan, items, overrides, seed: value.seed, anchors };
}
