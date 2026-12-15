// The catalog's rules and the logic every part of the lab shares, with no DOM,
// so the pages and the Node scripts (check.mjs, build.mjs) use the same code.
//
// An item is one thing on the floor. Its sprite is a rectangle cut from a pack
// image ({ src, rect, flip }), or layers cut from several places and drawn in
// order ({ size, layers: [{ src, rect, at }] }) for things the packs draw in
// pieces. A bundle is several items placed together and moved as one, some in
// slots that can be swapped but never left empty (a chair). A cluster is a row
// of desks made to measure: placed with a size, it builds its own desks,
// divider, posts, chairs and the things on the desks (cluster() below).

export const GRID = 16;

/**
 * The house rules, decided by how the floor looks:
 * - nobody sits sideways: a seat faces up (back to us) or down (towards us);
 * - at a desk you face the desk: up on the near side, down on the far side;
 * - a desk always comes with a chair.
 */
export const SEAT_DIRECTIONS = ["up", "down"];
export const DESK_SEAT = { front: "up", back: "down" };

export const isBundle = (item) => Array.isArray(item?.parts);
export const isCluster = (item) => !!item?.cluster;
/** Things that are only ever placed, never drawn themselves: bundles and clusters are their parts. */
export const isGroup = (item) => isBundle(item) || isCluster(item);
export const isComposite = (sprite) => Array.isArray(sprite?.layers);

/** The sprite's size in pixels. */
export function spriteSize(sprite) {
  return isComposite(sprite) ? sprite.size : [sprite.rect[2], sprite.rect[3]];
}

/**
 * A placed item, bundle or cluster as the things that are drawn:
 * [{ item, x, y, seat?, host? }]. `choose` picks what fills each slot (or a
 * cluster's chair, by "front-0", "back-2"), otherwise its default. `place`
 * carries what only a placed cluster has: its size, the office's seed, its key,
 * and the desks someone has decorated themselves.
 */
export function expand(byId, id, x, y, choose = {}, place = {}) {
  const item = byId.get(id);
  if (!item) return [];
  if (isCluster(item)) return cluster(byId, item, x, y, choose ?? {}, place);
  if (isStretchy(item) && place?.size?.cols) return stretched(item, x, y, place.size.cols, place.key);
  if (!isBundle(item)) return [{ item, x, y }];
  return item.parts.flatMap((part) => {
    if (!part.slot) return expand(byId, part.item, x + part.at[0], y + part.at[1]);
    const { item: chosen, dx, dy } = slotted(byId, part, choose?.[part.slot]);
    return chosen ? expand(byId, chosen.id, x + part.at[0] + dx, y + part.at[1] + dy) : [];
  });
}

/**
 * What fills a slot, and how far to shift it: a slot is placed for its
 * default, and another choice lines up by its seat, so a shorter or taller
 * chair still has you sitting in the same spot.
 */
function slotted(byId, slot, wanted) {
  const id = slot.options.includes(wanted) ? wanted : slot.default;
  const want = byId.get(slot.default)?.seats?.[0];
  const have = byId.get(id)?.seats?.[0];
  return { item: byId.get(id), dx: want && have ? want.x - have.x : 0, dy: want && have ? want.y - have.y : 0 };
}

/** The box round everything a placed thing draws. */
export function bounds(byId, id, choose, place) {
  const parts = expand(byId, id, 0, 0, choose, place);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { item, x, y } of parts) {
    const [w, h] = spriteSize(item.sprite);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + w);
    y1 = Math.max(y1, y + h);
  }
  return parts.length ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, GRID, GRID];
}

/**
 * Where a thing stands: the bottom of its picture, its whole width. A tree's
 * canopy may hang over a desk behind it; what's put on its trunk is what
 * takes its place.
 */
export function footprint(byId, entry) {
  const [bx, by, w, h] = bounds(byId, entry.item, entry.choose, { size: entry.size, key: entry.id });
  return [entry.x + bx, entry.y + by + Math.max(0, h - GRID * 2), w, Math.min(h, GRID * 2)];
}

/** What gives way (trees, rocks, flowers: givesWay in the catalog) to something put over it: the layout's items without those standing in the rectangle. */
export function giveWay(byId, items, [x, y, w, h], keep = null) {
  return items.filter((entry) => {
    if (entry === keep || !byId.get(entry.item)?.givesWay) return true;
    const [fx, fy, fw, fh] = footprint(byId, entry);
    return fx + fw <= x || fx >= x + w || fy + fh <= y || fy >= y + h;
  });
}

