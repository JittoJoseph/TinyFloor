import * as Phaser from "phaser";
import type { NoteIcon } from "shared-protocol/messages";
import { AnimationManager } from "@/lib/AnimationManager";
import type { CardinalDirection } from "@/lib/facing";
import { MapManager, depthForY, type ChairSpec } from "@/lib/MapManager";
import { PlayerManager } from "@/lib/PlayerManager";
import type { SeatPose } from "@/lib/SeatManager";
import type { NavGrid } from "@/lib/Navigation";
import { cssZoom } from "@/lib/plates";
import { CameraRig } from "@/lib/CameraRig";
import { MovementManager } from "@/lib/MovementManager";
import type { RoomSocket } from "@/lib/RoomSocket";
import { pixelToTile, tileToPixel, type PlayerStatus } from "web-shared/lib/types";

/*
 * The name tag lab: the app's own floor, characters, tags and pathfinding
 * (MapManager, AnimationManager, PlayerManager, NavGrid), with made-up people
 * walking about instead of a room socket, so tag designs can be compared at
 * any crowd size and zoom. Not linked from anywhere; development only.
 */

/** The same numbers as GameScene: the usual view, the zoom range and how big tags stay on screen. */
const CAMERA_ZOOM = 0.8;
const TAG_ZOOM = 1.08;
export const ZOOM_RANGE: [number, number] = [0.6, 2.4];
const ZOOM_STEP = 1.15;
const CAMERA_LERP = 0.08;
/** Zoomed all the way out, the view is at most this much of the floor each way (GameScene). */
const MOST_IN_VIEW = 0.8;
const YOU = "you";

export type NameLength = "first" | "full" | "long";

export interface LabSettings {
  people: number;
  /** Shares of the people (0 to 1): sitting at a desk, with a note, playing music. */
  atDesks: number;
  notes: number;
  music: number;
  /** A mix of statuses, or everyone available. */
  mixed: boolean;
  names: NameLength;
  /** How big tags are against the app's own size. */
  tagSize: number;
  paused: boolean;
}

const CHARACTERS = [
  "Adam",
  "Alex",
  "Amelia",
  "Ash",
  "Bob",
  "Bruce",
  "Dan",
  "Edward",
  "Jenny",
  "Josh",
  "Lucy",
  "Molly",
  "Pier",
  "Rob",
  "Roki",
  "Samuel",
];
const FIRST = [
  "Jordan",
  "Priya",
  "Sam",
  "Lena",
  "Maximilian",
  "Aiko",
  "Mateo",
  "Grace",
  "Noah",
  "Olivia",
  "Ryan",
  "Fatima",
  "Lucas",
  "Hana",
  "Diego",
  "Chloe",
  "Arjun",
  "Emma",
  "Tomás",
  "Zoe",
  "Elijah",
  "Mei",
  "Oscar",
  "Sofia",
  "Kwame",
  "Ines",
  "Leo",
  "Nadia",
  "Felix",
  "Yuki",
  "Omar",
  "Clara",
  "Ravi",
  "Isla",
  "Mikael",
  "Amara",
  "Theo",
  "Lina",
  "Jonas",
  "Maya",
];
const LAST = [
  "Lee",
  "Raman",
  "Okafor",
  "Fischer",
  "Schwarzenegger-Hoffmann",
  "Tanaka",
  "García",
  "Kim",
  "Andersen",
  "Martin",
  "Murphy",
  "Haddad",
  "Silva",
  "Sato",
  "Ramírez",
  "Dubois",
  "Menon",
  "Wilson",
  "Costa",
  "Novak",
  "Brooks",
  "Chen",
  "Lindqvist",
  "Rossi",
  "Mensah",
  "Moreau",
  "Becker",
  "Aziz",
  "Weber",
  "Mori",
  "Farouk",
  "Vogel",
  "Iyer",
  "Campbell",
  "Virtanen",
  "Nwosu",
  "Hughes",
  "Park",
  "Berg",
  "Kapoor",
];
const NOTES: Array<{ icon: NoteIcon; text: string }> = [
  { icon: "focus", text: "Heads down" },
  { icon: "coffee", text: "Coffee" },
  { icon: "meeting", text: "In a meeting" },
  { icon: "lunch", text: "Lunch" },
  { icon: "code", text: "Shipping the release" },
  { icon: "home", text: "Working from home" },
  { icon: "writing", text: "Writing" },
  { icon: "travel", text: "Travelling" },
];

