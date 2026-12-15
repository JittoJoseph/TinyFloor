import * as Phaser from "phaser";
import { NavGrid, Rect } from "./Navigation";
import { TILE_SIZE } from "web-shared/lib/types";
import { FLOOR_FILES } from "@/lib/floorWarmup";
import { FLOOR } from "shared-protocol/map";
import { GROUNDS } from "shared-protocol/shell";
import { officePieces, officeSolids, type OfficePiece } from "shared-protocol/office";
import { crisp } from "./crisp";
import { solidBox, type FloorBox } from "./floorOutline";
import { floorWalls, floorWallsNow } from "./floorWalls";
import { drawnChanges, subscribePieces } from "./pieces";
import atlas from "shared-protocol/catalog/atlas.json";
import { frameOf } from "shared-protocol/frames";

export interface MapAnchor {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChairSpec {
  id: number;
  x: number;
  y: number;
  /** Which way you face sitting there: never sideways (docs/customization.md). */
  direction: "up" | "down";
  /** The outline of what you sit on, [x, y, width, height]. */
  box: [number, number, number, number];
  /** The piece that's the chair (a bench or a sofa is one piece for its seats). */
  key: string;
  zone?: string;
}

/**
 * Objects are drawn at a depth equal to their base y, so whether a desk covers
 * you or you cover it falls out of where you are standing rather than out of
 * which layer it happens to live on.
 */
export function depthForY(y: number): number {
  return y;
}

const ITEMS = "floor-items";
const WALLS = "floor-walls";
/** How far a thing drops onto a desk from, lifts off it by, and hops when it's swapped, in the floor's pixels. */
const DROP = 10;
const LIFT = 8;
const HOP = 4;
/** How high a pressed piece hops, and how far one that can't be had shakes, in the floor's pixels. */
const PRESS_HOP = 3;
const PRESS_SHAKE = 1;
/** How far from any seat you arrive, in the floor's pixels. */
const SEAT_CLEARANCE = 96;
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The floor: the Startup template as the lab worked it out (shared-protocol
 * map.ts, FLOOR). Its walls and floors are one picture, painted ahead from
 * the room builder sheet (lib/floorWalls); everything on them is a frame of
 * the catalog's atlas, at the depth the lab gave it, with what people have
 * made of their desks applied (lib/pieces.ts) and drawn again, piece by
 * piece, as that changes; what you can't walk through, the chairs and the
 * spots the floor keeps (the meeting room, its table, the whiteboard) are
 * read as they are.
 */
export class MapManager {
  private scene: Phaser.Scene;
  private solidRects: Rect[] = [];
  /** Solid things that aren't the floor's pieces (the Christmas presents), kept through every redraw. */
  private extraSolids: Rect[] = [];
  private nav!: NavGrid;
  private chairSpecs: ChairSpec[] = [];
  /** Each piece's picture, by its key, and the pieces as they're drawn now. */
  private images = new Map<string, Phaser.GameObjects.Image>();
  private pieces: OfficePiece[] = [];
  /** Whether the floor has been drawn once: changes after that are seen happening. */
  private drawn = false;
  private held: string | null = null;
  /** The walls' picture on the floor, and how many floors it has been on (each one's picture is its own texture). */
  private wallsImage?: Phaser.GameObjects.Image;
  private wallsTurn = 0;
  private unsubscribe?: () => void;
  private gone = false;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  /** The files to load, and what can be known before they are: where you can walk, so where you appear. */
  preload() {
    this.scene.load.image(ITEMS, FLOOR_FILES.items);
    void floorWalls().catch(() => {});
    this.solidRects = this.solidsOf(officePieces(drawnChanges()));
    this.nav = new NavGrid(this.solidRects);
  }

  create() {
    this.drawWalls();
    this.drawPieces();
    this.unsubscribe = subscribePieces(() => this.drawPieces());
    this.readChairs();
  }

