import * as Phaser from "phaser";
import type { BoardDoc } from "shared-protocol/board";
import type { ActionAt } from "./actions";
import { boards } from "./boards";
import { offFloor, wasDrag } from "./CameraRig";
import { decorateState } from "./decorate";
import { IN_USE, OUTLINE, drawOutline, opaqueBox, type FloorBox } from "./floorOutline";
import type { MapManager } from "./MapManager";
import type { GoTo } from "./MovementManager";

/** The asset pack's whiteboards that are boards to draw on: wherever one stands, it opens the office's board. */
const BOARD_ITEMS = new Set(["board-chart"]);
/** Close enough to open it with E, and for it to light up: about two tiles from where you stand to use it, as near as a chair asks. */
const REACH = 64;
/** Where you stand to use one: this far below it. */
const STAND_GAP = 28;

interface WallBoard {
  key: string;
  doc: BoardDoc;
  box: FloorBox;
  spot: { x: number; y: number };
  ring: Phaser.GameObjects.Graphics;
  zone: Phaser.GameObjects.Zone;
  depth: number;
  hovered: boolean;
  lit: boolean;
  distance: number;
}

/**
 * The whiteboards on the floor's walls (the asset pack's own, board-chart):
 * outlined when you're near enough to use one or point at it, opened with E
 * or a press (which walks you over first). Every board on the floor opens the
 * same board, the office's, so two people at one and three at the other are
 * all drawing together. While anyone else is at it, each board on the wall
 * has a green outline: in use, from across the room; near enough to use or
 * pointed at, the usual orange one instead.
 */
export class FloorBoards {
  private readonly boards: WallBoard[] = [];
  private readonly unsubscribe: () => void;
  private inUse = false;

  constructor(
    private readonly scene: Phaser.Scene,
    map: MapManager,
    private readonly player: Phaser.GameObjects.Components.Transform,
    goTo: GoTo,
  ) {
    for (const piece of map.getPieces()) {
      if (!BOARD_ITEMS.has(piece.item)) continue;
      const image = map.getImage(piece.key);
      if (!image) continue;
      const art = opaqueBox(scene, image.texture.key, image.frame.name, image.width, image.height);
      const box = { x: piece.x + art.x, y: piece.y + art.y, w: art.w, h: art.h };
      const spot = { x: box.x + box.w / 2, y: box.y + box.h + STAND_GAP };
      const ring = scene.add.graphics();
      const zone = scene.add.zone(box.x, box.y, box.w, box.h).setOrigin(0).setInteractive({ useHandCursor: true });
      const board: WallBoard = { key: piece.key, doc: "office", box, spot, ring, zone, depth: piece.depth + 0.5, hovered: false, lit: false, distance: Infinity };
      zone.on("pointerover", () => {
        board.hovered = true;
        this.draw(board);
      });
      zone.on("pointerout", () => {
        board.hovered = false;
        this.draw(board);
      });
      zone.on("pointerup", (pointer: Phaser.Input.Pointer) => {
        if (decorateState().desk || pointer.button !== 0 || wasDrag(scene, pointer) || offFloor(scene, pointer)) return;
        pointer.event.stopPropagation();
        // Within reach it just opens; from across the floor, you walk over first.
        if (board.lit) this.open(board);
        else goTo(spot.x, spot.y, () => this.open(board));
      });
      this.boards.push(board);
    }
    this.unsubscribe = boards.subscribe(() => this.showInUse());
    this.showInUse();
  }

  private open(board: WallBoard) {
    boards.open(board.doc);
  }

  update() {
    for (const board of this.boards) {
      board.distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, board.spot.x, board.spot.y);
      const lit = board.distance < REACH;
      if (lit === board.lit) continue;
      board.lit = lit;
      this.draw(board);
    }
  }

  /**
   * One outline at a time: near enough to use or pointed at, the usual orange
   * one (you can use it); otherwise, while someone else is at it, green (it's
   * in use).
   */
  private draw(board: WallBoard) {
    board.ring.clear();
    if (board.lit || board.hovered) drawOutline(board.ring, board.box, board.depth, OUTLINE);
    else if (this.inUse) drawOutline(board.ring, board.box, board.depth, IN_USE);
  }

  private showInUse() {
    const inUse = boards.othersAt("office").length > 0;
    if (inUse === this.inUse) return;
    this.inUse = inUse;
    this.boards.forEach((board) => this.draw(board));
  }

  /** Opening the nearest, while you're close and no board is open. */
  action(): ActionAt | null {
    if (boards.getSnapshot().open) return null;
    let best: WallBoard | null = null;
    for (const board of this.boards) if (board.lit && (!best || board.distance < best.distance)) best = board;
    if (!best) return null;
    const near = best;
    return { action: "draw", distance: near.distance, run: () => this.open(near) };
  }

  destroy() {
    this.unsubscribe();
    for (const board of this.boards) {
      board.ring.destroy();
      board.zone.destroy();
    }
    this.boards.length = 0;
  }
}