// ---------- tables made to measure ----------

/**
 * A meeting table longer or shorter than its picture: its two ends as they
 * are, its middle repeated. Each part is a slice of the table's own frame on
 * the atlas, named for where it's cut ("meeting-table@32+160": 160 pixels from
 * 32 in), so any length is drawn from the art there already is. Its size's
 * cols is how many middle tiles it has.
 */
export const STRETCH = { cap: 32, step: 32, min: 1, max: 16 };
export const isStretchy = (item) => item?.category === "tables" && /^meeting-table/.test(item?.id ?? "") && isComposite(item?.sprite);
/** How many middle tiles a stretchy thing's own picture has. */
export const naturalCols = (item) => Math.round((spriteSize(item.sprite)[0] - 2 * STRETCH.cap) / STRETCH.step);
/** A slice's frame id taken apart: what it's cut from, and where. */
export function sliceOf(id) {
  const found = /^(.+)@(\d+)\+(\d+)$/.exec(id ?? "");
  return found ? { of: found[1], x: Number(found[2]), w: Number(found[3]) } : null;
}
/** A frame on the atlas, [x, y, w, h], a slice's cut from the frame it's part of. */
export function frameOf(frames, id) {
  if (frames[id]) return frames[id];
  const cut = sliceOf(id);
  const whole = cut && frames[cut.of];
  return whole ? [whole[0] + cut.x, whole[1], cut.w, whole[3]] : null;
}
/** Where a frame's own pixels are ([left, top, right, bottom], art.json), a slice's from the frame it's part of. */
export function artOf(art, id) {
  if (art[id]) return art[id];
  const cut = sliceOf(id);
  const whole = cut && art[cut.of];
  if (!whole) return null;
  const left = Math.max(whole[0], cut.x) - cut.x;
  const right = Math.min(whole[2], cut.x + cut.w) - cut.x;
  return right > left ? [left, whole[1], right, whole[3]] : [0, whole[1], cut.w, whole[3]];
}

function slice(item, x, w) {
  return generated(`slice:${item.id}:${x}:${w}`, () => {
    const [, h] = spriteSize(item.sprite);
    const colliders = (item.colliders ?? [])
      .map(([cx, cy, cw, ch]) => [Math.max(cx, x) - x, cy, Math.min(cx + cw, x + w) - Math.max(cx, x), ch])
      .filter(([, , cw]) => cw > 0);
    return { id: `${item.id}@${x}+${w}`, name: item.name, category: item.category, generated: true, mount: item.mount, sprite: { size: [w, h], layers: [] }, sortY: item.sortY, colliders, seats: [], surface: null };
  });
}

/** The table's parts for `cols` middle tiles, its own picture when that's its length. */
export function stretched(item, x, y, cols, key) {
  const { cap, step } = STRETCH;
  const natural = naturalCols(item);
  const n = Math.max(STRETCH.min, Math.min(STRETCH.max, Math.round(cols)));
  const parts = [];
  if (n === natural) parts.push({ item, x, y });
  else {
    parts.push({ item: slice(item, 0, cap), x, y });
    for (let done = 0; done < n; ) {
      const k = Math.min(natural, n - done);
      parts.push({ item: slice(item, cap, k * step), x: x + cap + done * step, y });
      done += k;
    }
    parts.push({ item: slice(item, cap + natural * step, cap), x: x + cap + n * step, y });
  }
  return key ? parts.map((part, n) => ({ ...part, key: n ? `${key}/${n}` : key })) : parts;
}

// ---------- desk clusters ----------

/**
 * Desks in a row, one or two sides, sized like a widget: wider adds a desk
 * beside, deeper adds the row behind, and the divider, its posts and the
 * chairs follow. Drawn from the office sheet's desk bank the way the current
 * map draws it, so any size comes out as one piece of furniture.
 */
const OFFICE = "modernoffice/2_Modern_Office_Black_Shadow/Modern_Office_Black_Shadow_32x32.png";
export const DESK_FINISHES = { maple: [30, 7], oak: [28, 7], graphite: [28, 10], white: [30, 1], beech: [30, 4] };
export const DESK_STEP = 192;
/** The woods a single desk (drawn, art.js) comes in; whoever's desk it is picks theirs. */
export const SINGLE_FINISHES = ["maple", "oak", "beech", "walnut", "white", "graphite"];
/**
 * How far along one desk runs in a bank, posts included: six tiles for the
 * office's wide desks; a single desk (cluster.step) is shorter, room for one
 * person and their setup.
 */
