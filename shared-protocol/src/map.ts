import campus from "./catalog/floors/campus.json";

/**
 * Campus (an office in grounds), worked out by the lab (lab/build.mjs) into
 * everything the floor draws and the room checks: the demo office's floor,
 * and every office's until its admins arrange their own (layout.ts).
 */
export const CAMPUS: Floor = campus as unknown as Floor;

/**
 * The floor this page is on: Campus, or the office's own once it's read
 * (setOfficeFloor). A page is in one office at a time, so it's one floor for
 * everything that draws it or asks about it. The rooms (worker-realtime) hold
 * many offices at once and never use it: each passes its own.
 */
export let FLOOR: Floor = CAMPUS;

/** The office's own floor from now on, or Campus again (null). */
export function setOfficeFloor(floor: Floor | null): void {
  FLOOR = floor ?? CAMPUS;
}

/** Every floor is Campus's size: an office arranged its own way keeps its grounds. */
export const MAP_WIDTH_TILES = CAMPUS.shell.size[0];
export const MAP_HEIGHT_TILES = CAMPUS.shell.size[1];

/** On this page's floor, short of its edge tiles. */
export function isValidTile(tileX: number, tileY: number): boolean {
  return tileX >= 1 && tileX < MAP_WIDTH_TILES - 1 && tileY >= 1 && tileY < MAP_HEIGHT_TILES - 1;
}

export interface Floor {
  id: string;
  version: number;
  shell: { size: [number, number]; legend: Record<string, { kind: "wall" | "floor" | "void"; material?: string }>; rows: string[] };
  anchors: {
    zones?: Array<{ name: string; x: number; y: number; width: number; height: number }>;
    table?: { x: number; y: number; width: number; height: number };
    whiteboard?: { x: number; y: number; width: number; height: number };
  };
  /** Everything drawn, by its item on the atlas (catalog/atlas.json), at its top left, at its depth; a desk's own pieces say whose desk. */
  pieces: Array<{ key: string; item: string; x: number; y: number; depth: number; desk?: string }>;
  /** What you can't walk through of each thing that can stand on the floor: [x, y, width, height] from its top left (office.ts officeSolids). */
  colliders: Record<string, Array<[number, number, number, number]>>;
  seats: FloorSeat[];
  /** Every desk, by its key (office.ts). */
  desks: Record<string, FloorDesk>;
  /**
   * What can stand on a desk: which side it suits, its frame's size in pixels,
   * where its pixels are in the frame ([left, top, right, bottom], right and
   * bottom past the last), and the shelf it's shown on.
   */
  things: Record<string, { facing: "front" | "back" | "any"; size: [number, number]; art: [number, number, number, number]; shelf?: string; set?: string }>;
  /** The chairs each side of a desk can have, lined up by their seat (dx, dy from where the floor's chair stands). */
  chairs: Record<"front" | "back", Array<{ item: string; dx: number; dy: number; sortY: number; art?: [number, number, number, number] }>>;
}

export interface FloorDesk {
  seat: number;
  /** A near desk (you sit facing up, at its front) or a far one (facing down, behind its strip). */
  side: "front" | "back";
  /**
   * Its spots, left to right: one thing each, its pixels centred across the
   * spot ([from, to) along the desk) and their foot on its line, so nothing on
   * a desk ever stands over another (office.ts).
   */
  spots: DeskSpot[];
  /** Only things of this set stand on it (a single desk: our drawn ones); any, without one. */
  set?: string;
  chair: { key: string; item: string; x: number; y: number };
  /** A single desk on its own: its piece, and the woods it can be had in (office.ts). */
  body?: { key: string; item: string; options: string[] };
  /** The depth things on it are drawn at, just over the desk. */
  depth: number;
}

export interface DeskSpot {
  id: string;
  x: [number, number];
  foot: number;
  /** What it holds: a single desk's middle things (its screens, a typewriter…) or the rest (its sides); without, anything that fits. */
  holds?: "middle" | "side";
}

export interface FloorSeat {
  id: number;
  key: string;
  /** Where whoever sits there is: the seat's point, in pixels. */
  x: number;
  y: number;
  dir: "up" | "down";
  /** The outline of what you sit on, [x, y, width, height]: its art, shared out between the seats of a bench or a sofa. */
  box: [number, number, number, number];
  /** A desk's own key; only desks can be someone's (docs/product.md). */
  desk?: string;
  /** Where you arrive for a desk: a walkable tile two steps back from it, worked out by the lab. */
  arrival?: [number, number];
  zone?: string;
}

/** A floor's desks, by seat, with where you arrive for each: worked out once a floor. */
const arrivals = new Map<Floor, Map<number, [number, number]>>();
const arrivalsOf = (floor: Floor) => {
  let found = arrivals.get(floor);
  if (!found) arrivals.set(floor, (found = new Map(floor.seats.filter((seat) => seat.desk && seat.arrival).map((seat) => [seat.id, seat.arrival!] as const))));
  return found;
};

/** The chairs at desks: the ones that can be someone's. The meeting room's and the break room's are everyone's. */
export const deskSeats = (floor: Floor = FLOOR): number[] => [...arrivalsOf(floor).keys()];

export const isDesk = (seat: number, floor: Floor = FLOOR): boolean => arrivalsOf(floor).has(seat);

/** Where you appear arriving for this desk: near it, standing, to walk in and sit down. */
export function deskArrival(seat: number, floor: Floor = FLOOR): { x: number; y: number } | null {
  const tile = arrivalsOf(floor).get(seat);
  return tile ? { x: tile[0], y: tile[1] } : null;
}

/** The tile a seat is on, from its id. */
export function seatTile(seat: number, floor: Floor = FLOOR): { x: number; y: number } {
  const width = floor.shell.size[0];
  return { x: seat % width, y: Math.floor(seat / width) };
}

/** Inside the office walls. Walkability is the client's job; the server only keeps people on the map. */
export function isInsideMap(x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < MAP_WIDTH_TILES - 1 && y >= 1 && y < MAP_HEIGHT_TILES - 1;
}
