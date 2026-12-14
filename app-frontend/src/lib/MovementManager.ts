import { typingElsewhere } from "./typing";
import * as Phaser from "phaser";
import { AnimationManager } from "./AnimationManager";
import { facing } from "./facing";
import type { RoomSocket } from "./RoomSocket";
import { joystick } from "./joystick";
import { tally } from "./usage";
import { NavGrid, Vec, advanceAlongPath, advanceHeading, headingOf, headingVector, keyRunSpeed, pathLength, runSpeed, strideAt } from "./Navigation";
import type { Route } from "./PlayerManager";
import { depthForY } from "./MapManager";
import { pixelToTile, MOVEMENT_SPEED, RUN_FROM_TILES, RUN_SPEED, TILE_SIZE, tileToPixel } from "web-shared/lib/types";
import { isValidTile } from "shared-protocol/map";
import { wasDrag } from "./CameraRig";
import { TileHover } from "./TileHover";

const ARRIVE_RANGE = 3;
/**
 * How far the others' copy of us may drift before we correct it. They walk our
 * last heading at our speed, so walking in a straight line costs one message,
 * not one per tile.
 */
const DRIFT_LIMIT = TILE_SIZE;
/** Near enough to someone we walked over to: a tile away, diagonals included. */
const BESIDE = TILE_SIZE * 1.5;
/**
 * Walking over to someone on their way somewhere: if we'd be there this many
 * seconds before them, we meet them on their way instead of waiting there.
 */
const EARLY_BY_S = 1;
/** How many times a walk over to someone sets off again (they went on, or we met them on their way) before it's left. */
const MOST_LEGS = 6;
/** And how long it lasts at most, in milliseconds. */
const WALK_OVER_FOR = 60_000;

/** Walk next to a world point, then run `arrive` (MovementManager.goTo). */
export type GoTo = (x: number, y: number, arrive: () => void) => void;

export class MovementManager {
  private scene: Phaser.Scene;
  private player: Phaser.GameObjects.Sprite;
  private animationManager: AnimationManager;
  private wsManager: RoomSocket;
  private nav: NavGrid;
  private collides: (x: number, y: number) => boolean;
  private keys?: Record<string, Phaser.Input.Keyboard.Key>;
  private path: Vec[] = [];
  private arrive?: () => void;
  private release?: () => void;
  /** Where the others have us, walked forward the same way they do. */
  private shown = { x: 0, y: 0, heading: null as number | null, run: false, runFor: 0, sent: false };
  /** The path is a long one, so it's run (follow), and how far along it we are, for its easing (runSpeed). */
  private pathRun = false;
  private walked = 0;
  /** How long Shift has been held while steering, for the keys' easing into a run (keyRunSpeed). */
  private keyRunFor = 0;
  private inputEnabled = true;
  /** The tile under the mouse, marked where a click would walk you. */
  private tileHover: TileHover;
  private frozen = false;
  private movingBefore = false;
  /** Walking or running this frame, by keys or along a path. */
  private moving = false;

  constructor(
    scene: Phaser.Scene,
    player: Phaser.GameObjects.Sprite,
    animationManager: AnimationManager,
    wsManager: RoomSocket,
    nav: NavGrid,
    collides: (x: number, y: number) => boolean,
  ) {
    this.scene = scene;
    this.player = player;
    this.animationManager = animationManager;
    this.wsManager = wsManager;
    this.nav = nav;
    this.collides = collides;

    // Phaser matches keys by the character they type, so AZERTY players get the
    // same physical cluster as Z/Q/S/D. Arrows work on every layout.
    const { KeyCodes } = Phaser.Input.Keyboard;
    this.keys = scene.input.keyboard?.addKeys(
      {
        W: KeyCodes.W,
        Z: KeyCodes.Z,
        UP: KeyCodes.UP,
        S: KeyCodes.S,
        DOWN: KeyCodes.DOWN,
        A: KeyCodes.A,
        Q: KeyCodes.Q,
        LEFT: KeyCodes.LEFT,
        D: KeyCodes.D,
        RIGHT: KeyCodes.RIGHT,
        SHIFT: KeyCodes.SHIFT,
      },
      false,
    ) as Record<string, Phaser.Input.Keyboard.Key>;

    scene.input.on("pointerup", this.onPointerUp, this);
    this.tileHover = new TileHover(scene, nav, () => this.inputEnabled);
  }