export const deskStep = (item) => item?.cluster?.step ?? DESK_STEP;
export const CLUSTER_LIMITS = { cols: [1, 6], sides: [1, 2] };
const tile = (row, col, x, y) => ({ src: OFFICE, rect: [col * 32, row * 32, 32, 32], at: [x, y] });

export function clusterSize(size = {}) {
  const clamp = (v, [lo, hi]) => Math.max(lo, Math.min(hi, Math.round(v || lo)));
  return { cols: clamp(size.cols, CLUSTER_LIMITS.cols), sides: clamp(size.sides, CLUSTER_LIMITS.sides) };
}

const made = new Map();
/** A generated part, made once for each finish and width. */
function generated(key, build) {
  if (!made.has(key)) made.set(key, build());
  return made.get(key);
}

/**
 * The divider, its posts and the near desks, for `cols` desks in a row; and
 * what you can't walk through for the whole bank: from the divider (or, with
 * a far side, the far desks' edge) to just in front of the near desks, one
 * piece, so there's no way in between the rows or under a desk.
 */
function frontRow(finish, cols, sides, step = DESK_STEP) {
  const n = step / 32;
  const suffix = step === DESK_STEP ? "" : `-n${n}`;
  return generated(`front:${finish}:${cols}:${sides}:${step}`, () => {
    const [fr, fc] = DESK_FINISHES[finish] ?? DESK_FINISHES.maple;
    const width = cols * step + 32;
    const divider = [], desks = [], caps = [];
    for (let c = 0; c <= cols; c++) {
      const x = c * step;
      // An end post at each end, a joining post between neighbours.
      const post = c === 0 ? 0 : c === cols ? 6 : 3;
      divider.push(tile(27, post, x, 32), tile(28, post, x, 64));
      caps.push(tile(26, 0, x, 0));
      if (c === cols) continue;
      const odd = c % 2 === 1;
      divider.push(tile(26, odd ? 4 : 1, x + 32, 0), tile(27, odd ? 4 : 1, x + 32, 32), tile(28, odd ? 4 : 1, x + 32, 64));
      for (let i = 2; i <= n - 1; i++) divider.push(tile(27, odd ? 5 : 2, x + i * 32, 32), tile(28, odd ? 5 : 2, x + i * 32, 64));
      for (const dy of [0, 1]) {
        desks.push(tile(fr + dy, fc, x + 32, 32 + dy * 32));
        for (let i = 2; i <= n - 1; i++) desks.push(tile(fr + dy, fc + 1, x + i * 32, 32 + dy * 32));
        desks.push(tile(fr + dy, fc + 2, x + step, 32 + dy * 32));
      }
    }
    return {
      id: `desks-front-${finish}-${cols}${suffix}`,
      name: "Desks",
      category: "desks",
      generated: true,
      mount: "floor",
      sprite: { size: [width, 96], layers: [...divider, ...desks, ...caps] },
      sortY: 92,
      // 16px past the end posts either side, about half of you, so you stop beside the bank rather than half inside it.
      colliders: [sides === 2 ? [10, 4, width + 4, 102] : [10, 44, width + 4, 62]],
      seats: [],
      surface: null,
    };
  });
}

/**
 * Single desks in a row (art.js draws them): a glass panel behind each between
 * posts that run to the floor, no far side. What you can't walk through is the
 * same as a one-sided bank's: from the panel to just in front of the desks.
 */
export function cubicleRow(finish, cols, step) {
  return generated(`cubicle:${finish}:${cols}:${step}`, () => {
    const width = cols * step + 32;
    return {
      id: `desks-single-${finish}-${cols}-n${step / 32}`,
      name: "Single desks",
      category: "desks",
      generated: true,
      mount: "floor",
      sprite: { size: [width, 96], layers: [{ draw: `cubicle:${finish}:${step}:${cols}`, rect: [0, 0, width, 96], at: [0, 0] }] },
      sortY: 92,
      // Post to post: the picture has a tile to spare at its right, which isn't desk.
      colliders: [[0, 44, cols * step + 6, 62]],
      seats: [],
      surface: null,
    };
  });
}

