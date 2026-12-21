import * as Phaser from "phaser";
import { drawOutline, type FloorBox } from "./floorOutline";
import { AnimationManager } from "./AnimationManager";
import type { CardinalDirection } from "./facing";
import { ChairSpec, MapAnchor, depthForY } from "./MapManager";
import type { RoomSocket } from "./RoomSocket";
import type { GoTo } from "./MovementManager";
import type { ActionAt } from "./actions";
import { meetingsState, peopleInMeetings, subscribeMeetings } from "./meetings";
import { TableSign } from "./TableSign";
import { sceneText } from "./sceneText";
import { pixelToTile } from "web-shared/lib/types";
import { FLOOR, isDesk } from "shared-protocol/map";
import { deskOfSeat } from "shared-protocol/office";
import { cancelClaim, confirmClaim, deskAt, deskOf, deskState, openToClaim, requestClaim, setFindDesk, setGoHome, setMySeat, subscribeDesks } from "./desks";
import { floorStatusOf, subscribeFloor } from "./floor";
import { DeskPlate } from "./DeskPlate";
import { decorateState, subscribeDecorate } from "./decorate";
import { offFloor, wasDrag } from "./CameraRig";
import { closeDeskCard, deskCardOf, openDeskCard, placeDeskCard } from "./deskCard";
import { toCss } from "./plates";

/**
 * Where a seated character sits relative to the chair's base, and whether they
 * draw in front of the chair or behind it. Facing away puts you behind the
 * backrest, which is what makes the desk in front read as covering your legs.
 */
const SEAT: Record<ChairSpec["direction"], { dx: number; dy: number; depth: number; exit: number }> = {
  down: { dx: 0, dy: -12, depth: -0.5, exit: -54 },
  up: { dx: 0, dy: -32, depth: -2, exit: 20 },
};

const REACH = 56;
/** How close a desk's plate shows: about the desk you're at or walking past. */
const PLATE_REACH = 96;
const SELF = "self";

/** The meeting room's zone: its table carries a tag saying whether a meeting is on. */
const MEETING_ZONE = "meeting";

export interface SeatPose {
  x: number;
  y: number;
  depth: number;
  direction: CardinalDirection;
  standX: number;
  standY: number;
}

interface Seat extends ChairSpec {
  baseY: number;
  occupant?: string;
}

export class SeatManager {
  private scene: Phaser.Scene;
  private player: Phaser.GameObjects.Sprite;
  private animations: AnimationManager;
  private ws?: RoomSocket;
  private seats: Seat[] = [];
  private byId = new Map<number, Seat>();
  /** The free chair within reach, and the one under the pointer: each outlined. */
  private ring: Phaser.GameObjects.Graphics;
  private hoverRing: Phaser.GameObjects.Graphics;
  private hovered?: Seat;
  private tag?: TableSign;
  private hitAreas: Phaser.GameObjects.Zone[] = [];
  private nearest?: { seat: Seat; distance: number };
  private seated?: Seat;
  private dirty = false;
  private onSitChange?: (seated: boolean) => void;
  private goTo?: GoTo;
  private unsubscribe?: () => void;
  private unsubscribeDesks: () => void;
  private unsubscribeFloor: () => void;
  private unsubscribeDecorate: () => void;
  /** Whose desk it is, on each desk while its owner is away (docs/product.md). */
  private plates = new Map<number, DeskPlate>();
  /** How many the table's tag says are in meetings; who's talking changes often, the count rarely. */
  private inMeetings = -1;

