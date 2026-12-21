import { meetingChat } from "./meetingChat";
import * as Phaser from "phaser";
import type { ClientMessage, Desk, MeetingUsage, PlayerState, ServerMessage } from "shared-protocol/messages";
import type { PieceChanges } from "shared-protocol/office";
import { floorVersion } from "./officeFloor";
import { PlayerManager } from "./PlayerManager";
import { SeatManager } from "./SeatManager";
import { callManager } from "./CallManager";
import { boards } from "./boards";
import { AnimationManager } from "./AnimationManager";
import { playSound } from "./sounds";
import { pixelToTile, tileToPixel } from "web-shared/lib/types";
import type { AgentVisit } from "shared-protocol/agent";
import { setMeetings, setMeetingUsage } from "./meetings";
import { deskOf, deskState, setDesks } from "./desks";
import { applyPieceChange, setPieceChanges } from "./pieces";
import { heardPiece, heardPieces } from "./decorate";
import { FLOOR_ARRIVED_EVENT, floorSteps, myStatus, myStatusNote, sinceFloorRequested, POKED_YOU_EVENT, TEAMMATE_ARRIVED_EVENT, WAVED_AT_YOU_EVENT } from "./floor";
import { isListening } from "./music";
import { myCalendarBusy } from "./calendar";
import { track } from "web-shared/lib/analytics";
import { stepAside, WAVE_ASIDE_MS } from "./proximity";
import { radarFloor } from "./radar";
import { begin, peak } from "./usage";

const tileKey = ({ tileX, tileY }: { tileX: number; tileY: number }) => `${tileX},${tileY}`;

/** Applies what the room says to the scene and the React overlays. */
export class MessageHandler {
  /** Welcomed once already: every later welcome is a return after a dropped connection. */
  private arrived = false;

  constructor(
    private scene: Phaser.Scene,
    private playerManager: PlayerManager,
    private animationManager: AnimationManager,
    private seats: SeatManager,
    private playerId: string,
    private player: Phaser.GameObjects.Sprite,
    private send: (message: ClientMessage) => void,
    /** The room has put us where it says: any walk of ours under way stops (MovementManager.halt). */
    private placed: () => void = () => {},
    /** Whether the camera is the floor's to move: not while it's held on your desk for decorating (DeskDecorator). */
    private cameraFree: () => boolean = () => true,
    /** The office is on another floor than the one drawn (a layout published): the scene moves onto it (GameScene.moveFloor). */
    private floorMoved: (version: number, desks: Desk[], pieces: PieceChanges, seated: PlayerState[]) => void = () => {},
  ) {}

  /** The chairs as the floor has them now: a new floor has its own (GameScene.moveFloor). */
  setSeats(seats: SeatManager) {
    this.seats = seats;
  }

  /** Back on chairs after the floor changed: whoever the room had sitting, on the new floor's chair. */
  reseat(players: PlayerState[]) {
    for (const player of players) if (player.id !== this.playerId && player.seat !== null) this.seatPlayer(player.id, player.seat, false);
  }

