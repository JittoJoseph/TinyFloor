import { floorStep, LEAN_IN_EVENT, leaningIn, onFloorLook, onFloorRename, onFloorShown, POKE_EVENT, WALK_TO_PERSON_EVENT, WAVE_EVENT } from "../lib/floor";
import type { CalendarBusy, StatusNote } from "shared-protocol/messages";
import { CALENDAR_BUSY_EVENT } from "../lib/calendar";
import * as Phaser from "phaser";
import type { RoomTicket } from "web-shared/lib/api";
import { RoomSocket } from "../lib/RoomSocket";
import { PlayerManager } from "../lib/PlayerManager";
import { ProximityManager } from "../lib/ProximityManager";
import { callManager } from "../lib/CallManager";
import { AnimationManager } from "../lib/AnimationManager";
import { MovementManager } from "../lib/MovementManager";
import { MapManager } from "../lib/MapManager";
import { SeatManager } from "../lib/SeatManager";
import { attachDesks } from "../lib/desks";
import { attachDecorate, walkedOff } from "../lib/decorate";
import { DeskDecorator } from "../lib/DeskDecorator";
import { MessageHandler } from "../lib/MessageHandler";
import { FloorBoards } from "../lib/FloorBoards";
import type { GoTo } from "../lib/MovementManager";
import { boards } from "../lib/boards";
import { doAction, offerAction, type ActionAt } from "../lib/actions";
import { typingElsewhere } from "../lib/typing";
import { setTouchInput } from "../lib/input";
import { touchFirst } from "../lib/touch";
import { TILE_SIZE, pixelToTile, tileToPixel } from "web-shared/lib/types";
import { MEETING_ROOM_EVENT, meetingOf, WALK_TO_MEETING_EVENT } from "../lib/meetings";
import { inZone, MEETING_ZONE, standingSpot } from "../lib/meetingRoom";
import type { MapAnchor } from "../lib/MapManager";
import { cssZoom } from "../lib/plates";
import { CameraRig } from "../lib/CameraRig";
import { WalkOverlay } from "../lib/WalkOverlay";
import { ChristmasPresents } from "../lib/ChristmasPresents";
import { Snowfall } from "../lib/Snowfall";
import { isChristmas } from "../lib/christmas";
import { onPrefsChange, prefs } from "../lib/prefs";
import { did, SETTLE_CHEER_EVENT, setFloorSpot } from "../lib/settle";
import { WalkSpot } from "../lib/WalkSpot";
import { radarFloor } from "../lib/radar";
import { chat } from "../lib/ChatSocket";
import { note, tally } from "../lib/usage";
import { floorOffice, moveOntoFloor, officeFloorAt } from "../lib/officeFloor";
import { floorWalls } from "../lib/floorWalls";
import { setDesks } from "../lib/desks";
import { setPieceChanges } from "../lib/pieces";
import { close as closeDecorate } from "../lib/decorate";
import type { Desk, PlayerState } from "shared-protocol/messages";
import type { PieceChanges } from "shared-protocol/office";

const CAMERA_LERP = 0.08;
/** How close the camera sits wherever there is room for it: far enough out that you see the office round you, not just your corner of it. */
const CAMERA_ZOOM = 0.8;
/** How big name tags and desk plates stay on screen, however near or far the camera is. */
const TAG_ZOOM = 1.08;
/** On a small screen it pulls back until at least this many tiles show each way... */
const MIN_TILES_SHORT = 15;
const MIN_TILES_LONG = 24;
/** ...but never so far that people and their names get too small to read. */
const MIN_ZOOM = 0.62;
/** How far you can zoom from the usual view, out and in, a step at a time; remembered on this device. */
const ZOOM_RANGE: [number, number] = [0.6, 2.4];
const ZOOM_STEP = 1.15;
/** Zoomed all the way out, the view is at most this much of the floor each way, so there's always more to drag to. */
const MOST_IN_VIEW = 0.8;
const ZOOM_KEY = "tinyfloor:zoom-v2";
/** Zoom saved against the closer usual view the floor had before (1.2), carried over so it shows the same. */
const OLD_ZOOM_KEY = "tinyfloor:zoom";
const OLD_CAMERA_ZOOM = 1.2;
/** How much closer the view leans in while the tour points at your desk's Claim: a little, never past the closest you can zoom. */
const LEAN_IN = 1.25;