  constructor(
    scene: Phaser.Scene,
    player: Phaser.GameObjects.Sprite,
    animations: AnimationManager,
    chairs: ChairSpec[],
    private readonly selfId: string,
    table?: MapAnchor,
    /** A chair pressed, answered on the floor (MapManager.press). */
    private readonly press: (key: string, taken?: boolean) => void = () => {},
    /** Where a piece's own pixels are (MapManager.pieceBox): someone's desk is outlined round the desk itself. */
    private readonly pieceBox: (key: string) => FloorBox | null = () => null,
  ) {
    this.scene = scene;
    this.player = player;
    this.animations = animations;
    this.seats = chairs.map((c) => ({ ...c, baseY: c.y + 16 }));
    this.seats.forEach((seat) => this.byId.set(seat.id, seat));

    this.ring = scene.add.graphics();
    this.hoverRing = scene.add.graphics();

    // a tag in the middle of the meeting table, so anyone walking past can see
    // whether a meeting is on, and how many are in it
    if (table && this.seats.some((seat) => seat.zone === MEETING_ZONE)) {
      this.tag = new TableSign(scene, table.x + table.width / 2, table.y + table.height / 2);
      this.tag.container.setDepth(table.y + table.height + 1);
      this.showMeetings();
      this.unsubscribe = subscribeMeetings(() => this.showMeetings());
    }

    // A plate on each desk, on the desktop: above a chair facing up, below one facing down.
    this.seats.forEach((seat) => {
      if (!isDesk(seat.id)) return;
      const up = seat.direction === "up";
      const y = up ? seat.y - 38 : seat.baseY - 2;
      // The claim chip on the desk, clear of whoever stands at the chair and their name: at the back of a
      // desk south of its chair, growing up when it asks; just under a chair north of its desk, growing down.
      const chip = up ? { y: seat.y - 50, hang: "bottom" as const } : { y: seat.baseY - 6, hang: "top" as const };
      this.plates.set(
        seat.id,
        new DeskPlate(
          scene,
          seat.x,
          y,
          chip,
          depthForY(up ? seat.baseY : seat.baseY + 48) + 1,
          () => sceneText(),
          (owner) => (owner.mine ? this.goToDesk(seat.id) : openDeskCard({ id: owner.userId, name: owner.name, seat: seat.id })),
          { claim: () => requestClaim(seat.id, this.selfId), confirm: () => confirmClaim(seat.id), cancel: cancelClaim },
        ),
      );
    });
    this.unsubscribeDesks = subscribeDesks(() => this.changed());
    setGoHome(() => {
      const mine = deskOf(deskState().desks, this.selfId);
      if (mine) this.goToDesk(mine.seat);
    });
    setFindDesk(() => {
      const free = this.nearestFreeDesk();
      if (free) this.goToDesk(free.id);
      return !!free;
    });
    // An owner's dot follows them in and out of the office.
    this.unsubscribeFloor = subscribeFloor(() => this.showPlates());
    // While a desk is decorated the plates step aside, so nothing sits over what's being arranged.
    this.unsubscribeDecorate = subscribeDecorate(() => {
      if (decorateState().desk) closeDeskCard();
      this.showPlates();
    });

    this.seats.forEach((seat) => {
      // A desk is pointed at anywhere on it or its chair: it's the desk that's someone's.
      const { x: bx, y: by, w: bw, h: bh } = this.boxOf(seat);
      const zone = scene.add.zone(bx, by, bw, bh).setOrigin(0).setInteractive({ useHandCursor: true });
      // Pointing at a free seat outlines it, as coming near does: somewhere to sit. Someone else's desk too: it opens to them.
      zone.on("pointerover", () => {
        this.hovered = seat;
        this.showHover();
      });
      zone.on("pointerout", () => {
        if (this.hovered !== seat) return;
        this.hovered = undefined;
        this.showHover();
      });
      zone.on("pointerup", (pointer: Phaser.Input.Pointer) => {
        if (decorateState().desk || pointer.button !== 0 || wasDrag(scene, pointer) || offFloor(scene, pointer)) return;
        pointer.event.stopPropagation();
        // Someone else's desk stands for them: pressed, it's what you can do with them, there on it.
        const owner = this.reserved(seat) ? deskAt(deskState().desks, seat.id) : undefined;
        if (owner) return openDeskCard({ id: owner.userId, name: owner.name, seat: seat.id });
        const taken = this.seated !== seat && (!!seat.occupant || this.reserved(seat));
        this.press(seat.key, taken);
        if (this.seated === seat) return this.stand();
        if (taken) return;
        this.walkTo(seat);
      });
      this.hitAreas.push(zone);
    });
  }

  attach(ws: RoomSocket, onSitChange: (seated: boolean) => void, goTo: GoTo) {
    this.ws = ws;
    this.onSitChange = onSitChange;
    this.goTo = goTo;
  }