const SEAT: Record<CardinalDirection, { dx: number; dy: number; depth: number; exit: number }> = {
  down: { dx: 0, dy: -12, depth: -0.5, exit: -54 },
  up: { dx: 0, dy: -32, depth: -2, exit: 20 },
  left: { dx: 0, dy: -20, depth: 2, exit: 20 },
  right: { dx: 0, dy: -20, depth: 2, exit: 20 },
};

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One made-up person: fixed draws decide their traits, so moving a slider only changes the people it has to. */
interface Person {
  id: string;
  index: number;
  next: () => number;
  /** Fixed draws for: sitting, a note, music, status, which note, name length. */
  draw: {
    sit: number;
    note: number;
    music: number;
    status: number;
    which: number;
  };
  first: string;
  last: string;
  chair: ChairSpec | null;
  seated: boolean;
  target?: { x: number; y: number };
  waitUntil: number;
  shown: {
    note: NoteIcon | null;
    music: boolean;
    status: PlayerStatus;
    name: string;
  };
}

export class TagLabScene extends Phaser.Scene {
  private map!: MapManager;
  private animations!: AnimationManager;
  private players!: PlayerManager;
  private nav!: NavGrid;
  private chairs: ChairSpec[] = [];
  private people: Person[] = [];
  private clock = 0;
  private settings: LabSettings;
  private userZoom = 1;
  private you!: Phaser.GameObjects.Sprite;
  private movement!: MovementManager;
  private rig!: CameraRig;
  ready = false;

  constructor(
    settings: LabSettings,
    zoom: number,
    private readonly onZoom: (zoom: number) => void,
  ) {
    super({ key: "TagLabScene" });
    this.settings = settings;
    this.userZoom = zoom;
  }

  preload() {
    this.map = new MapManager(this);
    this.map.preload();
    this.animations = new AnimationManager(this);
    this.animations.preload();
  }

  create() {
    this.animations.create();
    this.map.create();
    this.nav = this.map.getNavGrid();
    // Desk chairs only, shuffled once, so each person who sits has their own.
    const shuffle = random(7);
    this.chairs = [...this.map.getChairs()].sort(() => shuffle() - 0.5);
    this.players = new PlayerManager(this, this.animations, this.nav, YOU);
    const camera = this.cameras.main;
    camera.setBounds(0, 0, this.map.getMapWidth(), this.map.getMapHeight());
    camera.setRoundPixels(false);

    // You, as on the real floor: the arrow keys or WASD, or a click, walk you (MovementManager); the camera follows
    // and can be dragged away (CameraRig); and the tags around you are sorted out as in the app (declutterTags).
    const start = tileToPixel(30, 17);
    const spot = this.nav.nearestWalkable(30, 17);
    const at = spot ? tileToPixel(spot.tileX, spot.tileY) : start;
    this.you = this.players.createLocalPlayer(YOU, "Jordan Lee", at.x, at.y, "Amelia");
    this.players.showLocalPlayer();
    this.you.setVisible(true);
    const socket = { send: () => {} } as unknown as RoomSocket;
    this.movement = new MovementManager(this, this.you, this.animations, socket, this.nav, (x, y) => this.map.checkCollisionAt(x, y));
    this.fitCamera();
    camera.centerOn(at.x, at.y);
    this.rig = new CameraRig(this, this.you, CAMERA_LERP, () => true);
    this.movement.onSetOff(() => this.rig.comeBack());

    // The wheel zooms a step on the pointer, as on the real floor.
    this.input.on("wheel", (pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      if (dy)
        this.zoomBy(dy > 0 ? 1 / ZOOM_STEP : ZOOM_STEP, {
          x: pointer.x,
          y: pointer.y,
        });
    });
    this.scale.on(Phaser.Scale.Events.RESIZE, () => this.fitCamera());

    this.apply(this.settings);
    this.ready = true;
  }