/** The desks on the far side of the divider: only their tops show, a strip along it. */
function backRow(finish, cols, step = DESK_STEP) {
  const n = step / 32;
  return generated(`back:${finish}:${cols}:${step}`, () => {
    const [fr, fc] = DESK_FINISHES[finish] ?? DESK_FINISHES.maple;
    const layers = [];
    for (let c = 0; c < cols; c++) {
      const x = c * step;
      layers.push(tile(fr, fc, x + 32, 0));
      for (let i = 2; i <= n - 1; i++) layers.push(tile(fr, fc + 1, x + i * 32, 0));
      layers.push(tile(fr, fc + 2, x + step, 0));
    }
    return {
      id: `desks-back-${finish}-${cols}${step === DESK_STEP ? "" : `-n${n}`}`,
      name: "Desks, far side",
      category: "desks",
      generated: true,
      mount: "floor",
      sprite: { size: [cols * step + 32, 32], layers },
      sortY: 30,
      // The near row's collider covers the whole bank.
      colliders: [],
      seats: [],
      surface: null,
    };
  });
}

/**
 * A bank's desks, chairs and what's on them. Everything is keyed by the
 * bank's id (place.key) and the desk ("front-1": the near side of the second
 * desk), and everything random comes from the office's seed and that key, so
 * a desk stays as it is when others are added, and anyone's device works out
 * the same desk.
 *
 * Laid out the way the current office's desks are: each desk is six tiles
 * wide; whoever sits there sits a tile left or right of its middle, with their
 * setup (screens, or a laptop, a lamp and a phone) on the other side, and a
 * plant, a phone or papers on theirs. On the far side, only the desk's strip
 * shows: two screens seen from behind in front of whoever sits there, and a
 * plant's top, papers or another screen along it. A desk's things can be
 * replaced by its own list (overrides["<key>/<desk>/things"]), which is how a
 * person's arrangement of their desk is kept.
 */
function cluster(byId, item, x, y, choose, place) {
  const { cols, sides } = clusterSize(place.size);
  const key = place.key ?? `${x},${y}`;
  const seed = place.seed ?? 0;
  // Where the grid is in the world, in pixels: a row's look goes by where it is in the world, not on the grid.
  const [ox, oy] = place.origin ?? [0, 0];
  const overrides = place.overrides ?? {};
  const finish = item.cluster.finish;
  const step = deskStep(item);
  const tiles = step / 32;
  const front = item.cluster.style === "cubicle" ? cubicleRow(finish, cols, step) : frontRow(finish, cols, sides, step);
  const back = sides === 2 ? backRow(finish, cols, step) : null;
  const pieces = [];
  if (back) pieces.push({ key: `${key}/back`, item: back, x, y });
  pieces.push({ key: `${key}/front`, item: front, x, y });
  const things = [...byId.values()].filter((thing) => thing.desk);
  // A baked bank (a template's) says where each chair is, and its desk things and plants are pieces of their own.
  const baked = place.desks;
  for (let c = 0; c < cols; c++) {
    const dx = x + c * step;
    for (const side of back ? ["front", "back"] : ["front"]) {
      const desk = `${side}-${c}`;
      const rand = random(`${seed}|${key}|${place.salt ?? 0}|${desk}`);
      // A tile left or right of the desk's middle, tile 3 or 4 of the six; at a single desk, always its third tile of four.
      const middle = item.cluster.style === "cubicle" ? Math.floor(tiles / 2) : Math.floor((tiles + 1) / 2);
      const sitAt = baked ? (baked[desk] ?? middle) : item.cluster.style === "cubicle" || rand() < 0.5 ? middle : middle + 1;
      const slot = item.cluster.chairs[side];
      const { item: chair, dy } = slotted(byId, slot, choose[desk] ?? choose[side]);
      if (chair) pieces.push({ key: `${key}/${desk}/chair`, item: chair, x: dx + sitAt * 32, y: y + slot.at[1] + dy, seat: desk });
      if (baked) continue;
      if (item.cluster.style === "cubicle") {
        // A single desk, spot by spot; a row of them (one line in one room, about 18 tiles across) shares its accent and its runs.
        for (const { spot, thing } of singleDesk(things, deskSpots(item, x, y, c, side, sitAt), rand, random(`${seed}|row|${y + oy}|${Math.floor((dx + ox) / 576)}`), Math.round((dx + ox) / step) + Math.round((y + oy) / 160))) {
          const [w] = spriteSize(thing.sprite);
          // Roughly where it stands; the build places it exactly, by its pixels (build.mjs spotted).
          pieces.push({ key: `${key}/${desk}/${spot.id}`, item: thing, x: Math.round(((spot.x[0] + spot.x[1]) / 2 - w / 2) / 2) * 2, y: spot.foot - thing.sortY, host: `${key}/front`, desk });
        }
        continue;
      }
      const list = overrides[`${key}/${desk}/things`]?.things ?? deskThings(things, side, sitAt, rand);
      list.forEach((thing, n) => {
        const inner = byId.get(thing.item);
        if (!inner) return;
        // Near desk things stand on its two rows (tiles 1 and 2 down); far ones on its strip (row 0).
        pieces.push({ key: `${key}/${desk}/things/${n}`, item: inner, x: dx + thing.col * 32, y: y + thing.row * 32 + (thing.dy ?? 0), host: `${key}/${side === "front" ? "front" : "back"}`, desk });
      });
    }
  }
  // Single desks stand in rows, so their ends are their neighbours': plants by them are put there by hand.
  if (baked || item.cluster.style === "cubicle") return pieces;
  // A plant standing by every bank, at one end, and sometimes at the other too.
  const ends = random(`${seed}|${key}|${place.salt ?? 0}|ends`);
  const plants = ["ours-bush-clay", "ours-bush-white", "ours-bush-slate"].filter((id) => byId.has(id));
  const first = ends() < 0.5 ? "left" : "right";
  for (const [end, ex] of [["left", x - 32], ["right", x + cols * step + 32]]) {
    if ((end !== first && ends() < 0.65) || !plants.length) continue;
    const plant = byId.get(plants[Math.floor(ends() * plants.length)]);
    const [, h] = spriteSize(plant.sprite);
    pieces.push({ key: `${key}/end-${end}`, item: plant, x: ex, y: y + 92 - h });
  }
  return pieces;
}