  seatedDirection(): CardinalDirection | undefined {
    return this.seated?.direction;
  }

  /** Where someone gets up onto from a chair, in world pixels: from the one you're on when no chair is given. */
  standPoint(seatId?: number | null): { x: number; y: number } | null {
    const seat = seatId === undefined ? this.seated : seatId === null ? undefined : this.byId.get(seatId);
    if (!seat) return null;
    const pose = this.poseFor(seat);
    return { x: pose.standX, y: pose.standY };
  }

  /** What you can do here: stand up while sitting, or sit on the free chair beside you. */
  action(): ActionAt | null {
    if (this.seated) return { action: "stand", distance: 0, run: () => this.stand() };
    const near = this.nearest;
    return near ? { action: "sit", distance: near.distance, run: () => !near.seat.occupant && this.sit(near.seat) } : null;
  }

  leave() {
    this.stand();
  }

  poseFor(seat: Seat): SeatPose {
    const shift = SEAT[seat.direction];
    return {
      x: seat.x + shift.dx,
      y: seat.baseY + shift.dy,
      depth: depthForY(seat.baseY) + shift.depth,
      direction: seat.direction,
      standX: seat.x,
      standY: seat.baseY + shift.exit,
    };
  }

  /** Someone else sat down, so the chair is theirs and no longer offered to us. */
  occupy(seatId: number, playerId: string): SeatPose | undefined {
    this.release(playerId);
    const seat = this.byId.get(seatId);
    if (!seat) return undefined;
    seat.occupant = playerId;
    this.changed();
    return this.poseFor(seat);
  }

  release(playerId: string) {
    this.seats.forEach((seat) => {
      if (seat.occupant === playerId) seat.occupant = undefined;
    });
    this.changed();
  }

  /** Walks over and sits, unless someone beats us to it; from another seat this gets you up first. */
  private walkTo(seat: Seat, byYou = true) {
    const { standX, standY } = this.poseFor(seat);
    this.goTo?.(standX, standY, () => {
      if (!seat.occupant && !this.seated) this.sit(seat, byYou);
    });
  }

  /**
   * Arrived a few steps from your desk (docs/product.md): walk in and sit down, in
   * sight of everyone. Steering or clicking elsewhere on the way lets it go. It
   * isn't you sitting, so the hint for sitting still shows.
   */
  walkToDesk(seatId: number) {
    const seat = this.byId.get(seatId);
    if (seat && !this.seated) this.walkTo(seat, false);
  }

  /** Your desk's chip was pressed: walk there and sit, getting up first if you're sitting elsewhere. */
  private goToDesk(seatId: number) {
    const seat = this.byId.get(seatId);
    if (!seat || this.seated === seat) return;
    if (this.seated) this.stand();
    this.walkTo(seat);
  }

  /** The free desk nearest you, as the crow flies: one nobody has, nobody sits at, or the one you're at already. */
  private nearestFreeDesk(): Seat | undefined {
    const { desks } = deskState();
    let best: { seat: Seat; distance: number } | undefined;
    for (const seat of this.seats) {
      if (!isDesk(seat.id)) continue;
      if (this.seated === seat && !deskAt(desks, seat.id)) return seat;
      if (seat.occupant || deskAt(desks, seat.id)) continue;
      const distance = Math.hypot(seat.x - this.player.x, seat.baseY - this.player.y);
      if (!best || distance < best.distance) best = { seat, distance };
    }
    return best?.seat;
  }

  /** The desk offering itself to you last frame, so a change is shown once. */
  private lastOffered: number | null = null;

  /** Someone else's desk: nobody but its owner sits there, unless the demo office has opened it to claim (desks.ts openToClaim). */
  private reserved(seat: Seat): boolean {
    const { desks } = deskState();
    const desk = deskAt(desks, seat.id);
    return !!desk && desk.userId !== this.selfId && !openToClaim(desks, seat.id, this.selfId);
  }

