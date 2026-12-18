// An office's grounds: its building and the land kept round it
// (GROUND_MARGIN), and wherever something put out on the grounds stands. They
// grow as rooms go further out and give back only empty land; the grid's
// place in the world (plan.at) moves with them, so nothing on the floor does.
//
// Light (the catalog's items, not the generator): the editor fits every
// change to its grounds as it's made.

import itemsJson from "./catalog/items.json";
import { spriteSize } from "./build/catalog.js";
import { exitPatio, GROUND_MARGIN, MAX_GROUNDS, type Plan, type Rect } from "./plan";
import { TILE } from "./shell";
import type { LayoutAnchor, LayoutAnchors, LayoutItem, LayoutOverride, OfficeLayout } from "./layout";

export { GROUND_MARGIN, MAX_GROUNDS };

const ITEMS = new Map((itemsJson as unknown as { items: Array<{ id: string; sprite?: unknown; sortY?: number }> }).items.map((item) => [item.id, item]));

/**
 * The fewest grounds an office can have, in tiles: Campus's building and the
 * margin round it. A small office sits in the middle of them; one that
 * outgrows them takes more.
 */
export const MIN_GROUNDS: [number, number] = [82, 58];
/** How far off the middle a small office can be on its grounds before they're moved round it again, in tiles. */
const SLACK = 4;
/** How far something on the floor can stand off the grounds' edge, its top left: a tree by it, its canopy hanging over. */
const OVERHANG = 4 * TILE;

/** The building, in tiles: its rooms, and the patios and paved patches off them. Paths aren't (they lead off the grounds). */
export function buildingBounds(plan: Plan): Rect | null {
  const rects: Rect[] = plan.rooms.map((room) => room.rect);
  for (const room of plan.rooms) for (const exit of room.exits ?? []) rects.push(exitPatio(room.rect, exit));
  for (const area of plan.paving ?? []) if ("rect" in area) rects.push(area.rect);
  if (!rects.length) return null;
  return [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
}

/** Where something put on the floor stands, in tiles: under the middle of its foot. */
function footTile(item: LayoutItem): [number, number] {
  const entry = ITEMS.get(item.item);
  const [w, h] = entry?.sprite ? spriteSize(entry.sprite) : [TILE, TILE];
  return [Math.floor((item.x + w / 2) / TILE), Math.floor((item.y + (entry?.sortY ?? h) - 1) / TILE)];
}

/**
 * The layout on the grounds it needs: its building and the margin round it,
 * and wherever something put out on the grounds stands (land with a tree on
 * it stays). The grounds grow as rooms go further out, and give back only
 * empty land. Where the grid starts moves with them; everything is moved to
 * stay where it is in the world (plan.at), so nothing on the floor changes.
 * Grounds that would be more than the most are left as they are: the plan's
 * problems say the room is off them.
 */
export function fitGrounds(layout: OfficeLayout): OfficeLayout {
  const building = buildingBounds(layout.plan);
  if (!building) return layout;
  const [W, H] = layout.plan.size;
  const [mx, my] = GROUND_MARGIN;
  let [x0, y0, x1, y1] = [building[0] - mx, building[1] - my, building[2] + mx, building[3] + my];
  for (const item of layout.items) {
    const [fx, fy] = footTile(item);
    // Something standing off the edge (a tree's canopy over it) doesn't claim the land past it.
    if (fx < 0 || fy < 0 || fx >= W || fy >= H) continue;
    [x0, y0, x1, y1] = [Math.min(x0, fx), Math.min(y0, fy), Math.max(x1, fx), Math.max(y1, fy)];
  }
  const [w, h] = [Math.max(MIN_GROUNDS[0], x1 - x0 + 1), Math.max(MIN_GROUNDS[1], y1 - y0 + 1)];
  if (w > MAX_GROUNDS[0] || h > MAX_GROUNDS[1]) return layout;
  // Grounds bigger than what they need to hold have what they hold in the middle. Where they are already does, if it
  // holds it and it's near enough the middle: a room moved a tile doesn't move the grounds' edges.
  const place = (lo: number, hi: number, size: number, now: number) => {
    const middle = lo - Math.floor((size - (hi - lo + 1)) / 2);
    return size === now && lo >= 0 && hi < now && Math.abs(middle) <= SLACK ? 0 : middle;
  };
  const [sx, sy] = [place(x0, x1, w, W), place(y0, y1, h, H)];
  if (!sx && !sy && w === W && h === H) return layout;
  return shiftGrounds(layout, -sx, -sy, [w, h]);
}

/** Everything moved dx, dy tiles on the grid, onto grounds of this size, staying where it is in the world. */
function shiftGrounds(layout: OfficeLayout, dx: number, dy: number, size: [number, number]): OfficeLayout {
  const [px, py] = [dx * TILE, dy * TILE];
  const [w, h] = [size[0] * TILE, size[1] * TILE];
  const [W, H] = layout.plan.size;
  // A path that led off the grounds still does, off their new edge: the front path reaches the edge however they grow.
  const pathPoint = ([x, y]: [number, number]): [number, number] => [
    x < 0 ? Math.min(x + dx, -2) : x >= W ? Math.max(x + dx, size[0] + 1) : x + dx,
    y < 0 ? Math.min(y + dy, -2) : y >= H ? Math.max(y + dy, size[1] + 1) : y + dy,
  ];
  const move = ([x0, y0, x1, y1]: Rect): Rect => [x0 + dx, y0 + dy, x1 + dx, y1 + dy];
  const [ax, ay] = layout.plan.at ?? [0, 0];
  const at: [number, number] = [ax - dx, ay - dy];
  const plan: Plan = {
    ...layout.plan,
    size,
    rooms: layout.plan.rooms.map((room) => ({ ...room, rect: move(room.rect) })),
    ...(layout.plan.paving
      ? { paving: layout.plan.paving.map((area) => ("rect" in area ? { rect: move(area.rect) } : { ...area, path: area.path.map(pathPoint) })) }
      : {}),
  };
  if (at[0] || at[1]) plan.at = at;
  else delete plan.at;
  const onGrounds = (x: number, y: number) => x >= -OVERHANG && y >= -OVERHANG && x <= w && y <= h;
  const items = layout.items.map((item) => ({ ...item, x: item.x + px, y: item.y + py })).filter((item) => onGrounds(item.x, item.y));
  const overrides: Record<string, LayoutOverride> = {};
  for (const [key, change] of Object.entries(layout.overrides)) {
    if (!change.at) overrides[key] = change;
    else if (onGrounds(change.at[0] + px, change.at[1] + py)) overrides[key] = { ...change, at: [change.at[0] + px, change.at[1] + py] };
  }
  const anchor = <T extends LayoutAnchor>(one: T): T => ({ ...one, x: one.x + px, y: one.y + py });
  const anchors: LayoutAnchors = {
    ...(layout.anchors.zones ? { zones: layout.anchors.zones.map(anchor) } : {}),
    ...(layout.anchors.table ? { table: anchor(layout.anchors.table) } : {}),
    ...(layout.anchors.whiteboard ? { whiteboard: anchor(layout.anchors.whiteboard) } : {}),
  };
  return { ...layout, plan, items, overrides, anchors };
}