/**
 * One desk side's things, in tiles of the desk: [{ item, col, row, dy? }].
 * Kept calm: a working desk, not a cluttered one (single desks: singleDesk). Near side: usually one
 * setup (three tiles) beside the person, now and then a plant or a phone on
 * their other side, the tile behind their head left clear. Far side: the
 * screens in front of the person, nothing else. Things marked random: false
 * are only ever put there by hand.
 */
export function deskThings(things, side, sitAt, rand) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const of = (cols, rows) => things.filter((t) => (t.facing === side || t.facing === "any") && t.random !== false && t.desk.cols === cols && t.desk.rows === rows);
  const out = [];
  if (side === "front") {
    const setup = of(3, 2);
    const small = [...of(1, 2), ...of(1, 1)];
    const other = sitAt === 3 ? [1, 2] : [5, 6];
    if (setup.length && rand() < 0.78) out.push({ item: pick(setup).id, col: sitAt === 3 ? 4 : 1, row: 1 });
    else if (small.length && rand() < 0.6) out.push({ item: pick(small).id, col: sitAt === 3 ? 5 : 2, row: 1 });
    if (small.length && rand() < 0.3) out.push({ item: pick(small).id, col: other[Math.floor(rand() * 2)], row: 1 });
  } else {
    const screens = of(3, 1);
    const single = of(1, 1);
    // The screens' backs sit a little above the strip's top edge, as on the current office's far desks.
    if (screens.length && rand() < 0.65) out.push({ item: pick(screens).id, col: sitAt - 1, row: 0 });
    // One screen stands beside the person, not in front of their chair, where it would cover it when they're away.
    else if (single.length && rand() < 0.7) out.push({ item: pick(single).id, col: sitAt + (rand() < 0.5 ? -1 : 1), row: 0, dy: -6 });
  }
  return out.filter((t) => t.item);
}

/**
 * A desk's spots, left to right: where one thing each stands, [from, to)
 * along the desk and the line its foot is on (shared-protocol map.ts
 * DeskSpot). Three round whoever sits there, never overlapping:
 * - a single desk: something tall or small on the left, the screen in front
 *   of them, something small on the right (they sit right of its middle, so
 *   the screen leans a little left of them and the right is the narrower);
 *   the middle holds its own things (screens, a typewriter…), the sides the rest;
 * - a bank's near desk: a setup on one side, two small things on theirs;
 * - a bank's far desk: screens on its strip in front of them, a small thing either side.
 */