  /** Each desk's plate: whose it is while they're away from it, "Your desk" for yours, "Claim desk" on a free one you sit at. */
  private showPlates() {
    const { desks, canClaim, asking, claimed } = deskState();
    const decorating = decorateState().desk !== null;
    this.plates.forEach((plate, id) => {
      if (decorating) return plate.show(null, false);
      const seat = this.byId.get(id);
      // Someone else's desk you're sitting at, open to claim: it offers itself as a free one would.
      const desk = seat?.occupant === SELF && openToClaim(desks, id, this.selfId) ? undefined : deskAt(desks, id);
      const mine = desk?.userId === this.selfId;
      const there = !!seat && (seat.occupant === desk?.userId || (mine && seat.occupant === SELF));
      plate.show(
        desk && !there ? { userId: desk.userId, name: desk.name, mine, status: mine ? null : floorStatusOf(desk.userId) } : null,
        // Free, and nobody else on its chair: you sitting there is the likeliest moment to want it.
        !desk && canClaim && (!seat?.occupant || seat.occupant === SELF),
      );
      plate.setAsking(asking === id);
      plate.setClaimed(claimed === id);
    });
  }

  /** The claim on a free desk keeps to the name tags' size as the camera pulls back. */
  setClaimScale(scale: number) {
    this.plates.forEach((plate) => plate.setClaimScale(scale));
  }

  /** After a reconnect the room has forgotten where we sat, so sit down again. */
  resit() {
    const seat = this.seated;
    if (!seat) return;
    this.seated = undefined;
    seat.occupant = undefined;
    this.sit(seat, false);
  }

  /** The server gave the chair to whoever asked first. */
  /** The room said no to sitting on this seat: up again, if it's still the one we're on (not one sat on since). */
  rejected(seat: number) {
    if (this.seated && this.seated.id !== seat) return;
    this.stand();
  }

  private changed() {
    // A card on a desk that isn't theirs any more (they moved, or let it go) goes with it.
    const card = deskCardOf();
    if (card && deskAt(deskState().desks, card.seat)?.userId !== card.id) closeDeskCard();
    this.dirty = true;
    this.showPlates();
    this.showHover();
  }

  /**
   * The seat under the pointer, outlined while it's free to sit on and isn't already the one within reach;
   * someone else's desk always, sat at or not, since pressing it opens to them.
   */
  private showHover() {
    const seat = this.hovered;
    this.hoverRing.clear();
    if (!seat || seat === this.nearest?.seat || decorateState().desk) return;
    if (!this.reserved(seat) && seat.occupant) return;
    this.outline(this.hoverRing, seat);
  }

  /** Where a seat is pointed at: a desk anywhere on it or its chair, as one; any other chair, the chair. */
  private boxOf(seat: Seat): FloorBox {
    const [x, y, w, h] = seat.box;
    const top = this.deskBox(seat);
    if (!top) return { x, y, w, h };
    const left = Math.min(x, top.x);
    const up = Math.min(y, top.y);
    return { x: left, y: up, w: Math.max(x + w, top.x + top.w) - left, h: Math.max(y + h, top.y + top.h) - up };
  }

  /** A desk seat's desk, to its own pixels; null for any other chair. */
  private deskBox(seat: Seat): FloorBox | null {
    const desk = isDesk(seat.id) ? deskOfSeat(seat.id) : null;
    const body = desk ? FLOOR.desks[desk]?.body?.key : undefined;
    return body ? this.pieceBox(body) : null;
  }

  /**
   * Draws a seat's outline round what pressing it acts on. Someone's desk: the desk, tight to it, over what
   * stands on it and behind its chair. Otherwise the chair you'd sit on, at its own depth, so a desk hides
   * the half of it that hides the chair.
   */
  private outline(ring: Phaser.GameObjects.Graphics, seat: Seat) {
    const desk = this.reserved(seat) ? deskOfSeat(seat.id) : null;
    const box = desk ? this.deskBox(seat) : null;
    if (desk && box) return drawOutline(ring, box, FLOOR.desks[desk].depth + 0.75);
    const [x, y, w, h] = seat.box;
    drawOutline(ring, { x, y, w, h }, depthForY(seat.baseY) + (seat.direction === "down" ? -0.5 : 0.5));
  }

  /** The table's tag: "Meeting", and how many are in meetings when any are on. */
  private showMeetings() {
    const people = peopleInMeetings(meetingsState().meetings);
    if (people === this.inMeetings) return;
    this.inMeetings = people;
    const label = sceneText().meeting;
    this.tag?.set(people ? `${label} · ${people}` : label, people > 0);
  }

