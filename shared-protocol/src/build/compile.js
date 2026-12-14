// A template worked out into what the floor needs (map.ts Floor): its walls
// and floors (as the plain map they're drawn from), every piece with its key,
// item and depth, what each thing can't be walked through, the seats (with
// ids, and where you arrive at each desk), and what decorating a desk needs:
// each desk's spots, the things that can stand on one and the chairs it can
// have. The lab's build writes Campus with it; the office editor and the
// room work an office's own floor out with it, the same way, from the
// catalog and each item's pixels (catalog/art.json), without the art.
import { SINGLE_FINISHES, artOf as sliceArt, clusterSize, cubicleRow, deskSpots, deskStep, frameOf, spriteSize } from "./catalog.js";
import { officeFloor, seatsOf } from "./floor.js";
import { TILE } from "../shell.ts";

/**
 * The floor of a baked template. `art` is each item's own pixels in its
 * frame ([left, top, right, bottom]); a piece whose item isn't in it can't be
 * drawn, so it's an error (`frames`: the atlas's frames, when given, are
 * checked the same way).
 */
export function compileFloor(catalog, template, art, { frames } = {}) {
  const byId = new Map(catalog.items.map((item) => [item.id, item]));
  let floor = officeFloor(byId, template);
  // A desk bank's rows are made for its size, and a single desk can be had in any of its woods.
  const rows = new Map();
  for (const piece of floor) if (piece.item.generated) rows.set(piece.item.id, piece.item);
  for (const id of [...rows.keys()]) {
    const single = id.match(/^desks-single-[a-z]+-(\d+)-n(\d+)$/);
    if (single) for (const finish of SINGLE_FINISHES) rows.set(singleIn(id, finish), cubicleRow(finish, Number(single[1]), Number(single[2]) * 32));
  }
  // A table made to measure is slices of its frame: their pixels are the frame's.
  const artOf = (id) => sliceArt(art, id);

  const seatIds = new Set();
  const desks = new Map(template.seats.filter((seat) => seat.desk).map((seat) => [seat.key, seat]));
  const inZone = (zone, px, py) => px >= zone.x && px < zone.x + zone.width && py >= zone.y && py < zone.y + zone.height;
  // The outline of what you'd sit on, [x, y, w, h]: the art of its piece, shared out at the middles between its seats
  // (a bench's, a sofa's), so the floor can show it as you come near or point at it.
  const boxes = new Map();
  for (const piece of floor) {
    const spots = piece.item.seats ?? [];
    const pixels = artOf(piece.item.id);
    if (!spots.length || !pixels) continue;
    const [left, top, right, bottom] = pixels;
    const order = spots.map((spot, n) => ({ spot, n })).sort((a, b) => a.spot.x - b.spot.x);
    order.forEach(({ spot, n }, i) => {
      const from = i ? Math.round((order[i - 1].spot.x + spot.x) / 2) : left;
      const to = i < order.length - 1 ? Math.round((spot.x + order[i + 1].spot.x) / 2) : right;
      boxes.set(n ? `${piece.key}/${n}` : piece.key, [piece.x + from, piece.y + top, to - from, bottom - top]);
    });
  }
  const seats = seatsOf(floor).map((seat) => {
    const id = Math.floor(seat.y / TILE) * template.shell.size[0] + Math.floor(seat.x / TILE);
    if (seatIds.has(id)) throw new Error(`${template.id}: two seats on tile ${id}`);
    seatIds.add(id);
    const desk = desks.get(seat.key);
    const zone = template.anchors.zones?.find((one) => inZone(one, seat.x, seat.y))?.name;
    return { id, key: seat.key, x: seat.x, y: seat.y, dir: seat.dir, box: boxes.get(seat.key), ...(desk ? { desk: desk.desk, arrival: desk.arrival } : {}), ...(zone ? { zone } : {}) };
  });
  const deskSpecs = desksOf(byId, template, floor, seats);
  floor = spotted(template.id, floor, deskSpecs, artOf);
  const missing = floor.filter((piece) => !artOf(piece.item.id) || (frames && !frameOf(frames, piece.item.id)));
  if (missing.length) throw new Error(`${template.id}: can't be drawn: ${[...new Set(missing.map((piece) => piece.item.id))].join(", ")}`);
  return {
    id: template.id,
    version: template.version,
    shell: template.shell,
    anchors: template.anchors,
    pieces: floor.map((piece) => ({
      key: piece.key,
      item: piece.item.id,
      x: piece.x,
      y: piece.y,
      depth: Math.round(piece.depth * 100) / 100,
      // A desk's own pieces (its things, its chair), so who may change them is known.
      ...(deskOfPiece(piece) ? { desk: deskOfPiece(piece) } : {}),
    })),
    // What each thing that can stand here can't be walked through; the floor works out what's solid from these and its walls, as it is now.
    colliders: Object.fromEntries([...catalog.items, ...rows.values()].filter((item) => item.colliders?.length).map((item) => [item.id, item.colliders])),
    seats,
    desks: deskSpecs,
    things: Object.fromEntries(
      catalog.items
        .filter((item) => item.desk && item.facing)
        .map((item) => [
          item.id,
          { facing: item.facing, size: spriteSize(item.sprite), art: artOf(item.id), ...(item.shelf ? { shelf: item.shelf } : {}), ...(item.id.startsWith("ours-") ? { set: "ours" } : {}) },
        ]),
    ),
    chairs: chairOptions(catalog, byId, artOf),
  };
}

