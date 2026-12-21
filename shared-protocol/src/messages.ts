import type { AgentLast, AgentState, AgentVisit } from "./agent";
import type { BoardDoc } from "./board";
import type { PieceChange, PieceChanges } from "./office";

export type PresenceStatus = "available" | "busy" | "away" | "in_call";

export const PRESENCE_STATUSES: readonly PresenceStatus[] = ["available", "busy", "away", "in_call"];

/**
 * Raised when what the room and a page say to each other changes so that a
 * page from before can't follow: open pages then reload to the new app
 * (app-frontend lib/updates.ts). Anything else a deploy changes leaves them be.
 */
export const PROTOCOL_VERSION = 3;

/** The plain-text heartbeat. The room answers it without waking up. */
export const HEARTBEAT_PING = "ping";
export const HEARTBEAT_PONG = "pong";

/**
 * A few words beside someone's status, with an icon their name tag on the
 * floor shows: "Lunch, back at 2" with a bowl. It can clear itself when they
 * say, so a note never goes stale and nobody has to remember to take it down.
 */
export interface StatusNote {
  /** One of NOTE_ICONS, drawn the same everywhere; null for words alone. */
  icon: NoteIcon | null;
  text: string;
  /** When it clears itself, in milliseconds; null keeps it until it's changed. */
  until: number | null;
}

/**
 * The icons a note can have. A fixed set rather than any emoji: they look the
 * same on every device and match the rest of the app.
 */
export const NOTE_ICONS = [
  "chat",
  "focus",
  "lunch",
  "coffee",
  "meeting",
  "away",
  "sick",
  "holiday",
  "travel",
  "home",
  "commute",
  "code",
  "writing",
  "presenting",
  "call",
  "night",
] as const;
export type NoteIcon = (typeof NOTE_ICONS)[number];

/** The emoji notes had before they had icons, for a tab opened before then. */
const FROM_EMOJI: Record<string, NoteIcon> = {
  "💬": "chat",
  "🎧": "focus",
  "🍜": "lunch",
  "☕": "coffee",
  "🚶": "away",
  "📅": "meeting",
  "🎯": "focus",
  "🛠️": "code",
  "📞": "call",
  "🤒": "sick",
  "🌴": "holiday",
  "✈️": "travel",
  "🏠": "home",
  "🌙": "night",
};

export const STATUS_NOTE_MAX = 80;
/** A note can be set to last a week at most; longer than that, it's out of date. */
const NOTE_LONGEST_MS = 8 * 24 * 60 * 60 * 1000;

export function liveNote(note: StatusNote | null | undefined, now = Date.now()): StatusNote | null {
  return note && (note.until === null || note.until > now) ? note : null;
}

function cleanWords(text: unknown): string {
  return typeof text === "string"
    ? text
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, STATUS_NOTE_MAX)
    : "";
}

export function cleanNote(value: unknown, now = Date.now()): StatusNote | null {
  if (!value || typeof value !== "object") return null;
  const { icon, emoji, text, until } = value as Record<string, unknown>;
  const words = cleanWords(text);
  const mark = NOTE_ICONS.includes(icon as NoteIcon)
    ? (icon as NoteIcon)
    : typeof emoji === "string"
      ? (FROM_EMOJI[emoji.trim().replace(/\uFE0F$/, "")] ?? FROM_EMOJI[emoji.trim()] ?? null)
      : null;
  if (!words && !mark) return null;
  const ends = typeof until === "number" && Number.isFinite(until) && until > now ? Math.min(until, now + NOTE_LONGEST_MS) : null;
  return { icon: mark, text: words, until: ends };
}

/**
 * Someone's calendar says they're in a meeting (Google Calendar, connected in
 * Settings): until when, the event's title only if they chose to show titles,
 * and whether it's a call somewhere else (a Meet or Zoom link). Their own page
 * works it out from their calendar and tells the room; nobody else's page
 * reads anyone's calendar. Shown as a note when they haven't written one.
 */
export interface CalendarBusy {
  until: number;
  title?: string;
  call?: boolean;
}

/** A meeting longer than this is a day out of the office, not a meeting: it isn't shown as one. */
const BUSY_LONGEST_MS = 12 * 60 * 60 * 1000;