export function deskSpots(item, bankX, bankY, c, side, sitAt) {
  const dx = bankX + c * deskStep(item);
  const spots = [];
  const spot = (from, to, foot, holds) => spots.push({ id: `spot-${spots.length}`, x: [dx + from, dx + to], foot: bankY + foot, ...(holds ? { holds } : {}) });
  const at = sitAt * 32;
  if (item.cluster.style === "cubicle") {
    // What you work at in front of you, the small things either side (shared-protocol office.ts fitsIn).
    spot(6, 42, 62, "side");
    spot(42, 102, 62, "middle");
    spot(102, 128, 62, "side");
  } else if (side === "front" && sitAt <= 3) {
    spot(32, 64, 64);
    spot(64, at, 64);
    spot(at + 32, 224, 86);
  } else if (side === "front") {
    spot(32, at, 86);
    spot(at + 32, at + 64, 64);
    spot(at + 64, 224, 64);
  } else {
    spot(at - 64, at - 32, 16);
    spot(at - 32, at + 64, 32);
    spot(at + 64, at + 96, 16);
  }
  return spots;
}

/** A row's accents: each row of single desks has one, shown at most once a desk. */
const ACCENTS = ["coral", "teal", "mustard"];
/** Small things with colours of their own: like an accent, at most one a desk. */
const LOUD = new Set(["ours-frame-sunset", "ours-frame-shapes", "ours-globe"]);

/**
 * A single desk's things, spot by spot: [{ spot, thing }]. No two neighbours
 * alike, a row of them easy on the eye together. A row (of desks in one room,
 * on one line) has one accent colour, and a desk shows it, or a picture, or a
 * globe, once at most; the rest are neutrals. Along the row the left of the
 * desks goes lamp, plant, lamp (and the row behind the other way round); the screens and the small things on the right
 * are dealt from the row's own shuffled runs, so the next desk has the next.
 */