  /** Canvas pixels per CSS pixel. */
  private get density() {
    return 1 / this.scale.zoom;
  }

  /** The usual view times your zoom, never so far out the whole floor fits (GameScene.cameraZoom, at a desktop's size). */
  private cameraZoom(userZoom = this.userZoom) {
    const { width, height } = this.scale;
    const density = this.density;
    const farthest = Math.max(width / density / this.map.getMapWidth(), height / density / this.map.getMapHeight()) / MOST_IN_VIEW;
    return Math.max(CAMERA_ZOOM * userZoom, farthest) * density;
  }

  private fitCamera() {
    this.cameras.main.setZoom(this.cameraZoom());
    this.fitTags();
  }

  private fitTags() {
    if (!this.players) return;
    this.players.setTagScale((TAG_ZOOM * this.settings.tagSize) / cssZoom(this));
  }

  /** A zoom step on a point (canvas pixels), gliding there as the real floor does. */
  private zoomBy(factor: number, anchor?: { x: number; y: number }) {
    const next = Phaser.Math.Clamp(this.userZoom * factor, ...ZOOM_RANGE);
    if (next === this.userZoom) return;
    this.setZoom(next, anchor);
    this.onZoom(this.userZoom);
  }

  setZoom(zoom: number, anchor?: { x: number; y: number }) {
    this.userZoom = zoom;
    if (!this.rig) return;
    this.rig.zoomTo(this.cameraZoom(), anchor, () => this.fitTags());
  }

  /** Everyone, as the controls have it: people come and go, sit or stand, and their tags follow. */
  apply(settings: LabSettings) {
    const sizeChanged = settings.tagSize !== this.settings.tagSize;
    this.settings = settings;
    if (!this.players) return;
    if (sizeChanged) this.fitTags();
    while (this.people.length < settings.people) this.addPerson(this.people.length);
    while (this.people.length > settings.people) {
      const gone = this.people.pop()!;
      this.players.removePlayer(gone.id);
    }
    for (const person of this.people) this.dress(person);
  }

  private addPerson(index: number) {
    const next = random(1000 + index * 7919);
    const draw = {
      sit: next(),
      note: next(),
      music: next(),
      status: next(),
      which: next(),
    };
    const first = FIRST[(index + 1) % FIRST.length];
    const last = LAST[(index * 7 + Math.floor(index / FIRST.length)) % LAST.length];
    const id = `p${index}`;
    const chair = this.chairs[index % Math.max(1, this.chairs.length)] ?? null;
    const [tx, ty] = this.randomTile(next);
    const person: Person = {
      id,
      index,
      next,
      draw,
      first,
      last,
      chair,
      seated: false,
      waitUntil: this.clock + next() * 2,
      shown: { note: null, music: false, status: "available", name: "" },
    };
    this.players.addPlayer(id, first, tx, ty, CHARACTERS[index % CHARACTERS.length], "available", false);
    this.people.push(person);
    // Someone who belongs at a desk starts there, rather than everyone walking to theirs at once.
    if (chair && draw.sit < this.settings.atDesks) {
      this.players.sitPlayer(id, this.poseFor(chair), false);
      person.seated = true;
    }
  }