  handleMessage(message: ServerMessage) {
    switch (message.t) {
      case "welcome":
        setDesks(message.desks ?? []);
        setPieceChanges(message.pieces ?? {});
        this.welcome(message.self, message.players);
        boards.welcomed(message.boards, message.self.id);
        setMeetings(message.meetings ?? []);
        if (message.usage) this.meetingUsage(message.usage);
        callManager.welcomed(message.self.id);
        // Back after a layout was published meanwhile, or the floor couldn't be fetched before: onto the one the office is on.
        if (message.floor !== undefined && message.floor !== floorVersion())
          this.floorMoved(message.floor, message.desks ?? [], message.pieces ?? {}, message.players);
        break;
      case "floor":
        heardPieces();
        this.floorMoved(message.version, message.desks, message.pieces, []);
        break;
      case "desks":
        setDesks(message.desks);
        break;
      case "piece":
        // Our own change coming back after a newer one of ours to the same piece: already showing the newer one.
        if (heardPiece(message.key, message.by)) applyPieceChange(message.key, message.change);
        break;
      case "pieces":
        heardPieces();
        setPieceChanges(message.pieces);
        break;
      case "player_joined":
        if (message.player.id === this.playerId) return;
        // Already here (their connection was replaced: another tab, a reconnect): the new one's word replaces the old,
        // seat and all, rather than leaving them sat on a chair they got up from while away.
        if (this.playerManager.getPlayers().has(message.player.id)) {
          this.seats.release(message.player.id);
          this.playerManager.removePlayer(message.player.id);
        }
        this.addUser(message.player);
        radarFloor.place(message.player.id, message.player.x, message.player.y);
        callManager.backOnFloor(message.player.id);
        this.dispatchPlayerList();
        // Walked in, not back after a dropped connection: a sound, and the floor can say hello (docs/product.md).
        if (message.arrived) {
          playSound("join");
          this.tell(TEAMMATE_ARRIVED_EVENT, message.player.id);
        }
        break;
      case "waved":
        radarFloor.gesture(message.from, message.to, "wave");
        this.playerManager.wave(message.from);
        this.playerManager.react(message.to, "bob");
        // Waved at you: the actions over them step aside, so you see their hand.
        if (message.to === this.playerId) {
          stepAside(message.from, WAVE_ASIDE_MS);
          this.tell(WAVED_AT_YOU_EVENT, message.from);
        }
        break;
      case "poked":
        radarFloor.gesture(message.from, message.to, "poke");
        // Poked you: the actions over them step aside, so you see the finger (back as it fades).
        if (message.to === this.playerId) {
          stepAside(message.from);
          this.tell(POKED_YOU_EVENT, message.from);
        }
        this.playerManager.poke(message.from, message.to);
        break;
      case "player_left":
        this.handleUserLeft(message.id);
        break;
      case "moved":
        if (message.id !== this.playerId) {
          this.playerManager.updatePlayerPosition(message.id, message.x, message.y, message.d, message.r === 1);
          radarFloor.moved(message.id, message.x, message.y, message.d, message.r === 1);
        }
        break;
      case "walking":
        if (message.id === this.playerId) break;
        this.playerManager.walkPlayerTo(message.id, message.x, message.y, message.r === 1, message.to);
        radarFloor.walking(message.id, message.x, message.y, message.r === 1);
        break;
      case "move_rejected":
        this.snapLocalPlayer(message.x, message.y);
        break;
      case "agent_visit":
        this.visit(message.id, message.visit, true);
        break;
      case "sat":
        this.seatPlayer(message.id, message.seat, true);
        if (message.id !== this.playerId) radarFloor.walking(message.id, message.x, message.y);
        break;
      case "stood": {
        // The radar's dot gets up too, to where the floor has them stand (no move follows a stand).
        const spot = message.id !== this.playerId ? this.playerManager.standingTile(message.id) : null;
        this.seats.release(message.id);
        this.playerManager.standPlayer(message.id);
        if (spot) radarFloor.walking(message.id, spot.tileX, spot.tileY);
        break;
      }
      case "sit_rejected":
        this.seats.rejected(message.seat);
        break;
      case "meeting_said":
        meetingChat.said(message.message, this.playerId);
        break;
      case "meeting_reacted":
        meetingChat.reacted(message.id, message.emoji);
        break;
      case "meeting_joined":
        meetingChat.joined(message.chat);
        callManager.handleMeeting(message);
        break;
      case "meeting_member_joined":
      case "meeting_member_left":
      case "meetings":
      case "speaking":
      case "meeting_invited":
      case "meeting_error":
      case "sfu":
        callManager.handleMeeting(message);
        break;
      case "meeting_usage":
        this.meetingUsage(message.usage);
        break;
      case "call":
        callManager.handleCall(message);
        break;
      case "status":
        this.playerManager.updatePlayerStatus(message.id, message.status);
        this.dispatchPlayerList();
        window.dispatchEvent(new CustomEvent("playerStatusChanged", { detail: { id: message.id, status: message.status } }));
        break;
      case "agent_state":
        this.playerManager.setAgentState(message.id, message.state, message.last, !!message.listening, !!message.ready);
        this.dispatchPlayerList();
        break;
      case "note":
        this.playerManager.updatePlayerNote(message.id, message.note, () => this.dispatchPlayerList());
        this.dispatchPlayerList();
        break;
      case "listening":
        this.playerManager.updatePlayerListening(message.id, message.on);
        break;
      case "calendar":
        this.playerManager.updatePlayerCalendar(message.id, message.busy, () => this.dispatchPlayerList());
        this.dispatchPlayerList();
        break;
      case "look":
        this.playerManager.changeLook(message.id, message.character, message.face);
        this.dispatchPlayerList();
        break;
      case "renamed":
        this.playerManager.renamePlayer(message.id, message.name);
        this.dispatchPlayerList();
        break;
      case "board_ticket":
      case "boards":
        boards.handleMessage(message);
        break;
    }
  }