/**
 * Each thing on a desk in the spot it stands in: the one its key names (spot-n)
 * or, baked before desks had spots, the one its middle is over (the nearest,
 * if none); placed as the floor places one (office.ts placeIn). Two in one
 * spot, or one too wide for it, is the template's mistake.
 */
function spotted(id, floor, desks, artOf) {
  const taken = new Set();
  return floor.map((piece) => {
    const desk = desks[deskOfPiece(piece)];
    if (!desk || piece.key.endsWith("/chair")) return piece;
    const [left, , right, bottom] = artOf(piece.item.id);
    const middle = piece.x + (left + right) / 2;
    const named = piece.key.match(/\/(spot-\d+)$/)?.[1];
    const away = (spot) => Math.max(spot.x[0] - middle, middle - spot.x[1], 0);
    const spot = desk.spots.find((one) => one.id === named) ?? [...desk.spots].sort((a, b) => away(a) - away(b))[0];
    const key = `${deskOfPiece(piece)}/${spot.id}`;
    if (taken.has(key)) throw new Error(`${id}: ${piece.key} and another in ${key}`);
    if (right - left > spot.x[1] - spot.x[0]) throw new Error(`${id}: ${piece.item.id} too wide for ${key}`);
    taken.add(key);
    return { ...piece, key, x: Math.round(((spot.x[0] + spot.x[1]) / 2 - (left + right) / 2) / 2) * 2, y: spot.foot - bottom, depth: desk.depth + spot.foot / 10000 };
  });
}

/** Which desk a piece belongs to: a thing on it, or its chair. */
function deskOfPiece(piece) {
  if (piece.desk) return piece.desk;
  return piece.seat && piece.key.endsWith("/chair") ? piece.key.slice(0, -"/chair".length) : null;
}

/**
 * Every desk, by its key: its seat, its side, its spots (catalog.js
 * deskSpots), its chair, its wood when it's a single desk on its own, and the
 * depth its things are drawn at (just over the desk's row).
 */
function desksOf(byId, template, floor, seats) {
  const desks = {};
  for (const bank of template.pieces.filter((piece) => piece.size)) {
    const { cols, sides } = clusterSize(bank.size);
    for (let c = 0; c < cols; c++) {
      for (const side of sides === 2 ? ["front", "back"] : ["front"]) {
        const key = `${bank.key}/${side}-${c}`;
        const seat = seats.find((one) => one.desk === key);
        const chair = floor.find((piece) => piece.key === `${key}/chair`);
        const row = floor.find((piece) => piece.key === `${bank.key}/${side}`);
        if (!seat || !chair || !row) continue;
        const item = byId.get(bank.item);
        const step = deskStep(item);
        const single = item?.cluster?.style === "cubicle";
        desks[key] = {
          seat: seat.id,
          side,
          spots: deskSpots(item, bank.x, bank.y, c, side, (chair.x - bank.x - c * step) / 32),
          // A single desk is drawn (art.js), so only things drawn to go with it stand on it.
          ...(single ? { set: "ours" } : {}),
          chair: { key: chair.key, item: chair.item.id, x: chair.x, y: chair.y },
          // A single desk on its own is a piece of its own, so its owner can have it in another wood.
          ...(single && cols === 1 ? { body: { key: row.key, item: row.item.id, options: SINGLE_FINISHES.map((finish) => singleIn(row.item.id, finish)) } } : {}),
          depth: Math.round((row.y + row.item.sortY + 0.5) * 100) / 100,
        };
      }
    }
  }
  return desks;
}

/** A single desk's row in another wood. */
function singleIn(id, finish) {
  return id.replace(/^desks-single-[a-z]+-/, `desks-single-${finish}-`);
}

/** The chairs a desk can have, each side's, lined up by their seat so you sit in the same spot whichever it is. */
function chairOptions(catalog, byId, artOf) {
  const clusters = catalog.items.filter((item) => item.cluster);
  return Object.fromEntries(
    Object.entries(clusters[0].cluster.chairs).map(([side, slot]) => {
      const want = byId.get(slot.default).seats[0];
      // Every bank's chairs for that side, together: the single desks have more than the banks.
      const options = [...new Set(clusters.flatMap((one) => one.cluster.chairs[side]?.options ?? []))];
      return [
        side,
        options.map((id) => {
          const item = byId.get(id);
          const have = item.seats[0];
          // Its own pixels too, for its picture in a desk's panel (as a desk thing's art).
          return { item: id, dx: want.x - have.x, dy: want.y - have.y, sortY: item.sortY, art: artOf(id) };
        }),
      ];
    }),
  );
}