  private dress(person: Person) {
    const { settings } = this;
    const { draw, id } = person;
    const status: PlayerStatus = !settings.mixed
      ? "available"
      : draw.status < 0.55
        ? "available"
        : draw.status < 0.72
          ? "busy"
          : draw.status < 0.84
            ? "away"
            : "in_call";
    if (status !== person.shown.status) {
      this.players.updatePlayerStatus(id, status);
      person.shown.status = status;
    }
    const note = draw.note < settings.notes ? NOTES[Math.floor(draw.which * NOTES.length)] : null;
    if ((note?.icon ?? null) !== person.shown.note) {
      this.players.updatePlayerNote(id, note ? { icon: note.icon, text: note.text, until: null } : null);
      person.shown.note = note?.icon ?? null;
    }
    const music = draw.music < settings.music;
    if (music !== person.shown.music) {
      this.players.updatePlayerListening(id, music);
      person.shown.music = music;
    }
    const name =
      settings.names === "first"
        ? person.first
        : settings.names === "full"
          ? `${person.first} ${person.last.split("-")[0]}`
          : `${person.first} ${person.last}`;
    if (name !== person.shown.name) {
      this.players.renamePlayer(id, name);
      person.shown.name = name;
    }
    const sits = !!person.chair && draw.sit < settings.atDesks;
    if (sits && !person.seated) {
      this.players.sitPlayer(id, this.poseFor(person.chair!), true);
      person.seated = true;
      person.target = undefined;
    } else if (!sits && person.seated) {
      this.players.standPlayer(id);
      person.seated = false;
      person.waitUntil = this.clock + 0.6 + person.next();
    }
  }

  /** The seated pose on a chair, the same arithmetic as SeatManager.poseFor. */
  private poseFor(chair: ChairSpec): SeatPose {
    const baseY = chair.y + 16;
    const shift = SEAT[chair.direction];
    return {
      x: chair.x + shift.dx,
      y: baseY + shift.dy,
      depth: depthForY(baseY) + shift.depth,
      direction: chair.direction,
      standX: chair.x,
      standY: baseY + shift.exit,
    };
  }

  private randomTile(next: () => number): [number, number] {
    const columns = Math.floor(this.map.getMapWidth() / 32);
    const rows = Math.floor(this.map.getMapHeight() / 32);
    for (let tries = 0; tries < 500; tries++) {
      const tx = 1 + Math.floor(next() * (columns - 2));
      const ty = 2 + Math.floor(next() * (rows - 3));
      if (this.nav.isWalkable(tx, ty)) return [tx, ty];
    }
    return [Math.floor(columns / 2), Math.floor(rows / 2)];
  }

  update(time: number, delta: number) {
    if (!this.ready) return;
    this.movement.update(delta);
    this.rig.update(delta);
    this.players.updateLocalPlayerNameTag(this.you.x, this.you.y);
    this.players.declutterTags(time);
    if (this.settings.paused) {
      this.players.update(0);
      return;
    }
    this.clock += delta / 1000;
    const t = this.clock;
    for (const person of this.people) {
      if (person.seated) continue;
      const at = this.players.positionOf(person.id);
      if (!at) continue;
      // Walk somewhere, pause a moment (now and then longer), look about, go again.
      if (person.target) {
        if (Math.hypot(at.x - person.target.x, at.y - person.target.y) > 1) continue;
        person.target = undefined;
        const long = person.next() < 0.3;
        person.waitUntil = t + (long ? 3 + person.next() * 5 : 0.4 + person.next() * 1.6);
        if (person.next() < 0.45) {
          const looks: CardinalDirection[] = ["down", "left", "right", "up"];
          this.face(person.id, looks[Math.floor(person.next() * 4)]);
        }
        continue;
      }
      if (t < person.waitUntil) continue;
      const from = pixelToTile(at.x, at.y);
      let goal = this.randomTile(person.next);
      for (let tries = 0; tries < 12 && Math.hypot(goal[0] - from.tileX, goal[1] - from.tileY) > 14; tries++) goal = this.randomTile(person.next);
      this.players.walkPlayerTo(person.id, goal[0], goal[1]);
      person.target = tileToPixel(goal[0], goal[1]);
    }
    this.players.update(delta);
  }

  private face(id: string, direction: CardinalDirection) {
    const container = this.players.getPlayers().get(id);
    const sprite = container?.list[0] as Phaser.GameObjects.Sprite | undefined;
    if (sprite) this.animations.play(sprite, "idle", direction);
  }
}
