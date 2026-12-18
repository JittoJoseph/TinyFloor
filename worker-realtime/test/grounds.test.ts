import { describe, expect, it } from "vitest";
import { CAMPUS_LAYOUT, cleanLayout, fitGrounds, GROUND_MARGIN, layoutFloor, layoutPieces, layoutProblems, type OfficeLayout } from "shared-protocol/layout";
import { MIN_GROUNDS } from "shared-protocol/grounds";
import { attach, planShell, sharedWall } from "shared-protocol/plan";

const TILE = 32;
/** Campus as the editor opens it: on the grounds it needs. */
const CAMPUS = fitGrounds(CAMPUS_LAYOUT);
/** Campus with one room moved by whole tiles. */
const moved = (id: string, dx: number, dy: number): OfficeLayout => ({
  ...CAMPUS,
  plan: {
    ...CAMPUS.plan,
    rooms: CAMPUS.plan.rooms.map((room) => (room.id === id ? { ...room, rect: [room.rect[0] + dx, room.rect[1] + dy, room.rect[2] + dx, room.rect[3] + dy] } : room)),
  },
});
/** Each piece's place in the world, by its key. */
const world = (layout: OfficeLayout) => {
  const [ax, ay] = layout.plan.at ?? [0, 0];
  return new Map(layoutPieces(layout).map((piece) => [piece.key, `${piece.item.id}@${piece.x + ax * TILE},${piece.y + ay * TILE}`]));
};

describe("grounds", () => {
  it("keep the margin round Campus, and stay as they are", () => {
    expect(CAMPUS.plan.size).toEqual(MIN_GROUNDS);
    expect(CAMPUS.plan.size[0]).toBe(CAMPUS_LAYOUT.plan.size[0]);
    expect(fitGrounds(CAMPUS)).toBe(CAMPUS);
    // The building is where it was in the world: the grounds grew round it.
    const [, ay] = CAMPUS.plan.at ?? [0, 0];
    expect(CAMPUS.plan.rooms.map((room) => room.rect[1] + ay)).toEqual(CAMPUS_LAYOUT.plan.rooms.map((room) => room.rect[1]));
    // The front path still runs off the bottom edge.
    const path = CAMPUS.plan.paving?.find((area) => "path" in area);
    expect(path && "path" in path && path.path.at(-1)![1]).toBeGreaterThan(CAMPUS.plan.size[1]);
  });

  it("grow when a room goes out past the margin, and nothing else on the floor changes", () => {
    // The quiet room, out to the left past the grounds' edge.
    const layout = fitGrounds(moved("quiet", -14, 0));
    const [W, H] = CAMPUS.plan.size;
    expect(layout.plan.at?.[0]).toBeLessThan(0);
    expect(layout.plan.size[0]).toBeGreaterThan(W);
    expect(layout.plan.size[1]).toBe(H);
    const quiet = layout.plan.rooms.find((room) => room.id === "quiet")!;
    expect(quiet.rect[0]).toBe(GROUND_MARGIN[0]);
    // Every wall's things, every room's sitting area, every patio's benches and every plant are where they were and the same;
    // what's new grows on the new land and by the old edge, where its woods were.
    const before = world(moved("quiet", -14, 0));
    const after = world(layout);
    expect([...after].filter(([key, value]) => before.has(key) && before.get(key) !== value)).toEqual([]);
    const fresh = [...after.keys()].filter((key) => !before.has(key));
    expect(fresh.every((key) => /^(grounds|edge|cover):/.test(key) && Number(key.split(":")[1].split(",")[0]) <= 10)).toBe(true);
    // Gone: only plants, by where the grounds' edge was (their woods thicken at the edge, and it's further off now).
    expect([...before.keys()].filter((key) => !after.has(key) && !(/^(grounds|edge|cover):/.test(key) && Number(key.split(":")[1].split(",")[0]) <= 10))).toEqual([]);
    // And it's a layout an office can have, with a floor.
    expect(cleanLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout);
    expect(layoutFloor(layout, 1).shell.size).toEqual(layout.plan.size);
  });

  it("give back empty land when the room comes in again, keeping land something stands on", () => {
    const out = fitGrounds(moved("quiet", -14, 0));
    const quiet = out.plan.rooms.find((room) => room.id === "quiet")!;
    const back = fitGrounds({ ...out, plan: { ...out.plan, rooms: out.plan.rooms.map((room) => (room.id === "quiet" ? { ...room, rect: [room.rect[0] + 14, room.rect[1], room.rect[2] + 14, room.rect[3]] } : room)) } });
    expect(quiet).toBeTruthy();
    // The empty land out past Campus is given back; Campus's own stays.
    expect(back.plan.size[0]).toBeLessThan(out.plan.size[0]);
    expect(back.plan.size[0]).toBeGreaterThanOrEqual(CAMPUS.plan.size[0]);
    expect(back.plan.size[1]).toBe(CAMPUS.plan.size[1]);
  });

  it("are never less than Campus's, a small office in the middle of them", () => {
    const small: OfficeLayout = {
      ...CAMPUS_LAYOUT,
      items: [],
      plan: { ...CAMPUS_LAYOUT.plan, rooms: CAMPUS_LAYOUT.plan.rooms.filter((room) => room.id === "hall" || room.id === "meeting").map(({ exits: _, ...room }) => room), paving: [] },
    };
    const fitted = fitGrounds(small);
    expect(fitted.plan.size).toEqual(MIN_GROUNDS);
    const xs = fitted.plan.rooms.flatMap((room) => [room.rect[0], room.rect[2]]);
    const ys = fitted.plan.rooms.flatMap((room) => [room.rect[1], room.rect[3]]);
    // About as much land either side: within a few tiles of the middle.
    expect(Math.abs(Math.min(...xs) - (MIN_GROUNDS[0] - 1 - Math.max(...xs)))).toBeLessThanOrEqual(9);
    expect(Math.abs(Math.min(...ys) - (MIN_GROUNDS[1] - 1 - Math.max(...ys)))).toBeLessThanOrEqual(9);
    // And then it stays where it is while it fits, a room moved a tile or two and all.
    expect(fitGrounds(fitted)).toBe(fitted);
    const nudged = { ...fitted, plan: { ...fitted.plan, rooms: fitted.plan.rooms.map((room) => (room.id === "meeting" ? { ...room, rect: [room.rect[0] + 2, room.rect[1], room.rect[2] + 2, room.rect[3]] as typeof room.rect } : room)) } };
    expect(fitGrounds(nudged)).toBe(nudged);
  });
});