function savedZoom(): number {
  try {
    let value = Number(localStorage.getItem(ZOOM_KEY));
    if (!value) {
      const old = Number(localStorage.getItem(OLD_ZOOM_KEY));
      if (old) {
        value = Phaser.Math.Clamp((old * OLD_CAMERA_ZOOM) / CAMERA_ZOOM, ...ZOOM_RANGE);
        localStorage.setItem(ZOOM_KEY, String(value));
        localStorage.removeItem(OLD_ZOOM_KEY);
      }
    }
    return value ? Phaser.Math.Clamp(value, ...ZOOM_RANGE) : 1;
  } catch {
    return 1;
  }
}

const tileKey = ({ tileX, tileY }: { tileX: number; tileY: number }) => `${tileX},${tileY}`;

/**
 * The camera's zoom for a floor this size. A big screen gets the usual close
 * view; a phone pulls back so you can see where you are going, with enough of
 * the room around you on both sides of the short edge.
 */
function zoomFor(width: number, height: number, mapWidth: number, mapHeight: number): number {
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const fit = Math.min(short / (MIN_TILES_SHORT * TILE_SIZE), long / (MIN_TILES_LONG * TILE_SIZE));
  // Never so far out that the map stops short of an edge and leaves a void past it.
  const cover = Math.max(width / mapWidth, height / mapHeight);
  return Math.max(Phaser.Math.Clamp(fit, MIN_ZOOM, CAMERA_ZOOM), cover);
}

class GameScene extends Phaser.Scene {
  private player!: Phaser.GameObjects.Sprite;
  private wsManager!: RoomSocket;
  /** Left before or after starting (leave): the room isn't joined. */
  private left = false;
  /** Where you appear, chosen before the room is joined. */
  private spawnTile!: { tileX: number; tileY: number };
  private playerManager!: PlayerManager;
  private proximityManager!: ProximityManager;
  private animationManager!: AnimationManager;
  private movementManager!: MovementManager;
  private mapManager!: MapManager;
  private messageHandler!: MessageHandler;
  private floorBoards?: FloorBoards;
  private unsubscribeBoards?: () => void;
  private seatManager?: SeatManager;
  private deskDecorator?: DeskDecorator;
  private windowListeners: Array<[string, EventListener]> = [];
  private unsubscribeShown?: () => void;
  private unsubscribeRename?: () => void;
  private unsubscribeLook?: () => void;
  private unsubscribeTyping?: () => void;
  /** Who has a typing bubble over them, and where they're writing (showTyping). */
  private typists = new Map<string, string>();
  /** How much closer or further than the usual view you've zoomed (1 is the usual). */
  private userZoom = savedZoom();
  /** Leaning in for the tour (lib/floor leanInOnFloor): closer than userZoom for a moment, not kept. */
  private leaning = leaningIn();
  /** The floor's camera: following you, dragged, zoomed (lib/CameraRig). */
  private cameraRig?: CameraRig;
  /** At Christmas: the presents outside with the hat in them, and snow unless you've turned it off (lib/christmas). */
  private presents?: ChristmasPresents;
  private snow?: Snowfall;
  private unsubscribeSnow?: () => void;
  /** Where you can walk, shown for working on the floor (lib/WalkOverlay). */
  private walkOverlay?: WalkOverlay;
  private walkSpot?: WalkSpot;
  /** The meeting room, and whether we stand in it. */
  private meetingZone?: MapAnchor;
  private insideRoom = false;
  /** The meeting we are in, and whether we have reached the room since joining it. */
  private trackedMeeting: string | null = null;
  private reachedRoom = false;

  constructor(
    private name: string,
    private character: string,
    /** The signed-in person's id, which is also their id in the room. */
    private playerId: string,
    /** Gets a fresh ticket for this room from the API, for every connection attempt. */
    private ticketFor: () => Promise<RoomTicket>,
  ) {
    super({ key: "GameScene" });
  }