  /** The walls and floors, as one picture painted ahead (lib/floorWalls); in the rare case it isn't yet, as soon as it is. */
  private drawWalls() {
    const draw = (walls: HTMLCanvasElement) => {
      if (this.gone) return;
      if (!this.scene.textures.exists(WALLS)) this.scene.textures.addCanvas(WALLS, walls);
      this.wallsImage = crisp(this.scene.add.image(0, 0, WALLS).setOrigin(0, 0).setDepth(0));
    };
    const ready = floorWallsNow();
    if (ready) draw(ready);
    else void floorWalls().then(draw, (error) => console.error("The floor's walls didn't paint", error));
  }

  /**
   * Everything on the floor, each a frame of the atlas, drawn from its top left
   * at its depth. Drawn again whenever a desk changes, yours or a coworker's,
   * and the change is seen happening: a new thing drops onto the desk, one
   * taken away lifts off and fades, one moved slides there, one swapped hops.
   * A piece keeps its picture throughout; the one being dragged (held) is
   * where the hand is, so it's left alone.
   */
  private drawPieces() {
    const texture = this.scene.textures.get(ITEMS);
    const frames = atlas.frames as unknown as Record<string, [number, number, number, number]>;
    const tweens = this.scene.tweens;
    const animate = this.drawn && !reducedMotion();
    this.pieces = officePieces(drawnChanges());
    // What's solid is the pieces' own, wherever they stand now: a piece moved or swapped is walked round where it is.
    this.solidRects = [...this.solidsOf(this.pieces), ...this.extraSolids];
    this.nav.rebuild(this.solidRects);
    const seen = new Set<string>();
    for (const piece of this.pieces) {
      // A table made to measure is slices of its frame.
      const frame = frameOf(frames, piece.item);
      if (!frame) continue;
      if (!texture.has(piece.item)) texture.add(piece.item, 0, ...frame);
      seen.add(piece.key);
      let image = this.images.get(piece.key);
      const fresh = !image;
      if (!image) {
        image = crisp(this.scene.add.image(piece.x, piece.y, ITEMS, piece.item).setOrigin(0, 0));
        this.images.set(piece.key, image);
      }
      image.setDepth(piece.depth);
      if (piece.key === this.held) continue;
      const swapped = image.frame.name !== piece.item;
      if (swapped) image.setFrame(piece.item);
      const moved = image.x !== piece.x || image.y !== piece.y;
      if (!animate) {
        image.setPosition(piece.x, piece.y);
        continue;
      }
      if (fresh) {
        image.setPosition(piece.x, piece.y - DROP).setAlpha(0);
        tweens.add({ targets: image, y: piece.y, alpha: 1, duration: 260, ease: "Back.easeOut" });
      } else if (moved) {
        tweens.killTweensOf(image);
        tweens.add({ targets: image, x: piece.x, y: piece.y, alpha: 1, duration: 180, ease: "Cubic.easeOut" });
      } else if (swapped) {
        tweens.killTweensOf(image);
        image.setY(piece.y - HOP);
        tweens.add({ targets: image, y: piece.y, duration: 220, ease: "Back.easeOut" });
      }
    }
    for (const [key, image] of this.images) {
      if (seen.has(key)) continue;
      this.images.delete(key);
      if (!animate) {
        image.destroy();
        continue;
      }
      tweens.killTweensOf(image);
      tweens.add({ targets: image, y: image.y - LIFT, alpha: 0, duration: 180, ease: "Cubic.easeIn", onComplete: () => image.destroy() });
    }
    this.drawn = true;
  }