describe("plants on the grounds", () => {
  const plants = (layout: OfficeLayout) => [...world(layout)].filter(([key]) => /^(grounds|edge|cover):/.test(key));
  const grownOn = (layout: OfficeLayout) => layoutPieces(layout).filter((one) => /^(grounds|edge|cover):/.test(one.key));
  const bare = CAMPUS_LAYOUT;
  // How far a piece's foot is from the nearest room, in tiles.
  const fromRooms = (layout: OfficeLayout, piece: { x: number; y: number; item: { sprite: { size: number[] }; sortY: number } }) => {
    const [fx, fy] = [(piece.x + piece.item.sprite.size[0] / 2) / TILE, (piece.y + piece.item.sortY) / TILE];
    return Math.min(...layout.plan.rooms.map(({ rect: [x0, y0, x1, y1] }) => Math.hypot(Math.max(x0 - fx, 0, fx - x1 - 1), Math.max(y0 - fy, 0, fy - y1 - 1))));
  };

  it("are never put down: Campus has none, and a saved layout's are dropped on load", () => {
    expect(CAMPUS_LAYOUT.items.filter((item) => /^(tree|bush|flowers|grass|rocks)/.test(item.item))).toEqual([]);
    const old = { ...CAMPUS_LAYOUT, items: [...CAMPUS_LAYOUT.items, { id: "tree-old", item: "tree", x: 5 * TILE, y: 5 * TILE }, { id: "bush-old", item: "bush", x: 40 * TILE, y: 20 * TILE }] };
    expect(cleanLayout(JSON.parse(JSON.stringify(old)))?.items).toEqual(CAMPUS_LAYOUT.items);
  });

  it("grow round the building, on the grounds, off it and its paving", () => {
    const grown = grownOn(bare);
    expect(grown.length).toBeGreaterThan(100);
    const [w, h] = bare.plan.size;
    const { patios } = planShell(bare.plan);
    for (const piece of grown) {
      // All of it on the grounds: no canopy past their edge.
      expect(piece.x >= 0 && piece.y >= 0 && piece.x + piece.item.sprite.size[0] <= w * TILE && piece.y + piece.item.sprite.size[1] <= h * TILE).toBe(true);
      const [fx, fy] = [Math.floor((piece.x + piece.item.sprite.size[0] / 2) / TILE), Math.floor((piece.y + piece.item.sortY - 1) / TILE)];
      for (const { rect: [x0, y0, x1, y1] } of bare.plan.rooms) expect(fx >= x0 && fx <= x1 && fy >= y0 && fy <= y1).toBe(false);
      for (const { rect: [x0, y0, x1, y1] } of patios) expect(fx >= x0 && fx <= x1 && fy >= y0 && fy <= y1).toBe(false);
    }
    expect(layoutProblems(bare)).toEqual([]);
  });

  it("thin out towards the building, the trees furthest from it", () => {
    const grown = grownOn(bare);
    const trees = grown.filter((piece) => piece.item.id === "tree");
    expect(trees.length).toBeGreaterThan(20);
    expect(Math.min(...trees.map((piece) => fromRooms(bare, piece)))).toBeGreaterThanOrEqual(3.5);
    // A lawn along the walls: what grows within 4 tiles of them, against what grows 8 to 12 out, by the land each band has.
    const band = (lo: number, hi: number) => grown.filter((piece) => { const d = fromRooms(bare, piece); return d >= lo && d < hi; }).length / (hi - lo);
    expect(band(0, 4)).toBeLessThan(band(8, 12));
    // The cover grows nearer in than what stands.
    expect(grown.some((piece) => piece.key.startsWith("cover:") && fromRooms(bare, piece) < 2.5)).toBe(true);
  });

  it("stay where they are in the world when the building moves: it only takes some away, or gives them back", () => {
    const before = new Map(plants(bare));
    // The studio made three tiles longer, out onto the lawn below it.
    const longer = { ...bare, plan: { ...bare.plan, rooms: bare.plan.rooms.map((room) => (room.id === "studio" ? { ...room, rect: [room.rect[0], room.rect[1], room.rect[2], room.rect[3] + 3] as typeof room.rect } : room)) } };
    const after = new Map(plants(fitGrounds(longer)));
    expect([...before.keys()].filter((key) => !after.has(key)).length).toBeGreaterThan(0);
    for (const [key, value] of after) if (before.has(key)) expect(value).toBe(before.get(key));
  });
});