  preload() {
    floorStep("scene");
    this.mapManager = new MapManager(this);
    this.mapManager.preload();

    this.animationManager = new AnimationManager(this);
    this.animationManager.preload(this.character);
    if (isChristmas()) ChristmasPresents.preload(this);

    const mapWidth = this.mapManager.getMapWidth();
    const mapHeight = this.mapManager.getMapHeight();
    this.cameras.main.setBounds(0, 0, mapWidth, mapHeight);
    this.cameras.main.setZoom(this.cameraZoom(this.scale.width, this.scale.height));
    this.spawnTile = this.mapManager.getSpawnTile();

    // The room is joined now, while the files load and the floor is built, not
    // after: what it says meanwhile waits for create to listen (below). A
    // reconnect puts you back where you were, not at the spawn tile.
    this.wsManager = new RoomSocket(this.ticketFor, () => {
      const tile = this.player ? pixelToTile(this.player.x, this.player.y) : this.spawnTile;
      return { x: tile.tileX, y: tile.tileY };
    });
    if (!this.left) this.wsManager.connect();
  }

  /** The floor's chairs, as the floor has them now, each one yours to sit on. */
  private makeSeats(): SeatManager {
    const seats = new SeatManager(
      this,
      this.player,
      this.animationManager,
      this.mapManager.getChairs(),
      this.playerId,
      this.mapManager.getTable(),
      (key, taken) => this.mapManager.press(key, taken),
      (key) => this.mapManager.pieceBox(key),
    );
    const approach = (x: number, y: number, arrive: () => void) => this.movementManager.goTo(x, y, arrive);
    seats.attach(this.wsManager, (seated) => this.movementManager.setFrozen(seated, () => this.seatManager?.leave()), approach);
    return seats;
  }

  /** Which move onto a new floor is the latest: an older one that finishes loading after it is let go. */
  private floorTurn = 0;

  /**
   * An admin published a new layout (the office editor), or we came back
   * after one was: the floor changes where you stand, without leaving the
   * room. It's fetched and painted first, then everything moves at once:
   * the walls fade over, the desks and things go where they stand now, the
   * desks are whose the room says, and everyone's on their feet. Standing
   * somewhere that's solid now, you're moved to the nearest open floor.
   */
  private async moveFloor(version: number, desks: Desk[], pieces: PieceChanges, seated: PlayerState[]) {
    const turn = ++this.floorTurn;
    const office = floorOffice();
    let next: Awaited<ReturnType<typeof officeFloorAt>>;
    try {
      next = await officeFloorAt(office, version);
    } catch {
      // Can't fetch it now: whose desk is whose still changes, and the next welcome tries again.
      setDesks(desks);
      return;
    }
    const walls = await floorWalls(next.floor).catch(() => null);
    if (turn !== this.floorTurn || this.left || !this.sys.isActive()) return;

    if (this.deskDecorator?.active()) closeDecorate();
    this.seatManager?.leave();
    this.seatManager?.destroy();
    this.floorBoards?.destroy();
    moveOntoFloor(office, next.version, next.floor);
    setDesks(desks);
    setPieceChanges(pieces);
    this.mapManager.floorChanged(walls);
    // An office's floor is its own size: the view keeps to the new one.
    this.cameras.main.setBounds(0, 0, this.mapManager.getMapWidth(), this.mapManager.getMapHeight());
    this.fitCamera(this.scale.width, this.scale.height);
    this.seatManager = this.makeSeats();
    this.messageHandler.setSeats(this.seatManager);
    this.messageHandler.reseat(seated);
    const toBoard: GoTo = (x, y, arrive) => this.movementManager.goTo(x, y, arrive, { range: 6 });
    this.floorBoards = new FloorBoards(this, this.mapManager, this.player, toBoard);
    this.meetingZone = this.mapManager.getZone(MEETING_ZONE);
    // The meeting room may have moved out from under someone in a meeting: that isn't walking out of it.
    this.reachedRoom = false;
    this.clearOfSolids();
  }