  private setOff?: () => void;

  /** Calls `then` whenever we set off ourselves: a key, a click on the floor, an errand. */
  onSetOff(then: () => void) {
    this.setOff = then;
  }

  update(delta: number) {
    const input = this.inputEnabled && !typingElsewhere() ? this.readInput() : { x: 0, y: 0, run: false, stick: false };
    if (this.frozen && (!(input.x || input.y) || !this.unfreeze())) return;

    // Keys walk, and run with Shift; a path runs when it's a long one (follow). Both ease into it and a path out of it.
    const steering = !!(input.x || input.y);
    const running = steering ? input.run : this.path.length > 0 && this.pathRun;
    // How people get about, for the visit's summary (usage.ts): each time they set off by keys or the
    // joystick, and each time Shift starts a run.
    if (steering && input.run && !this.keyRunFor) tally("floor_visit", "runs");
    this.keyRunFor = steering && input.run ? this.keyRunFor + delta / 1000 : 0;
    const speed = !running
      ? MOVEMENT_SPEED
      : steering
        ? keyRunSpeed(this.keyRunFor)
        : runSpeed(this.walked, pathLength({ x: this.player.x, y: this.player.y }, this.path));
    const step = (speed * delta) / 1000;
    let manualMoved = false;
    let moving = false;
    let dx = input.x;
    let dy = input.y;

    if (dx || dy) {
      this.path.length = 0;
      this.arrive = undefined;
      this.going = undefined;
      const len = Math.hypot(dx, dy);
      manualMoved = this.moveBy((dx / len) * step, (dy / len) * step);
      moving = manualMoved;
      if (manualMoved && !this.movingBefore) {
        tally("floor_visit", input.stick ? "stick_moves" : "key_moves");
        this.signalMove("manual");
        this.setOff?.();
      }
    } else {
      if (this.path.length) {
        const pos = { x: this.player.x, y: this.player.y };
        advanceAlongPath(pos, this.path, step);
        dx = pos.x - this.player.x;
        dy = pos.y - this.player.y;
        moving = dx !== 0 || dy !== 0;
        if (moving) this.player.setPosition(pos.x, pos.y);
        this.walked += Math.hypot(dx, dy);
      }
    }

    // Steering, facing the heading the others are sent (syncManualMovement), so they turn the same way; on a path, along it.
    let faces = this.animationManager.facingOf(this.player);
    if (manualMoved) {
      const way = headingVector(headingOf(dx, dy)!);
      faces = facing(way.x, way.y, faces);
    } else if (moving) faces = facing(dx, dy, faces);
    this.animationManager.play(this.player, moving ? "run" : "idle", faces);
    this.player.anims.timeScale = moving ? strideAt(speed) : 1;

    this.moving = moving;
    this.movingBefore = manualMoved;
    this.syncManualMovement(manualMoved ? { x: dx, y: dy } : null, delta, manualMoved && running);
    // standing players sort by where their feet are; sitting sets its own depth.
    // Only on a change: setting it at all re-sorts everything on the floor.
    const depth = depthForY(this.player.y);
    if (this.player.depth !== depth) this.player.setDepth(depth);

    if (this.arrive && !this.path.length) {
      const arrive = this.arrive;
      this.arrive = undefined;
      arrive();
    }
  }

  /** Which way the keys (or the joystick) steer, and whether Shift is held to run. */
  private readInput(): Vec & { run: boolean; stick: boolean } {
    const stick = joystick();
    if (stick.x || stick.y) return { x: stick.x, y: stick.y, run: false, stick: true };
    const keys = this.keys;
    if (!keys) return { x: 0, y: 0, run: false, stick: false };
    const held = (...names: string[]) => (names.some((n) => keys[n].isDown) ? 1 : 0);
    return {
      x: held("D", "RIGHT") - held("A", "Q", "LEFT"),
      y: held("S", "DOWN") - held("W", "Z", "UP"),
      run: keys.SHIFT.isDown,
      stick: false,
    };
  }

  private moveBy(dx: number, dy: number): boolean {
    const { x, y } = this.player;
    let nx = x;
    let ny = y;
    if (dx && this.isFree(x + dx, y)) nx = x + dx;
    if (dy && this.isFree(nx, y + dy)) ny = y + dy;
    if (nx === x && ny === y) return false;
    this.player.setPosition(nx, ny);
    return true;
  }