export function cleanBusy(value: unknown, now = Date.now()): CalendarBusy | null {
  if (!value || typeof value !== "object") return null;
  const { until, title, call } = value as Record<string, unknown>;
  if (typeof until !== "number" || !Number.isFinite(until) || until <= now || until > now + BUSY_LONGEST_MS) return null;
  const words = cleanWords(title);
  return { until: Math.round(until), ...(words ? { title: words } : {}), ...(call === true ? { call: true } : {}) };
}

export const liveBusy = (busy: CalendarBusy | null | undefined, now = Date.now()): CalendarBusy | null => (busy && busy.until > now ? busy : null);

export interface PlayerState {
  id: string;
  name: string;
  character: string;
  /** Their photo or colour, off the floor (profile.ts). */
  face?: string;
  x: number;
  y: number;
  status: PresenceStatus;
  guest: boolean;
  /** An AI agent someone added (agent.ts), with the tool it runs in: that tool's mark is on its name tag. */
  agent?: string;
  /** An agent's state (agent.ts AgentState): what its tag and card say. */
  agentState?: AgentState;
  /** What an agent last got done, for when it's idle (agent.ts AgentLast). */
  agentLast?: AgentLast | null;
  /** An agent waiting for messages right now: what's written to it reaches it at once (agent.ts AgentResident). */
  agentListening?: boolean;
  /** An agent listening for what's next, needing nobody (agent.ts AgentResident ready). */
  agentReady?: boolean;
  /** An agent gone over to someone it asked: standing beside them (agent.ts AgentVisit). */
  agentVisit?: AgentVisit | null;
  seat: number | null;
  note?: StatusNote | null;
  /** Playing music from Spotify in TinyFloor: a mark on their name tag says so. */
  listening?: boolean;
  calendar?: CalendarBusy | null;
}

/** A desk that is someone's own in an office (docs/product.md): they arrive sitting at it, and nobody else sits there. */
export interface Desk {
  seat: number;
  userId: string;
  name: string;
  /** When it was claimed: in the demo office, a desk held long enough can change hands (lobby.ts). */
  since?: number;
}

export interface MeetingMember {
  id: string;
  name: string;
}

/**
 * Every office has one meeting that is always there to join, and anyone can
 * start more; those last only while someone is in them. Meetings belong to the
 * room, not to a table: joining one walks you into the meeting room.
 */
export const MAIN_MEETING = "main";
export const MEETING_NAME_MAX = 40;

/**
 * A meeting's own chat: said to whoever is in it, kept by the room while the
 * meeting lasts (someone joining late reads what was said), and let go once
 * it has been empty a while. Not the office's chat: nothing here is kept after.
 */
export interface MeetingChatMessage {
  id: string;
  from: string;
  name: string;
  text: string;
  /** Server milliseconds. */
  at: number;
  /**
   * Not something said: the meeting's board, opened by `from` when nobody was
   * on it (its `text` is a plain line for apps from before this).
   */
  kind?: "board";
}
export const MEETING_CHAT_MAX = 1000;
/** Messages a meeting keeps, oldest let go first. */
export const MEETING_CHAT_KEPT = 200;

/** The reactions a meeting offers: a fixed few, so they're quick to reach and drawn the same everywhere. */
export const MEETING_REACTIONS = ["👍", "👏", "❤️", "😂", "😮", "🎉", "🙏", "👋"] as const;
export type MeetingReaction = (typeof MEETING_REACTIONS)[number];
export const isMeetingReaction = (value: unknown): value is MeetingReaction => MEETING_REACTIONS.includes(value as MeetingReaction);
export const MEETING_ID = /^(main|m-[a-z0-9]{8})$/;

export interface MeetingPerson {
  id: string;
  name: string;
  character: string;
  face?: string;
  /** When they joined, in server milliseconds. */
  since: number;
  speaking: boolean;
}

/** A meeting as the room lists it: the main one always, others while anyone is in them. */
export interface MeetingInfo {
  id: string;
  /** Null for the main meeting, and for one started without a name. */
  name: string | null;
  /** Who started it; null for the main meeting. */
  by: string | null;
  /** When the first person still in it joined; null when it's empty. */
  startedAt: number | null;
  members: MeetingPerson[];
}