describe("a room's own things", () => {
  it("go with it as they are, wherever it's moved", () => {
    const own = (layout: OfficeLayout, id: string) =>
      new Map(
        layoutPieces(layout)
          .filter((piece) => piece.key.startsWith(`room:${id}/`) || piece.key.startsWith(`wall:${id}:`) || /^side:(left|right):/.test(piece.key) && piece.key.split(":")[2] === id)
          .map((piece) => [piece.key, piece]),
      );
    for (const [id, dx, dy] of [["lounge", 0, 1], ["library", 0, -1], ["studio", 1, 0]] as const) {
      const before = own(CAMPUS, id);
      // The room and what's in it, as the editor moves them.
      const [x0, y0, x1, y1] = CAMPUS.plan.rooms.find((room) => room.id === id)!.rect;
      const inside = (item: { x: number; y: number }) => item.x >= x0 * TILE && item.x < (x1 + 1) * TILE && item.y >= y0 * TILE && item.y < (y1 + 1) * TILE;
      const shifted = moved(id, dx, dy);
      const after = own({ ...shifted, items: shifted.items.map((item) => (inside(item) ? { ...item, x: item.x + dx * TILE, y: item.y + dy * TILE } : item)) }, id);
      expect(before.size).toBeGreaterThan(3);
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
      for (const [key, piece] of before) {
        const there = after.get(key)!;
        expect([there.item.id, there.x - piece.x, there.y - piece.y]).toEqual([piece.item.id, dx * TILE, dy * TILE]);
      }
    }
  });
});

describe("rooms off rooms", () => {
  it("a room can go against a room off the hall, opening onto it", () => {
    const library = CAMPUS_LAYOUT.plan.rooms.find((room) => room.id === "library")!;
    // Below the quiet room, which hangs off the library, out on the grounds' left.
    const quiet = CAMPUS_LAYOUT.plan.rooms.find((room) => room.id === "quiet")!;
    const rect = attach(CAMPUS_LAYOUT.plan, [7, 9], [quiet.rect[0] + 3, quiet.rect[3] + 4]);
    expect(rect).not.toBeNull();
    const plan = { ...CAMPUS_LAYOUT.plan, rooms: [...CAMPUS_LAYOUT.plan.rooms, { id: "new", kind: "quiet" as const, floor: "oak", rect: rect! }] };
    expect(sharedWall(rect!, quiet.rect) ?? sharedWall(rect!, library.rect)).toBeTruthy();
    expect(planShell(plan).problems).toEqual([]);
  });

  it("not where the room it would go against has no way in", () => {
    const plan = { ...CAMPUS_LAYOUT.plan, rooms: [...CAMPUS_LAYOUT.plan.rooms, { id: "island", kind: "quiet" as const, floor: "oak", rect: [2, 2, 9, 11] as [number, number, number, number] }] };
    expect(attach(plan, [7, 9], [5, 15])).toBeNull();
  });
});