function singleDesk(things, [left, middle, right], rand, row, column) {
  const usable = things.filter((t) => (t.facing === "front" || t.facing === "any") && t.random !== false);
  const tint = (t) => t.id.match(/-(coral|teal|mustard)$/)?.[1] ?? null;
  const loud = (t) => !!t && (!!tint(t) || LOUD.has(t.id));
  const accent = ACCENTS[Math.floor(row() * ACCENTS.length)];
  const shuffled = (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(row() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  // In the accent, or in no colour at all.
  const calm = (t) => !tint(t) || tint(t) === accent;
  const screens = shuffled(usable.filter((t) => t.desk.cols === 2));
  const plants = shuffled(usable.filter((t) => t.id.startsWith("ours-bush-desk-")));
  // The headphones lie too wide for the right; they only ever go on the left.
  const small = shuffled(usable.filter((t) => t.desk.cols === 1 && t.desk.rows === 1 && calm(t) && t.id !== "ours-headphones"));
  const lamp = (accented) => usable.find((t) => t.shelf === "lamps" && (accented ? tint(t) === accent : !tint(t)));
  const out = [{ spot: middle, thing: screens[column % screens.length] }];
  const first = column % 2 ? (rand() < 0.85 ? plants[column % plants.length] : null) : lamp(rand() < 0.5);
  if (first) out.push({ spot: left, thing: first });
  if (rand() < 0.75) {
    // The row's next small thing; none, when it would make the desk loud twice.
    const second = small[column % small.length];
    if (second && second !== first && !(loud(first) && loud(second))) out.push({ spot: right, thing: second });
  }
  return out.filter((one) => one.thing);
}

/** A small, fast, seeded random: the same seed gives the same desks, for everyone in the office. */
export function random(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


// ---------- the rules ----------

const onGrid = (...values) => values.every((v) => Number.isInteger(v) && v % GRID === 0);

/** Everything wrong with the catalog and the layouts, as sentences. Empty when all is well. */
export function check(catalog, layouts = []) {
  const problems = [];
  const byId = new Map();
  for (const item of catalog.items) {
    if (byId.has(item.id)) problems.push(`${item.id}: the id is used twice`);
    byId.set(item.id, item);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(item.id)) problems.push(`${item.id}: ids are lowercase words joined by dashes`);
  }
  const chairFacing = (say, id, dir, where) => {
    const seats = byId.get(id)?.seats ?? [];
    if (seats.length !== 1 || seats[0].dir !== dir) say(`${id} can't be ${where}: it needs one seat facing ${dir}, towards the desk`);
  };
  for (const item of catalog.items) {
    const say = (text) => problems.push(`${item.id}: ${text}`);
    if (isCluster(item)) {
      if (!(item.cluster.finish in DESK_FINISHES)) say(`no desk finish called ${item.cluster.finish}`);
      for (const side of ["front", "back"]) {
        const slot = item.cluster.chairs?.[side];
        if (!slot) say(`a desk comes with a chair: it needs a ${side} chair slot`);
        else {
          if (!slot.options.includes(slot.default)) say(`the ${side} chair's default isn't one of its options`);
          for (const id of slot.options) chairFacing(say, id, DESK_SEAT[side], `a ${side} desk's chair`);
        }
      }
      continue;
    }
    if (isBundle(item)) {
      if (!item.parts.length) say("a bundle needs parts");
      for (const part of item.parts) {
        if (!onGrid(...part.at)) say(`part at ${part.at} is off the ${GRID}px grid`);
        for (const id of part.slot ? part.options : [part.item]) {
          const inner = byId.get(id);
          if (!inner) say(`part ${id} isn't in the catalog`);
          else if (isGroup(inner)) say(`part ${id} is itself a group`);
        }
        if (part.slot && !part.options.includes(part.default)) say(`slot ${part.slot}'s default isn't one of its options`);
      }
      if (item.category === "desks") {
        const chair = item.parts.find((part) => part.slot === "chair");
        if (!chair) say("a desk comes with a chair: it needs a chair slot");
        for (const id of chair?.options ?? []) chairFacing(say, id, DESK_SEAT.front, "a desk's chair");
      }
      continue;
    }
    if (item.category === "desks" && !item.part) say("a desk on its own has no chair: make it part of a desk bundle");
    const sprite = item.sprite;
    if (!sprite) {
      say("no sprite");
      continue;
    }
    const [w, h] = spriteSize(sprite);
    if (isComposite(sprite)) {
      if (!onGrid(w, h)) say(`size ${w}×${h} is off the ${GRID}px grid`);
    } else if (!onGrid(...sprite.rect)) say(`sprite rect ${sprite.rect} is off the ${GRID}px grid`);
    // A collider may run up to half a tile past the front, so you stand before a table, not on its edge.
    for (const [x, y, cw, ch] of item.colliders) {
      if (x < 0 || y < 0 || x + cw > w || y + ch > h + 16) say(`collider ${[x, y, cw, ch]} reaches outside the sprite`);
    }
    if (item.sortY < 0 || item.sortY > h) say(`sort line ${item.sortY} is outside the sprite`);
    for (const seat of item.seats) {
      if (!SEAT_DIRECTIONS.includes(seat.dir)) say(`a seat faces ${seat.dir}: nobody sits sideways`);
      // Facing down you sit in front of the seat, so it is drawn behind you; facing up its back covers you.
      if (seat.dir === "down" && item.sortY >= seat.y - 0.5) say(`the seat faces down but would be drawn over whoever sits in it: sort line above ${seat.y - 0.5}`);
      if (seat.dir === "up" && item.sortY <= seat.y - 2) say(`the seat faces up but its back would be drawn behind whoever sits in it`);
      if (seat.x < 0 || seat.x > w || seat.y < 0 || seat.y > h) say(`a seat is outside the sprite`);
    }
    if (["wall", "surface", "rug"].includes(item.mount) && item.colliders.length) say(`${item.mount} items don't block the floor`);
    if (item.facing && !["front", "back", "any"].includes(item.facing)) say(`facing is front, back or any`);
  }
  for (const layout of layouts) {
    for (const entry of layout.items) {
      const item = byId.get(entry.item);
      const where = `layout ${layout.id}, ${entry.item} at ${entry.x},${entry.y}`;
      if (!item) problems.push(`${where}: not in the catalog`);
      else if (item.part) problems.push(`${where}: a part, only placed inside its bundle`);
      if (!onGrid(entry.x, entry.y)) problems.push(`${where}: off the ${GRID}px grid`);
    }
  }
  return problems;
}

/**
 * Draw order for expanded pieces, as the floor does it: by where each thing
 * stands, and a thing on a desk just above that desk.
 */
export function depthOf(piece, all) {
  if (piece.host) {
    const host = all.find((other) => other.key === piece.host);
    if (host) return host.y + host.item.sortY + 0.5;
  }
  return piece.y + piece.item.sortY;
}