  /**
   * The office moved onto another floor (FLOOR is it now, painted ahead as
   * `walls`): the new walls fade in over the old, everything on the floor
   * goes where it stands now (each piece by its key: one moved slides there,
   * a new one drops in, one gone lifts off), and the chairs are read again.
   */
  floorChanged(walls: HTMLCanvasElement | null) {
    if (walls) {
      const key = `${WALLS}-${++this.wallsTurn}`;
      this.scene.textures.addCanvas(key, walls);
      const old = this.wallsImage;
      const next = crisp(this.scene.add.image(0, 0, key).setOrigin(0, 0).setDepth(0.5));
      this.wallsImage = next;
      const done = () => {
        next.setDepth(0);
        const texture = old?.texture.key;
        old?.destroy();
        if (texture && texture !== key) this.scene.textures.remove(texture);
      };
      if (reducedMotion() || !old) done();
      else {
        next.setAlpha(0);
        this.scene.tweens.add({ targets: next, alpha: 1, duration: 320, ease: "Sine.easeInOut", onComplete: done });
      }
    }
    this.drawPieces();
    this.readChairs();
  }

  /** The texture a thing is a frame of, its frame added if it isn't yet: for a picture of one that isn't on the floor. */
  itemsTexture(item: string): string {
    const texture = this.scene.textures.get(ITEMS);
    const frame = frameOf(atlas.frames as unknown as Record<string, [number, number, number, number]>, item);
    if (frame && !texture.has(item)) texture.add(item, 0, ...frame);
    return ITEMS;
  }

  /**
   * A piece pressed answers at once, before whatever the press sets off: a
   * quick hop when it's yours to have (a chair you'll walk to and sit on), a
   * small shake when it isn't (someone's sitting there, or it's their desk).
   */
  press(key: string, taken = false) {
    const image = this.images.get(key);
    const piece = this.pieces.find((one) => one.key === key);
    if (!image || !piece || key === this.held || reducedMotion()) return;
    const tweens = this.scene.tweens;
    tweens.killTweensOf(image);
    image.setPosition(piece.x, piece.y);
    if (taken) {
      tweens.add({ targets: image, x: piece.x + PRESS_SHAKE, duration: 45, ease: "Sine.easeInOut", yoyo: true, repeat: 2, onComplete: () => image.setX(piece.x) });
      return;
    }
    tweens.chain({
      targets: image,
      tweens: [
        { y: piece.y - PRESS_HOP, duration: 90, ease: "Quad.easeOut" },
        { y: piece.y, duration: 160, ease: "Bounce.easeOut" },
      ],
    });
  }

  /** The piece being dragged, which drawing leaves where the hand put it; null when it's let go. */
  hold(key: string | null) {
    this.held = key;
  }

  /** Every piece back where the office has it (a drag let go of somewhere it can't stand). */
  refresh() {
    this.drawPieces();
  }

  /** The pieces as they're drawn now, and each one's picture: what decorating picks up and moves. */
  getPieces(): readonly OfficePiece[] {
    return this.pieces;
  }

  getImage(key: string): Phaser.GameObjects.Image | undefined {
    return this.images.get(key);
  }

  /** Where a piece's solid body is on the floor: without the empty space round its picture, or the soft shadow under it. */
  pieceBox(key: string): FloorBox | null {
    const image = this.images.get(key);
    if (!image) return null;
    const art = solidBox(this.scene, image.texture.key, image.frame.name, image.width, image.height);
    // Where it stands, not where its picture is this frame: just after a new layout a moved desk is still sliding
    // there, and a box taken from the picture would leave its desk's hover area where the desk used to be.
    const piece = this.pieces.find((one) => one.key === key);
    const [x, y] = piece ? [piece.x, piece.y] : [image.x, image.y];
    return { x: x + art.x, y: y + art.y, w: art.w, h: art.h };
  }

  destroy() {
    this.gone = true;
    this.unsubscribe?.();
  }

  /**
   * Every seat, as the seat code reads a chair: its middle, a tile above where
   * whoever sits there is (the seat's point is its base).
   */
  private readChairs() {
    this.chairSpecs = FLOOR.seats.map((seat) => ({ id: seat.id, x: seat.x, y: seat.y - TILE_SIZE / 2, direction: seat.dir, box: seat.box, key: seat.key, zone: seat.zone }));
  }

  getChairs(): ChairSpec[] {
    return this.chairSpecs;
  }