  private isFree(x: number, y: number): boolean {
    const tile = pixelToTile(x, y);
    return isValidTile(tile.tileX, tile.tileY) && !this.collides(x, y);
  }

  private onPointerUp(pointer: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (!this.inputEnabled || over.length || pointer.button !== 0 || wasDrag(this.scene, pointer)) return;
    if (!this.unfreeze()) return;
    this.going = undefined;

    // On a wall, a desk, a tree or beside a wall: as near it as you can stand.
    const clicked = pixelToTile(pointer.worldX, pointer.worldY);
    const goal = this.nav.isWalkable(clicked.tileX, clicked.tileY) ? clicked : this.nav.nearestWalkable(clicked.tileX, clicked.tileY);
    if (!goal) return;
    const path = this.nav.buildPath(this.player.x, this.player.y, goal.tileX, goal.tileY);
    if (!path.length) return;

    this.follow(path, goal.tileX, goal.tileY);
    tally("floor_visit", "click_moves");
    this.signalMove("click");
    this.pulseTile(path[path.length - 1]);
  }

  /** Whether we are free to walk; heading somewhere else gets you out of a seat first. */
  private unfreeze(): boolean {
    if (this.frozen) this.release?.();
    return !this.frozen;
  }

  /**
   * Every walk goes through here so everyone else sees it too. A long one is
   * run, a few steps walked, and the others are told which so they match.
   */
  private follow(path: Vec[], tileX: number, tileY: number, to?: string) {
    this.path = path;
    this.pathRun = pathLength({ x: this.player.x, y: this.player.y }, path) > RUN_FROM_TILES * TILE_SIZE;
    this.walked = 0;
    this.setOff?.();
    // The others walk the path themselves, so our heading is theirs to forget.
    this.shown.sent = false;
    this.arrive = undefined;
    this.wsManager.send({ t: "walk_to", x: tileX, y: tileY, ...(this.pathRun ? { r: 1 as const } : {}), ...(to ? { to } : {}) });
  }

  /**
   * Walks to the reachable tile nearest a world point, then runs `arrive`.
   * Everything you click in the room, and every errand the app sends you on,
   * goes through here, so it works the same from across the room with a mouse
   * or a finger. Steering or clicking the floor on the way drops the errand.
   * `force`: the app sent you (into a meeting, over to someone), so it goes even
   * while you're typing. `avoid`: tiles not to stop on, such as where people stand.
   */
  goTo(
    worldX: number,
    worldY: number,
    arrive?: () => void,
    {
      force = false,
      avoid,
      range = ARRIVE_RANGE,
    }: {
      force?: boolean;
      avoid?: (tileX: number, tileY: number) => boolean;
      /** How many tiles from the goal it may stop, when the goal itself can't be stood on (a board on a wall behind desks). */
      range?: number;
    } = {},
  ) {
    if ((!force && !this.inputEnabled) || !this.unfreeze()) return;
    // A walk to something pressed on the floor (a desk, a board, a door); the app sending you isn't counted.
    if (!force) tally("floor_visit", "object_moves");
    this.going = undefined;
    if (!this.head(worldX, worldY, avoid, range)) return;
    if (this.path.length) this.arrive = arrive;
    else arrive?.();
  }