  /** Standing where something solid is now: onto the nearest open tile, as near as it can be. */
  private clearOfSolids() {
    const nav = this.mapManager.getNavGrid();
    const here = pixelToTile(this.player.x, this.player.y);
    if (nav.isWalkable(here.tileX, here.tileY)) return;
    for (let reach = 1; reach < 40; reach++) {
      let best: { tileX: number; tileY: number; away: number } | null = null;
      for (let dy = -reach; dy <= reach; dy++)
        for (let dx = -reach; dx <= reach; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== reach) continue;
          const tileX = here.tileX + dx;
          const tileY = here.tileY + dy;
          const away = Math.hypot(dx, dy);
          if (nav.isWalkable(tileX, tileY) && (!best || away < best.away)) best = { tileX, tileY, away };
        }
      if (!best) continue;
      const spot = tileToPixel(best.tileX, best.tileY);
      this.movementManager.jumpTo(spot.x, spot.y);
      return;
    }
  }

  /**
   * Leaving, whether or not the game ever got going: a game torn down while it
   * was still starting never joins the room, and one that has lets go of it.
   */
  leave() {
    this.left = true;
    this.wsManager?.disconnect();
  }

  create() {
    this.animationManager.create();
    this.mapManager.create();

    const nav = this.mapManager.getNavGrid();
    const spawn = tileToPixel(this.spawnTile.tileX, this.spawnTile.tileY);
    attachDesks((message) => this.wsManager.send(message));

    this.playerManager = new PlayerManager(this, this.animationManager, nav, this.playerId);
    this.player = this.playerManager.createLocalPlayer(this.playerId, this.name, spawn.x, spawn.y, this.character);
    // The radar's floor (lib/radar): the grid its dots walk, and you, where your character stands.
    radarFloor.attach(nav, this.playerId, () => (this.player ? { x: this.player.x, y: this.player.y } : null));

    // Phones and tablets steer with the on-screen joystick (components/room/Joystick.tsx),
    // including the ones that say they are desktops ("Desktop site", iPads).
    setTouchInput(touchFirst() || !this.sys.game.device.os.desktop);

    this.movementManager = new MovementManager(this, this.player, this.animationManager, this.wsManager, nav, (x, y) =>
      this.mapManager.checkCollisionAt(x, y),
    );
    // Someone set off, stopped, sat or left: a walk over to them is planned again.
    this.playerManager.onRoute = (id) => this.movementManager.personMoved(id);

    this.seatManager = this.makeSeats();
    this.meetingZone = this.mapManager.getZone(MEETING_ZONE);

    // Decorating your desk: the camera and your feet are the decorator's until it's done.
    attachDecorate((message) => this.wsManager.send(message), this.playerId);
    this.deskDecorator = new DeskDecorator(
      this,
      this.mapManager,
      (decorating) => {
        this.movementManager.setInputEnabled(!decorating);
        this.playerManager.hideOwnTag(decorating);
        if (decorating) return this.cameraRig?.release();
        // Back to following you: the camera glides there.
        this.cameraRig?.follow();
      },
      () => (this.player ? { x: this.player.x, y: this.player.y } : null),
      () => this.fitTags(),
    );

    callManager.attach(this.wsManager);
    boards.attach(this.wsManager);
    // A board on a wall can have desks in front of it: the walk there may stop a few tiles short.
    const toBoard: GoTo = (x, y, arrive) => this.movementManager.goTo(x, y, arrive, { range: 6 });
    this.floorBoards = new FloorBoards(this, this.mapManager, this.player, toBoard);
    // While a board covers the floor, the floor stops drawing: it's out of sight, and every frame it drew was taken from the board.
    let boardOpen = false;
    this.unsubscribeBoards = boards.subscribe(() => {
      const open = !!boards.getSnapshot().open;
      if (open === boardOpen) return;
      boardOpen = open;
      const keyboard = this.input.keyboard;
      if (open) {
        // Stopped where you are, and deaf to keys: they're the board's (the floor would act on each one at
        // once, asleep or not, and replay the lot with every next one).
        this.movementManager.stopHere();
        if (keyboard) keyboard.manager.enabled = false;
        return this.game.loop.sleep();
      }
      // Anything queued before it went deaf goes, and keys let go meanwhile aren't taken as still held.
      if (keyboard) {
        keyboard.manager.enabled = true;
        (keyboard.manager as unknown as { queue: KeyboardEvent[] }).queue.length = 0;
        keyboard.resetKeys();
      }
      this.game.loop.wake();
    });
    // E does whatever is at hand: sit, stand, open a whiteboard (lib/actions).
    this.input.keyboard?.on("keydown-E", () => !typingElsewhere() && doAction());
    // nobody calls into a meeting or out of one, or rings someone already on the line
    this.proximityManager = new ProximityManager(
      this,
      this.playerManager,
      this.player,
      (id) => !callManager.currentMeeting() && !meetingOf(id) && !callManager.isPeer(id),
      () => !this.movementManager.isMoving(),
      () => {
        const call = callManager.getSnapshot();
        return !!call.incoming || !!call.outgoing;
      },
    );
    // After the camera has moved for this frame (it follows you as it renders), so the cards beside people
    // are placed where they're drawn, not where they were a frame ago.
    const placeCards = () => this.proximityManager.update();
    this.events.on(Phaser.Scenes.Events.RENDER, placeCards);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.events.off(Phaser.Scenes.Events.RENDER, placeCards));

    this.messageHandler = new MessageHandler(
      this,
      this.playerManager,
      this.animationManager,
      this.seatManager,
      this.playerId,
      this.player,
      (message) => this.wsManager.send(message),
      () => this.movementManager.halt(),
      () => !this.deskDecorator?.active(),
      (version, desks, pieces, seated) => void this.moveFloor(version, desks, pieces, seated),
    );
    // Joining a meeting from anywhere walks you into the meeting room, where everyone sees you go.
    this.listen(WALK_TO_MEETING_EVENT, () => this.walkIntoMeetingRoom());

    // The floor fades in once the room has said where you are (MessageHandler), not at a spot you'd jump from.
    this.cameras.main.setAlpha(0);
    this.cameraRig = new CameraRig(this, this.player, CAMERA_LERP, () => !this.deskDecorator?.active());
    // Setting off yourself (a key, a click, an errand) brings the view back from looking round.
    this.movementManager.onSetOff(() => this.cameraRig?.comeBack());
    // Someone clicked on the floor answers it with a bob, and you go over to them; you, clicked, bob too.
    // Clicking someone: they bob and you go over, or, while they're in a meeting, they give a small shake and you stay.
    this.playerManager.onPersonClick((id) => {
      const meeting = meetingOf(id);
      const away = id !== this.playerId && !!meeting && meeting.id !== callManager.currentMeeting();
      this.playerManager.react(id, away ? "shake" : "bob");
      if (id !== this.playerId && !away) this.walkOver(id);
    });
    this.walkOverlay = new WalkOverlay(this, () => this.mapManager.getNavGrid(), () => this.mapManager.getSolids(), this.player);
    // A spot to walk to, while walking is the next thing to try (lib/settle); and a bob when something is done.
    this.walkSpot = new WalkSpot(
      this,
      () => this.mapManager.getNavGrid(),
      () => (this.player ? { x: this.player.x, y: this.player.y } : null),
      // A tile a chair stands on, or reaches over, would hide the spot's mark.
      (x, y) => this.mapManager.getChairs().some(({ box: [bx, by, bw, bh] }) => x > bx - 12 && x < bx + bw + 12 && y > by - 12 && y < by + bh + 12),
    );
    setFloorSpot(this.walkSpot);
    this.listen(SETTLE_CHEER_EVENT, () => this.playerManager.react(this.playerId, "bob"));
    // Walking you did yourself (a click, the keys), not the floor walking you to your desk on arriving: walking needs no more showing.
    // Setting off yourself: walking is learnt, and whatever the dock was taking you to do on the way is let go.
    this.listen("playerMoved", () => {
      did("move");
      walkedOff();
    });
    if (isChristmas()) {
      this.presents = new ChristmasPresents(this, this.mapManager, this.player, (x, y, arrive) => this.movementManager.goTo(x, y, arrive));
      this.presents.create();
      this.letItSnow();
      this.unsubscribeSnow = onPrefsChange(() => this.letItSnow());
    }
    this.fitCamera(this.scale.width, this.scale.height);
    // The floor panel changes size with the window, a rotated phone or a
    // panel opening beside it; the view keeps up.
    const onResize = (size: Phaser.Structs.Size) => this.fitCamera(size.width, size.height);
    this.scale.on(Phaser.Scale.Events.RESIZE, onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, onResize));

    // Right-clicking the floor drags it (CameraRig), so no menu.
    this.input.mouse?.disableContextMenu();

    // Zooming: the wheel over the floor, or + and - (not while typing).
    this.input.on(Phaser.Input.Events.POINTER_WHEEL, (pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      if (dy) this.zoomBy(dy > 0 ? 1 / ZOOM_STEP : ZOOM_STEP, { x: pointer.x, y: pointer.y });
    });
    this.input.keyboard?.on("keydown", (event: KeyboardEvent) => {
      if (typingElsewhere() || event.ctrlKey || event.metaKey) return;
      if (event.key === "=" || event.key === "+") this.zoomBy(ZOOM_STEP);
      else if (event.key === "-" || event.key === "_") this.zoomBy(1 / ZOOM_STEP);
    });

    this.listen(LEAN_IN_EVENT, (event: CustomEvent<{ on: boolean }>) => this.leanIn(event.detail.on));
    this.listen(WALK_TO_PERSON_EVENT, (event: CustomEvent<{ id: string }>) => this.walkOver(event.detail.id));
    this.listen("statusChange", (event: CustomEvent) => {
      this.wsManager.send({ t: "status", status: event.detail.status });
      this.playerManager.updatePlayerStatus(this.playerId, event.detail.status);
    });
    this.listen("noteChange", (event: CustomEvent<{ note: StatusNote | null }>) => {
      this.wsManager.send({ t: "note", note: event.detail.note });
      this.playerManager.updatePlayerNote(this.playerId, event.detail.note);
    });
    // Your calendar has you in a meeting now, or not (lib/calendar): the floor shows it as your note while you haven't written one.
    this.listen(CALENDAR_BUSY_EVENT, (event: CustomEvent<CalendarBusy | null>) => {
      this.wsManager.send({ t: "calendar", busy: event.detail });
      const told = () => this.messageHandler.dispatchPlayerList();
      this.playerManager.updatePlayerCalendar(this.playerId, event.detail, told);
      told();
    });
    this.listen("listeningChange", (event: CustomEvent<{ on: boolean }>) => {
      this.wsManager.send({ t: "listening", on: event.detail.on });
      this.playerManager.updatePlayerListening(this.playerId, event.detail.on);
    });
    this.listen(WAVE_EVENT, (event: CustomEvent<{ id: string }>) => this.wsManager.send({ t: "wave", to: event.detail.id }));
    this.listen(POKE_EVENT, (event: CustomEvent<{ id: string }>) => this.wsManager.send({ t: "poke", to: event.detail.id }));
    this.listen("chatFocused", () => this.movementManager.setInputEnabled(false));
    this.listen("chatBlurred", () => this.movementManager.setInputEnabled(!this.deskDecorator?.active()));

    // Under a view the floor isn't seen, so it isn't drawn; it keeps running. Phaser's own headless step
    // runs the room without the canvas's clear and draw each frame, which a hidden scene still cost.
    const loop = this.game.loop as unknown as { callback: (time: number, delta: number) => void };
    const drawn = loop.callback;
    const unseen = this.game.headlessStep.bind(this.game);
    const unsubscribeShown = onFloorShown((shown) => {
      this.sys.setVisible(shown);
      loop.callback = shown ? drawn : unseen;
    });
    this.unsubscribeShown = () => {
      unsubscribeShown();
      loop.callback = drawn;
    };
    this.unsubscribeRename = onFloorRename((name) => {
      this.wsManager.send({ t: "rename", name });
      this.playerManager.renamePlayer(this.playerId, name);
    });
    this.unsubscribeLook = onFloorLook((character, face) => {
      this.wsManager.send(face === undefined ? { t: "look", character } : { t: "look", character, face });
      this.playerManager.changeLook(this.playerId, character, face);
    });

    // Writing where you can read it, you included: a bubble over them (PlayerManager.setTyping).
    this.unsubscribeTyping = chat.subscribeTyping(() => this.showTyping());

    // Everything is listening now: what the room has said so far, its welcome first, is heard from here.
    floorStep("built");
    this.wsManager.listen((message) => this.messageHandler.handleMessage(message));
  }

  /** Canvas pixels per CSS pixel. */
  private get density(): number {
    return 1 / this.scale.zoom;
  }

  /** zoomFor, which works in CSS pixels, for a canvas this size, times how far you've zoomed; never so far out the whole floor fits, either way. */
  private cameraZoom(width: number, height: number, userZoom = this.userZoom): number {
    if (this.leaning) userZoom = Math.max(userZoom, Math.min(userZoom * LEAN_IN, ZOOM_RANGE[1]));
    const density = this.density;
    const [mapWidth, mapHeight] = [this.mapManager.getMapWidth(), this.mapManager.getMapHeight()];
    const farthest = Math.max(width / density / mapWidth, height / density / mapHeight) / MOST_IN_VIEW;
    return Math.max(zoomFor(width / density, height / density, mapWidth, mapHeight) * userZoom, farthest) * density;
  }

  /** Leans in a little on you (sitting at the desk the tour points at), or back to your own zoom; glides either way. */
  private leanIn(on: boolean) {
    if (on === this.leaning) return;
    this.leaning = on;
    if (this.deskDecorator?.active()) return;
    const { width, height } = this.scale;
    this.cameraRig?.zoomTo(this.cameraZoom(width, height), undefined, () => this.fitTags());
  }

  /** Zooms in or out a step, smoothly, on the pointer (canvas pixels) when there is one, and keeps it for next time. */
  private zoomBy(factor: number, anchor?: { x: number; y: number }) {
    // Stepped from what's shown: saved further out than this floor goes, the
    // first step back in should show, not undo steps that never did.
    const { width, height } = this.scale;
    const density = this.density;
    const usual = zoomFor(width / density, height / density, this.mapManager.getMapWidth(), this.mapManager.getMapHeight()) * density;
    const shown = this.cameraZoom(width, height) / usual;
    const next = Phaser.Math.Clamp(shown * factor, ...ZOOM_RANGE);
    if (next === this.userZoom || this.deskDecorator?.active()) return;
    // Out as far as this floor goes already.
    if (factor < 1 && this.cameraZoom(width, height, next) === this.cameraZoom(width, height)) return;
    // Zooming by hand while leaning in: stepped from what's shown, and yours from here.
    this.leaning = false;
    this.userZoom = next;
    // Whether people find the floor's own zoom right: how often they change it, and where they leave it.
    tally("floor_visit", "zoom_steps");
    note("floor_visit", "zoom", Math.round(next * 100) / 100);
    try {
      localStorage.setItem(ZOOM_KEY, String(next));
    } catch {
      // Private browsing: it's kept for this visit only.
    }
    this.cameraRig?.zoomTo(this.cameraZoom(width, height), anchor, () => this.fitTags());
  }

  /**
   * Zoom and deadzone for the floor's size, and name tags and desk claims kept
   * at one size on screen.
   */
  private fitCamera(width: number, height: number) {
    const camera = this.cameras.main;
    // Decorating holds its own close view; the usual one comes back when it's done.
    if (this.deskDecorator?.active()) return;
    const density = this.density;
    camera.setZoom(this.cameraZoom(width, height));
    camera.setDeadzone(Math.min(120 * density, width * 0.2), Math.min(90 * density, height * 0.12));
    this.fitTags();
  }

  /** Snow, as your settings have it: on unless you've turned it off, or asked for less motion or less battery. */
  private letItSnow() {
    const { snow, reduceMotion, batterySaver } = prefs();
    const want = snow && !reduceMotion && !batterySaver;
    if (want && !this.snow) this.snow = new Snowfall(this);
    else if (!want && this.snow) {
      this.snow.destroy();
      this.snow = undefined;
    }
  }

  /** Name tags and desk claims at one small size on screen, however near or far the camera is. */
  private fitTags() {
    const tagScale = TAG_ZOOM / cssZoom(this);
    this.playerManager.setTagScale(tagScale);
    this.seatManager?.setClaimScale(tagScale);
  }

  /** Where everyone else on the floor is, in world pixels. */
  private others(): Array<{ x: number; y: number }> {
    const spots: Array<{ x: number; y: number }> = [];
    for (const [id, them] of this.playerManager.getPlayers()) if (id !== this.playerId) spots.push({ x: them.x, y: them.y });
    return spots;
  }

  /**
   * Over to someone, clicked on the floor or "Walk to" from People or chat
   * (floor.ts): to the free tile nearest them, never onto them or anyone else,
   * from our side of them. On their way somewhere, we meet them there or on
   * the way (MovementManager.walkToPerson), so two people who click each
   * other meet rather than swap places.
   */
  private walkOver(id: string) {
    if (id === this.playerId) return;
    this.movementManager.walkToPerson(
      id,
      this.playerId,
      () => this.playerManager.routeOf(id),
      () => {
        const taken = new Set(this.others().map(({ x, y }) => tileKey(pixelToTile(x, y))));
        return (tileX, tileY) => taken.has(tileKey({ tileX, tileY }));
      },
    );
  }

  /** Typing bubbles as chat has them: gone from whoever stopped, over whoever's writing (someone just arrived included). */
  private showTyping() {
    const now = chat.typingAnywhere();
    for (const id of this.typists.keys()) if (!now.has(id)) this.playerManager.setTyping(id, null);
    for (const [id, channel] of now) this.playerManager.setTyping(id, channel);
    this.typists = now;
  }

  /** Walks to a free place in the meeting room, unless we are already standing in it. */
  private walkIntoMeetingRoom() {
    const zone = this.meetingZone;
    if (!zone || inZone(zone, this.player.x, this.player.y)) return;
    const taken = this.others()
      .filter(({ x, y }) => inZone(zone, x, y))
      .map(({ x, y }) => pixelToTile(x, y));
    const spot = standingSpot({
      zone,
      table: this.mapManager.getTable(),
      nav: this.mapManager.getNavGrid(),
      chairs: this.mapManager.getChairs(),
      taken,
      seed: this.playerId,
    });
    if (spot) this.movementManager.goTo(spot.x, spot.y, undefined, { force: true });
  }

  /**
   * Whether we stand in the meeting room, told to the app when it changes (the
   * join prompt shows then). In a meeting, walking out of the room once you
   * have reached it is leaving the meeting.
   */
  private watchMeetingRoom() {
    const inside = inZone(this.meetingZone, this.player.x, this.player.y);
    if (inside !== this.insideRoom) {
      this.insideRoom = inside;
      window.dispatchEvent(new CustomEvent(MEETING_ROOM_EVENT, { detail: { inside } }));
    }
    const meeting = callManager.currentMeeting();
    if (meeting !== this.trackedMeeting) {
      this.trackedMeeting = meeting;
      this.reachedRoom = inside;
    }
    if (!meeting) return;
    if (inside) this.reachedRoom = true;
    else if (this.reachedRoom) {
      this.reachedRoom = false;
      callManager.walkedOut();
    }
  }

  private listen(type: string, handler: (event: CustomEvent) => void) {
    const listener = handler as EventListener;
    this.windowListeners.push([type, listener]);
    window.addEventListener(type, listener);
  }

  update(time: number, delta: number) {
    if (!this.player) return;

    this.movementManager.update(delta);
    this.cameraRig?.update(delta);
    this.walkOverlay?.update();
    this.seatManager?.update();
    this.playerManager.update(delta);
    this.playerManager.updateLocalPlayerNameTag(this.player.x, this.player.y, this.seatManager?.seatedDirection());
    this.playerManager.declutterTags(time);
    if (this.meetingZone) this.watchMeetingRoom();
    this.floorBoards?.update();
    this.presents?.update();
    this.snow?.update(time, delta);
    this.deskDecorator?.update();
    this.offerNearestAction();
  }

  /**
   * The nearest thing you could do where you stand, for E and its hint. Only
   * once you've stopped: going past a chair isn't standing at it, and a hint
   * that came and went as you passed would only catch the eye. Nothing while
   * the board is open.
   */
  private offerNearestAction() {
    let best: ActionAt | null = null;
    if (!boards.getSnapshot().open && !this.movementManager.isMoving()) {
      for (const one of [this.seatManager?.action(), this.floorBoards?.action()]) {
        if (one && (!best || one.distance < best.distance)) best = one;
      }
    }
    offerAction(best);
  }

  public cleanup() {
    this.windowListeners.forEach(([type, listener]) => window.removeEventListener(type, listener));
    this.windowListeners.length = 0;
    this.input.keyboard?.off("keydown-E");
    this.input.keyboard?.off("keydown");
    this.input.off(Phaser.Input.Events.POINTER_WHEEL);
    this.cameraRig?.destroy();
    this.walkOverlay?.destroy();
    setFloorSpot(null);
    this.walkSpot?.destroy();
    this.presents?.destroy();
    this.snow?.destroy();
    this.unsubscribeSnow?.();
    offerAction(null);
    this.unsubscribeShown?.();
    this.unsubscribeRename?.();
    this.unsubscribeLook?.();
    this.unsubscribeTyping?.();

    this.movementManager?.destroy();
    this.wsManager?.disconnect();
    this.playerManager?.destroy();
    this.proximityManager?.destroy();
    callManager.detach();
    attachDesks(null);
    this.deskDecorator?.destroy();
    attachDecorate(null, null);
    this.mapManager?.destroy();
    radarFloor.detach();
    this.unsubscribeBoards?.();
    if (!this.game.loop.running) this.game.loop.wake();
    if (this.input.keyboard) this.input.keyboard.manager.enabled = true;
    boards.detach();
    this.floorBoards?.destroy();
    this.seatManager?.destroy();
  }
}

export default GameScene;