  /** Past the place's meeting hours, meetings go voice only until they reset (docs/pricing.md). */
  private meetingUsage(usage: MeetingUsage) {
    setMeetingUsage(usage);
    callManager.setVideoPaused(usage.paused);
  }

  /** Arriving, or coming back after a reconnect: the room's word replaces whatever we had. */
  private welcome(self: PlayerState, players: PlayerState[]) {
    // A new connection starts you as available; busy, away or on a call is said again.
    const status = myStatus();
    if (status !== self.status && status !== "offline") this.send({ t: "status", status });
    // So is a note changed while the connection was down.
    const note = myStatusNote();
    if (!self.guest && JSON.stringify(note) !== JSON.stringify(self.note ?? null)) this.send({ t: "note", note });
    // And music that kept playing through it.
    if (isListening() !== !!self.listening) this.send({ t: "listening", on: isListening() });
    // And a meeting your calendar has you in.
    const busy = self.guest ? null : myCalendarBusy();
    if (JSON.stringify(busy) !== JSON.stringify(self.calendar ?? null)) this.send({ t: "calendar", busy });
    // Everyone else; our own sprite and nameplate stay.
    for (const { id } of this.playerManager.getPlayerList()) {
      if (id === this.playerId) continue;
      this.seats.release(id);
      this.playerManager.removePlayer(id);
    }

    const spawn = tileToPixel(self.x, self.y);
    this.placed();
    this.player.setPosition(spawn.x, spawn.y);
    this.playerManager.showLocalPlayer();
    this.playerManager.updatePlayerNote(this.playerId, self.guest ? null : myStatusNote(), () => this.dispatchPlayerList());
    this.playerManager.updatePlayerCalendar(this.playerId, busy, () => this.dispatchPlayerList());
    this.playerManager.updatePlayerListening(this.playerId, isListening());
    // The view starts where you are, rather than sweeping over from where it was; a reconnect
    // while you decorate leaves it on your desk.
    if (this.cameraFree()) this.scene.cameras.main.centerOn(spawn.x, spawn.y);
    this.animationManager.wear(this.player, self.character);
    this.playerManager.setFace(self.id, self.face);
    this.animationManager.play(this.player, "idle", "down");

    players.forEach((player) => this.addUser(player, false));
    // Agents over with someone go beside them once everyone's placed.
    for (const player of players) if (player.agentVisit) this.visit(player.id, player.agentVisit, false);
    radarFloor.reset();
    for (const player of players) if (player.id !== this.playerId) radarFloor.place(player.id, player.x, player.y);
    // Calls with whoever's back go on; one with someone who isn't waits a moment for them (CallManager).
    callManager.onFloorNow(new Set(players.map((player) => player.id)));
    this.dispatchPlayerList();
    // Arriving, the room put you a few steps from your desk: walk in and sit
    // down (docs/product.md). Back after a dropped connection, to the chair you were on.
    if (this.arrived) return this.seats.resit();
    this.arrived = true;
    // Who shows up, and with how many already there: whether a team is on the floor together.
    // And how long they waited for it, from the floor being asked for to here.
    track("floor_entered", { people_here: players.length, load_ms: sinceFloorRequested(), ...floorSteps() });
    // And the visit, told as it ends: how long, and how they got about (docs/analytics.md).
    begin("floor_visit", { people_here: players.length });
    this.scene.tweens.add({ targets: this.scene.cameras.main, alpha: 1, duration: 260, ease: "Cubic.easeOut" });
    window.dispatchEvent(new Event(FLOOR_ARRIVED_EVENT));
    const desk = deskOf(deskState().desks, this.playerId);
    if (desk) this.seats.walkToDesk(desk.seat);
  }