  /** A room the floor names (the meeting room is "meeting"). */
  getZone(name: string): MapAnchor | undefined {
    return FLOOR.anchors.zones?.find((zone) => zone.name === name);
  }

  /** The meeting table, which carries the meeting room's tag. */
  getTable(): MapAnchor | undefined {
    const table = FLOOR.anchors.table;
    return table && { name: "table", ...table };
  }

  getNavGrid(): NavGrid {
    return this.nav;
  }

  /**
   * Where you arrive: a tile of the building's own floor (not the grounds round
   * it, nor the meeting room) with open floor all round it and no seat near,
   * so you never appear by a chair or pressed against a desk or a wall. Any of
   * them, at random.
   */
  getSpawnTile(): { tileX: number; tileY: number } {
    const [width, height] = FLOOR.shell.size;
    const { legend, rows } = FLOOR.shell;
    const meeting = this.getZone("meeting");
    const inside = (rect: { x: number; y: number; width: number; height: number }, px: number, py: number) =>
      px >= rect.x && px < rect.x + rect.width && py >= rect.y && py < rect.y + rect.height;
    const indoors = (tileX: number, tileY: number) => {
      const cell = legend[rows[tileY]?.[tileX] ?? " "];
      return cell?.kind === "floor" && !(GROUNDS as readonly string[]).includes(cell.material ?? "");
    };
    const open = (tileX: number, tileY: number) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!this.nav.isWalkable(tileX + dx, tileY + dy) || !indoors(tileX + dx, tileY + dy)) return false;
      return true;
    };
    // Further from every seat than a desk's plate shows (SeatManager): arriving, nothing asks you to sit down.
    const seated = (px: number, py: number) => FLOOR.seats.some((seat) => Math.hypot(px - seat.x, py - seat.y) < SEAT_CLEARANCE);

    const spots: Array<{ tileX: number; tileY: number }> = [];
    for (let tileY = 1; tileY < height - 1; tileY++) {
      for (let tileX = 1; tileX < width - 1; tileX++) {
        const px = tileX * TILE_SIZE + TILE_SIZE / 2;
        const py = tileY * TILE_SIZE + TILE_SIZE / 2;
        if (!open(tileX, tileY) || (meeting && inside(meeting, px, py)) || seated(px, py)) continue;
        spots.push({ tileX, tileY });
      }
    }
    // A floor too packed for that: anywhere you can stand indoors will do.
    if (!spots.length)
      for (let tileY = 1; tileY < height - 1; tileY++)
        for (let tileX = 1; tileX < width - 1; tileX++) if (this.nav.isWalkable(tileX, tileY) && indoors(tileX, tileY)) spots.push({ tileX, tileY });
    return spots.length ? spots[Math.floor(Math.random() * spots.length)] : { tileX: Math.floor(width / 2), tileY: Math.floor(height / 2) };
  }

  /** Whether something solid is under this point. Its edge isn't: you can stand against a wall, and walk along it. */
  /** What's solid now: the walls and the pieces as they stand. */
  getSolids(): readonly Rect[] {
    return this.solidRects;
  }

  /** Something solid that isn't one of the floor's pieces: walked round like them. */
  addSolid(rect: Rect) {
    this.extraSolids.push(rect);
    this.solidRects = [...this.solidRects, rect];
    this.nav.rebuild(this.solidRects);
  }

  private solidsOf(pieces: readonly OfficePiece[]): Rect[] {
    return officeSolids(pieces).map(([x, y, width, height]) => ({ x, y, width, height }));
  }

  checkCollisionAt(pixelX: number, pixelY: number): boolean {
    return this.solidRects.some((r) => pixelX > r.x && pixelX < r.x + r.width && pixelY > r.y && pixelY < r.y + r.height);
  }

  getMapWidth(): number {
    return FLOOR.shell.size[0] * TILE_SIZE;
  }

  getMapHeight(): number {
    return FLOOR.shell.size[1] * TILE_SIZE;
  }
}