  /** Sits down here, and tells the room; `byYou` unless the floor sat you (arriving at your desk, a reconnect). */
  private sit(seat: Seat, byYou = true) {
    const pose = this.poseFor(seat);
    this.seated = seat;
    seat.occupant = SELF;

    this.player.setPosition(pose.x, pose.y);
    this.animations.sit(this.player, seat.direction);
    // The chair takes your weight: the same hop a press gives it, as you land.
    if (byYou) this.press(seat.key);
    this.player.setDepth(pose.depth);

    this.onSitChange?.(true);
    this.changed();

    setMySeat(seat.id);
    const tile = pixelToTile(seat.x, seat.y);
    this.ws?.send({ t: "sit", seat: seat.id, x: tile.tileX, y: tile.tileY });
    this.ring.clear();
  }

  /** Gets up and tells the room: by you, or because the room gave the chair to someone else. */
  private stand() {
    const seat = this.seated;
    if (!seat) return;
    this.seated = undefined;
    if (seat.occupant === SELF) seat.occupant = undefined;

    const pose = this.poseFor(seat);
    this.player.setPosition(pose.standX, pose.standY);
    this.animations.play(this.player, "idle", seat.direction);
    this.onSitChange?.(false);
    setMySeat(null);
    this.changed();

    const tile = pixelToTile(pose.standX, pose.standY);
    this.ws?.send({ t: "stand", x: tile.tileX, y: tile.tileY });
  }

  update() {
    if (!this.seated) this.findNearest();
    // A free desk offers itself while you sit at it, and only then; getting up takes its question with you.
    const { desks, canClaim, asking } = deskState();
    const at = this.seated;
    const offered = canClaim && at && isDesk(at.id) && (!deskAt(desks, at.id) || openToClaim(desks, at.id, this.selfId)) ? at.id : null;
    if (asking !== null && asking !== at?.id) cancelClaim();
    // A demo office desk can open to claim while you sit at it (time does it, not a message): its plate says so then.
    if (offered !== this.lastOffered) {
      this.lastOffered = offered;
      this.showPlates();
    }
    this.plates.forEach((plate, id) => {
      const seat = this.byId.get(id)!;
      // At the chair itself its outline says it; an owner's plate folds back rather than cover your name.
      const atChair = this.nearest?.seat === seat;
      // While a desk offers itself, the others keep to their faces, so the offer stands alone. Near it, or pointing at its chair, it opens to the name.
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, seat.x, seat.baseY) < PLATE_REACH || this.hovered === seat;
      plate.setNear(offered === null && !atChair && near);
      plate.setOffered(id === offered);
    });
    // A desk's card stands over the desk as the camera moves.
    const card = deskCardOf();
    const seat = card ? this.byId.get(card.seat) : undefined;
    if (seat) {
      const box = this.deskBox(seat) ?? this.boxOf(seat);
      const at = toCss(this.scene, box.x + box.w / 2, box.y);
      placeDeskCard(at.x, at.y);
    }
  }

  /** The free chair within reach, outlined: what E or its hint sits you on. */
  private findNearest() {
    let best: { seat: Seat; distance: number } | undefined;
    for (const seat of this.seats) {
      if (seat.occupant || this.reserved(seat)) continue;
      const distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, seat.x, seat.baseY);
      if (distance < (best?.distance ?? REACH)) best = { seat, distance };
    }

    const same = best?.seat === this.nearest?.seat;
    this.nearest = best;
    if (same && !this.dirty) return;
    this.dirty = false;

    this.ring.clear();
    if (best) this.outline(this.ring, best.seat);
    this.showHover();
  }

  destroy() {
    closeDeskCard();
    this.unsubscribe?.();
    this.unsubscribeDesks();
    setGoHome(null);
    setFindDesk(null);
    this.unsubscribeFloor();
    this.unsubscribeDecorate();
    this.plates.forEach((plate) => plate.destroy());
    setMySeat(null);
    this.hitAreas.forEach((zone) => zone.destroy());
    this.ring.destroy();
    this.hoverRing.destroy();
    this.tag?.container.destroy();
  }
}