export type MeetingErrorCode = "not_found";

/**
 * Meeting hours (docs/pricing.md): the time a meeting has two or more people in it,
 * pooled across the place's meetings for the period. Past the allowance,
 * meetings carry on with voice only until the period resets.
 */
export interface MeetingUsage {
  /** Seconds used this period, as of when this was sent. */
  used: number;
  /** Seconds included in the period; null where there is no limit. */
  allowance: number | null;
  /** Meetings counting right now: `used` grows by this many seconds a second. */
  live: number;
  /** An office's allowance is monthly; a lobby copy's, daily. */
  period: "month" | "day";
  /** When `used` goes back to zero. */
  resetsAt: number;
  /** Video is paused in meetings until the reset (or a bigger plan). */
  paused: boolean;
}

/** Peer-to-peer call signalling kinds, relayed to one person. */
export const CALL_KINDS = ["invite", "accept", "decline", "signal", "end"] as const;
export type CallKind = (typeof CALL_KINDS)[number];

/** One track of each kind at most. */
export const MEDIA_KINDS = ["mic", "camera", "screen"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/**
 * Meeting cameras use layers a, b, c (high, medium, low); unwatched layers
 * are turned off (SfuMeeting). Each viewer is forwarded only the one its card
 * needs. Shared screens use a and c (high and low), with high available on
 * phones too so text stays readable. Peer-to-peer calls turn the sender's
 * one encoding down instead.
 */
export const VIDEO_QUALITIES = ["high", "medium", "low"] as const;
export type VideoQuality = (typeof VIDEO_QUALITIES)[number];
export type VideoKind = Exclude<MediaKind, "mic">;
export const LAYER_RID: Record<VideoQuality, string> = { high: "a", medium: "b", low: "c" };
/** The most tracks one grant asks for. */
export const SUBSCRIBE_BATCH = 30;

export interface MediaFlags {
  mic: boolean;
  camera: boolean;
  screen: boolean;
}

/** A track received through the realtime Worker's SFU route: `pull`, for video, is what a change of its layer needs. */
export interface SfuPulled {
  userId: string;
  kind: MediaKind;
  mid: string;
  pull?: string;
}

/**
 * Meeting media. The browser makes its own SFU requests, through the realtime
 * Worker's `/sfu/*` route; the room grants what may be received, keeps count
 * of it, and tells the meeting who publishes what.
 *
 * - `grant`: a grant to open a session, and with `pull`, to receive those tracks; `ref` ties it to its reply.
 * - `tracks`: everything you publish now, on the session the token names.
 * - `pulled`: what a grant's request got you (mids), and what it didn't.
 * - `unpull`: let go of (all of it, without `items`). `watch`: the layer you now receive of someone's video.
 * - `media`: what you have on, for the others' cards.
 */
export type SfuClientMessage =
  | { op: "grant"; ref: number; pull?: { userId: string; kind: MediaKind; quality?: VideoQuality }[] }
  | { op: "tracks"; session: string; kinds: MediaKind[] }
  | { op: "pulled"; session: string; items: { userId: string; kind: MediaKind; mid: string; quality?: VideoQuality }[]; failed?: { userId: string; kind: MediaKind }[] }
  | { op: "unpull"; items?: { userId: string; kind: MediaKind }[] }
  | { op: "watch"; userId: string; kind: VideoKind; quality: VideoQuality }
  | ({ op: "media" } & MediaFlags);

export type SfuServerMessage =
  /** `s`: the SFU session they're on; a new one means what was received of the old is dead. */
  | { op: "tracks"; userId: string; kinds: MediaKind[]; s: string }
  | { op: "untracks"; userId: string; kinds: MediaKind[] }
  | ({ op: "media"; userId: string } & MediaFlags)
  /** The layers of your camera anyone watches: send those, turn the others off. */
  | { op: "layers"; kind: "camera"; rids: string[] }
  | { op: "error"; ref?: number; code: string }
  /** The answer to `grant`: `pull` what it lets you receive, `refused` the rest and why. */
  | { op: "grant"; ref: number; grant: string; pull: { userId: string; kind: MediaKind; s: string }[]; refused?: { userId: string; kind: MediaKind; code: string }[] }
  /** Layers of someone's camera just turned back on: one received is asked for again once the SFU has it (SfuMeeting). */
  | { op: "layers_back"; userId: string; rids: string[] };

export type ClientMessage =
  /**
   * The tile you're on and, while walking, your heading (0 to 7, clockwise from
   * east in 45 degree steps). Others keep you walking that way until the next
   * move, so it's sent when the heading changes, when you drift a tile from
   * where they'd have you, and once when you stop (no heading). `r`: running
   * (Shift held), so they walk you at the running speed.
   */
  | { t: "move"; x: number; y: number; d?: number; r?: 1 }
  /** Walking a path to a tile; `r`: run it (a long walk), as you do; `to`: over to someone, by id. */
  | { t: "walk_to"; x: number; y: number; r?: 1; to?: string }
  | { t: "sit"; seat: number; x: number; y: number }
  | { t: "stand"; x: number; y: number }
  | { t: "status"; status: PresenceStatus }
  /** Your status note changed (the API keeps it; this tells the floor). */
  | { t: "note"; note: StatusNote | null }
  /** You started or stopped playing music (the API keeps what it is; this marks your name tag). */
  | { t: "listening"; on: boolean }
  /** Your calendar has you in a meeting now, or no longer (CalendarBusy). */
  | { t: "calendar"; busy: CalendarBusy | null }
  /**
   * Your name changed while you're on the demo office's floor, signing up with
   * Google from it (the API keeps it; this tells the floor, without walking out and back in).
   */
  | { t: "rename"; name: string }
  /** You changed how you look (the API keeps it; this tells the floor): a premade or a look (look.ts). */
  | { t: "look"; character: string; face?: string }
  /** A ticket to a board (board.ts): the office's, or the meeting's or call's you're in. */
  | { t: "board_ticket"; doc: BoardDoc }
  | { t: "call"; kind: CallKind; to: string; data?: unknown }
  /** Join a meeting: the main one, or one someone started. Leaves any other first. */
  | { t: "meeting_join"; meeting: string }
  /** Start a meeting of your own and join it, asking these people in. */
  | { t: "meeting_start"; name?: string; invite?: string[] }
  | { t: "meeting_leave" }
  /** Said in the meeting's chat (MeetingChatMessage). */
  | { t: "meeting_say"; text: string }
  /** A reaction, floating up over everyone's stage in the meeting. */
  | { t: "meeting_react"; emoji: string }
  | { t: "meeting_invite"; to: string[] }
  /** Whether you are talking, while in a meeting; sent when it changes. */
  | { t: "speaking"; on: boolean }
  /**
   * Whether you're in a call on the floor and whether any video is coming to
   * you in it, sent when either changes. It's only counted (docs/costs.md): calls on
   * the floor are never limited.
   */
  | { t: "call_usage"; call: boolean; video: boolean }
  /** Make this desk yours, in an office: any desk you had before is let go. */
  | { t: "desk_claim"; seat: number }
  /** A change to a piece of your own desk (office.ts, canChange): null puts it back as the floor has it. */
  | { t: "piece"; key: string; change: PieceChange | null }
  /** Your desk back as the floor has it: everything on it, and its chair. */
  | { t: "desk_reset" }
  /** A wave to someone on the floor, as they come in or back to one (docs/product.md). */
  | { t: "wave"; to: string }
  /** A poke at someone you're standing by: a nudge to look up, seen by the whole floor, told to them. */
  | { t: "poke"; to: string }
  | ({ t: "sfu" } & SfuClientMessage);

export type ServerMessage =
  | {
      t: "welcome";
      self: PlayerState;
      players: PlayerState[];
      /**
       * Always silence: the floor's jukebox is gone (21 October 2026), but a tab
       * opened before then reads this on arrival and breaks without it.
       */
      music?: { track: 0; playing: false; startedAt: 0; offset: 0 };
      meetings: MeetingInfo[];
      usage: MeetingUsage;
      /** Whose desk is whose, in an office; empty in the lobby. */
      desks: Desk[];
      /** What people have made of their desks, by piece (office.ts); empty in the lobby. */
      pieces?: PieceChanges;
      boards?: Partial<Record<BoardDoc, string[]>>;
      /** The office's floor: 0 for Campus, or the version of its own layout (layout.ts) the floor has to be on. */
      floor?: number;
    }
  /**
   * An admin published a new layout: the floor is now this version, and
   * whose desk is whose, and what's on them, are as they are on it (a desk
   * that moved kept its owner and its things). Everyone stands up.
   */
  | { t: "floor"; version: number; desks: Desk[]; pieces: PieceChanges }
  /** Someone changed a piece of their desk; null when it went back to how the floor has it. */
  | { t: "piece"; key: string; change: PieceChange | null; by: string }
  /** Many pieces changed at once (a desk let go goes back to the floor's): all of them, whole. */
  | { t: "pieces"; pieces: PieceChanges }
  /** The desks changed: someone made one theirs, moved, or left the office. */
  | { t: "desks"; desks: Desk[] }
  /** Someone came onto the floor; `arrived` when they walked into an office, not back after a dropped connection. */
  | { t: "player_joined"; player: PlayerState; arrived?: boolean }
  /** Someone waved at someone: everyone sees the hand go up, the one waved at is told. */
  | { t: "waved"; from: string; to: string }
  /** Someone poked someone: everyone sees the jab and the jolt, the one poked is told. */
  | { t: "poked"; from: string; to: string }
  | { t: "player_left"; id: string }
  | { t: "moved"; id: string; x: number; y: number; d?: number; r?: 1 }
  /** `to`: walking over to someone, so they can wait for them rather than set off too (MovementManager.walkToPerson). */
  | { t: "walking"; id: string; x: number; y: number; r?: 1; to?: string }
  | { t: "move_rejected"; x: number; y: number }
  | { t: "sat"; id: string; seat: number; x: number; y: number }
  | { t: "stood"; id: string }
  | { t: "sit_rejected"; seat: number }
  | { t: "meeting_joined"; meeting: string; members: MeetingMember[]; chat?: MeetingChatMessage[] }
  | { t: "meeting_said"; message: MeetingChatMessage }
  | { t: "meeting_reacted"; id: string; emoji: MeetingReaction }
  | ({ t: "meeting_member_joined" } & MeetingMember)
  | { t: "meeting_member_left"; id: string }
  /** The meetings in the room, whole, whenever anyone joins, leaves or starts one. */
  | { t: "meetings"; meetings: MeetingInfo[] }
  | { t: "meeting_usage"; usage: MeetingUsage }
  | { t: "speaking"; id: string; on: boolean }
  | { t: "meeting_invited"; from: string; fromName: string; meeting: string; name: string | null }
  | { t: "meeting_error"; code: MeetingErrorCode }
  | { t: "status"; id: string; status: PresenceStatus }
  | { t: "note"; id: string; note: StatusNote | null }
  /** An agent's state changed (agent.ts AgentState). */
  | { t: "agent_state"; id: string; state: AgentState; last?: AgentLast | null; listening?: boolean; ready?: boolean }
  /** An agent gets up and goes over to someone it asked; it comes back with a sat. */
  | { t: "agent_visit"; id: string; visit: AgentVisit }
  | { t: "listening"; id: string; on: boolean }
  | { t: "calendar"; id: string; busy: CalendarBusy | null }
  | { t: "renamed"; id: string; name: string }
  | { t: "look"; id: string; character: string; face?: string }
  /** A ticket to a board, as asked for, and where on the realtime host it is; null when it isn't yours to open. */
  | { t: "board_ticket"; doc: BoardDoc; ticket: string | null; path?: string }
  /** Who is at each board now, whole, whenever someone opens or closes one. */
  | { t: "boards"; people: Partial<Record<BoardDoc, string[]>> }
  | { t: "call"; kind: CallKind; from: string; fromName: string; data?: unknown }
  | ({ t: "sfu" } & SfuServerMessage)
  | { t: "error"; code: "slow_down" | "bad_message" };

/** WebSocket close codes the room uses, and what the client should do about each. */
export const CloseCode = {
  RoomFull: 4001,
  Replaced: 4002,
  RoomClosed: 4003,
  AccessRevoked: 4004,
  TooManyMessages: 4008,
} as const;