  /**
   * Sets off for the reachable tile nearest a world point: false when there's
   * none. Already there, we stop where we are (the others are told, if we were
   * partway along a walk they finish for us by themselves).
   */
  private head(worldX: number, worldY: number, avoid?: (tileX: number, tileY: number) => boolean, range = ARRIVE_RANGE, to?: string): boolean {
    const goal = pixelToTile(worldX, worldY);
    const here = pixelToTile(this.player.x, this.player.y);
    const spots: Array<{ tileX: number; tileY: number; away: number; near: number }> = [];
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        const tileX = goal.tileX + dx;
        const tileY = goal.tileY + dy;
        if (!this.nav.isWalkable(tileX, tileY) || avoid?.(tileX, tileY)) continue;
        spots.push({ tileX, tileY, away: dx * dx + dy * dy, near: (tileX - here.tileX) ** 2 + (tileY - here.tileY) ** 2 });
      }
    }
    // Nearest the goal first; between equals, the one on our side, so we don't walk round to the far one.
    spots.sort((a, b) => a.away - b.away || a.near - b.near);

    for (const spot of spots) {
      if (spot.near === 0) {
        this.stand();
        return true;
      }
      const path = this.nav.buildPath(this.player.x, this.player.y, spot.tileX, spot.tileY);
      if (!path.length) continue;
      this.follow(path, spot.tileX, spot.tileY, to);
      return true;
    }
    return false;
  }

  /** Stops partway along a walk the others are finishing for us by themselves: they're told where we are. */
  private stand() {
    const walking = this.path.length > 0;
    this.path.length = 0;
    this.arrive = undefined;
    if (walking) this.sendPosition(null, false);
  }

  /**
   * Someone we're walking over to (clicked, or "Walk to" from People or chat).
   * Planned once, from where they are and where they're walking to, and again
   * only when that changes (they set off, stop, sit or go: personMoved) or we
   * reach a stop on the way. Nothing is looked up frame by frame.
   */
  private going?: {
    id: string;
    self: string;
    route: () => Route | null;
    avoid: () => (tileX: number, tileY: number) => boolean;
    legs: number;
    until: number;
  };

  /** Walks over to someone, standing, sitting or on their way somewhere. */
  walkToPerson(id: string, self: string, route: () => Route | null, avoid: () => (tileX: number, tileY: number) => boolean) {
    if (!route() || !this.unfreeze()) return;
    tally("floor_visit", "person_moves");
    this.going = { id, self, route, avoid, legs: 0, until: performance.now() + WALK_OVER_FOR };
    this.planWalkOver();
  }

  /** Where someone will be has changed: a walk over to them is planned again. */
  personMoved(id: string) {
    if (this.going?.id === id) this.planWalkOver();
  }

  /**
   * Where to go for them now. Standing: beside them. On their way somewhere:
   * beside where they'll stop, if we'd get there after them; if we'd be there
   * well before them, we meet them on their way and walk on with them. Coming
   * over to us: we wait. Both of us walking over to the other at once: one
   * waits (by id) and the other goes, so we meet rather than swap places.
   */
  private planWalkOver() {
    const going = this.going;
    if (!going) return;
    const them = going.route();
    if (!them || going.legs++ >= MOST_LEGS || performance.now() > going.until) return void (this.going = undefined);
    const me = { x: this.player.x, y: this.player.y };
    if (them.to === going.self && going.self < going.id) {
      this.stand();
      this.going = undefined;
      return;
    }
    const end = them.path.at(-1) ?? them.at;
    let goal = end;
    let last = true;
    const theirs = them.path.length ? pathLength(them.at, them.path) : 0;
    if (theirs && travel(Math.hypot(end.x - me.x, end.y - me.y), false) + EARLY_BY_S < travel(theirs, them.run)) {
      // Along their way, the first place we'd reach no later than they do.
      let walked = 0;
      let from = them.at;
      for (const point of them.path) {
        const length = Math.hypot(point.x - from.x, point.y - from.y);
        for (let along = Math.min(TILE_SIZE, length); along <= length; along += TILE_SIZE) {
          const at = { x: from.x + ((point.x - from.x) * along) / length, y: from.y + ((point.y - from.y) * along) / length };
          if (travel(Math.hypot(at.x - me.x, at.y - me.y), false) <= travel(walked + along, them.run)) {
            goal = at;
            last = false;
            break;
          }
        }
        if (!last) break;
        walked += length;
        from = point;
      }
    }
    // Never onto the tile they're making for, nor anyone else's.
    const target = pixelToTile(goal.x, goal.y);
    const others = going.avoid();
    const avoid = (tileX: number, tileY: number) => others(tileX, tileY) || (tileX === target.tileX && tileY === target.tileY);
    if (!this.head(goal.x, goal.y, avoid, ARRIVE_RANGE, going.id)) return void (this.going = undefined);
    const done = () => {
      if (this.going !== going) return;
      // Met on their way: on with them to where they stop. There: done, unless they've gone on meanwhile.
      const now = going.route();
      const away = now ? Math.hypot(now.at.x - this.player.x, now.at.y - this.player.y) : 0;
      if (!last || away > BESIDE * 2) this.planWalkOver();
      else this.going = undefined;
    };
    if (this.path.length) this.arrive = done;
    else done();
  }

  private signalMove(method: "manual" | "click") {
    window.dispatchEvent(new CustomEvent("playerMoved", { detail: { method } }));
  }

  private pulseTile({ x, y }: Vec) {
    const ring = this.scene.add.circle(x, y, 9);
    ring.setStrokeStyle(2, 0xffffff, 0.8);
    ring.setDepth(900);
    this.scene.tweens.add({
      targets: ring,
      scale: 1.9,
      alpha: 0,
      duration: 420,
      ease: "Cubic.easeOut",
      onComplete: () => ring.destroy(),
    });
  }

  /**
   * Keeps everyone else's copy of us within a tile of where we are. While we
   * walk, their copy follows our last heading; we only speak up when the
   * heading changes, when their copy has drifted, and once when we stop.
   */
  private syncManualMovement(moved: Vec | null, delta: number, run: boolean) {
    const heading = moved ? headingOf(moved.x, moved.y) : null;

    if (heading === null) {
      // Only a walk of our own needs a full stop; a click-to-walk path ends by itself.
      if (this.shown.sent && this.shown.heading !== null) this.sendPosition(null, false);
      return;
    }

    // A new heading, or Shift pressed or let go: they need telling.
    if (heading !== this.shown.heading || run !== this.shown.run || !this.shown.sent) return this.sendPosition(heading, run);

    // Walked forward as the others walk it: running, easing in from when they were told.
    if (run) this.shown.runFor += delta / 1000;
    advanceHeading(this.shown, heading, ((run ? keyRunSpeed(this.shown.runFor) : MOVEMENT_SPEED) * delta) / 1000, this.nav);
    const drift = Math.hypot(this.shown.x - this.player.x, this.shown.y - this.player.y);
    if (drift > DRIFT_LIMIT) this.sendPosition(heading, run);
  }

  /** Our tile, with a heading (and whether we run) while we are walking. Resets what the others see. */
  private sendPosition(heading: number | null, run: boolean) {
    const tile = pixelToTile(this.player.x, this.player.y);
    const centre = tileToPixel(tile.tileX, tile.tileY);
    // Still running after a turn: the others carry on at the pace they'd reached, as we do.
    const runFor = this.shown.run && run && this.shown.heading !== null && heading !== null ? this.shown.runFor : 0;
    this.shown = { ...centre, heading, run: heading !== null && run, runFor, sent: true };
    this.wsManager.send({
      t: "move",
      x: tile.tileX,
      y: tile.tileY,
      ...(heading === null ? {} : { d: heading, ...(run ? { r: 1 as const } : {}) }),
    });
  }

  /** Whether you're on the move: what's at hand only counts once you've stopped. */
  isMoving(): boolean {
    return this.moving;
  }

  setInputEnabled(enabled: boolean) {
    this.inputEnabled = enabled;
    if (!enabled) this.tileHover.hide();
  }

  /**
   * Sitting holds the pose, so walking and the idle animation both stop.
   * `release` stands you up when you head somewhere else.
   */
  /**
   * The room put us where it says (a reconnect's welcome): a walk under way
   * stops there, since nobody on the new connection was told of it, and the
   * next click starts afresh.
   */
  halt() {
    this.going = undefined;
    this.path.length = 0;
    this.arrive = undefined;
    this.moving = false;
    this.shown.sent = false;
  }

  /**
   * Stopped where we are, as the floor pauses under a board: everyone else is
   * told, so they don't see us walk on (along a path, or a heading held) while
   * we stand still here.
   */
  stopHere() {
    const walking = this.moving || this.path.length > 0 || (this.shown.sent && this.shown.heading !== null);
    this.going = undefined;
    this.path.length = 0;
    this.arrive = undefined;
    this.moving = false;
    if (walking) this.sendPosition(null, false);
  }

  /** Put somewhere by the floor (it changed under you): there at once, and everyone told. */
  jumpTo(x: number, y: number) {
    this.halt();
    this.player.setPosition(x, y);
    this.sendPosition(null, false);
  }

  setFrozen(frozen: boolean, release?: () => void) {
    this.frozen = frozen;
    this.moving = false;
    this.shown.sent = false;
    this.release = release;
    this.going = undefined;
    this.path.length = 0;
    this.arrive = undefined;
    this.player.anims.timeScale = 1;
  }

  destroy() {
    this.scene.input.off("pointerup", this.onPointerUp, this);
    this.tileHover.destroy();
  }
}

/** Roughly how long a walk takes, in seconds: a long one is run, as on every screen. */
function travel(distance: number, run: boolean): number {
  return distance / (run || distance > RUN_FROM_TILES * TILE_SIZE ? RUN_SPEED : MOVEMENT_SPEED);
}