  private addUser(player: PlayerState, visit = true) {
    this.playerManager.addPlayer(player.id, player.name, player.x, player.y, player.character, player.status, player.guest);
    this.playerManager.setFace(player.id, player.face);
    if (player.agent) this.playerManager.markAgent(player.id, typeof player.agent === "string" ? player.agent : "mcp");
    if (player.agent) this.playerManager.setAgentState(player.id, player.agentState ?? "idle", player.agentLast ?? null, !!player.agentListening, !!player.agentReady);
    this.playerManager.updatePlayerNote(player.id, player.note, () => this.dispatchPlayerList());
    this.playerManager.updatePlayerCalendar(player.id, player.calendar, () => this.dispatchPlayerList());
    this.playerManager.updatePlayerListening(player.id, !!player.listening);
    if (player.seat !== null) this.seatPlayer(player.id, player.seat, false);
    if (visit && player.agentVisit) this.visit(player.id, player.agentVisit, false);
  }

  /**
   * An agent over to someone it asked (room.ts agentVisit): to the free tile
   * beside where they are (or where they'd get up from their chair), or
   * beside their desk while they're elsewhere. Placed there already when it
   * was there before we came (`walk` false).
   */
  private visit(id: string, visit: AgentVisit, walk: boolean) {
    if (id === this.playerId) return;
    this.seats.release(id);
    if (this.playerManager.setAgentVisit(id, visit) && walk) this.dispatchPlayerList();
    const taken = new Set<string>();
    for (const [other, them] of this.playerManager.getPlayers()) if (other !== id) taken.add(tileKey(pixelToTile(them.x, them.y)));
    taken.add(tileKey(pixelToTile(this.player.x, this.player.y)));
    const spot = this.playerManager.visitPlayer(id, this.visitTarget(visit), visit.to, (tileX, tileY) => taken.has(tileKey({ tileX, tileY })), walk);
    if (spot) radarFloor.walking(id, spot.tileX, spot.tileY);
  }

  /** Where the one an agent asked is, for it to stand beside: on the floor, or at their desk. */
  private visitTarget(visit: AgentVisit): { x: number; y: number } {
    if (visit.to === this.playerId) return this.seats.standPoint() ?? { x: this.player.x, y: this.player.y };
    const route = this.playerManager.routeOf(visit.to);
    if (route) {
      const stand = this.playerManager.standingTile(visit.to);
      if (stand) return tileToPixel(stand.tileX, stand.tileY);
      return route.path.at(-1) ?? route.at;
    }
    return this.seats.standPoint(visit.seat) ?? tileToPixel(visit.x, visit.y);
  }

  private seatPlayer(id: string, seat: number, walk: boolean) {
    if (id === this.playerId || !Number.isFinite(seat)) return;
    // An agent back at its desk from someone it asked.
    if (this.playerManager.setAgentVisit(id, null) && walk) this.dispatchPlayerList();
    const pose = this.seats.occupy(seat, id);
    if (pose) this.playerManager.sitPlayer(id, pose, walk);
  }

  private snapLocalPlayer(x: number, y: number) {
    const target = tileToPixel(x, y);
    this.scene.tweens.add({ targets: this.player, x: target.x, y: target.y, duration: 150, ease: "Power2" });
  }

  private handleUserLeft(id: string) {
    this.seats.release(id);
    this.playerManager.removePlayer(id);
    radarFloor.left(id);
    callManager.leftFloor(id);
    this.dispatchPlayerList();
  }

  /** Tells the page about someone, by id and the name the floor knows them by. */
  private tell(type: string, id: string) {
    const name = this.playerManager.getPlayerName(id);
    if (name) window.dispatchEvent(new CustomEvent(type, { detail: { id, name } }));
  }

  /** Everyone on the floor, as views show them (People, the dock), told again. */
  dispatchPlayerList() {
    const list = this.playerManager.getPlayerList();
    peak("floor_visit", "most_people", list.length);
    window.dispatchEvent(new CustomEvent("playerListUpdated", { detail: list }));
  }
}
