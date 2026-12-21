import type { AgentAnswer, AgentCall, AgentIdentity } from "./agent";
import type { ChatMessage, HelpNews } from "./chat";
import type { PushPayload } from "./push";
import type { PresenceStatus } from "./messages";

/** What tinyfloor-api can ask tinyfloor-realtime to do, over a service binding. */
export interface RealtimeAdminApi {
  presenceCounts(roomIds: string[]): Promise<Record<string, number>>;
  /** Who is in each office right now, once each, with how they look and their status: for the dashboard. */
  officePresence(officeIds: string[]): Promise<Record<string, PresentPerson[]>>;
  /** The office was deleted: everyone leaves, and its floor (the whiteboard) and its chat are deleted. */
  forgetOffice(officeId: string): Promise<void>;
  /**
   * The office's list of people waiting for a seat changed. With `joined`,
   * someone new is on it: the admins hear so in the office, and as a push
   * on devices where it isn't open.
   */
  seatWaitChanged(officeId: string, joined?: { id: string; name: string }): Promise<void>;
  /** Someone's membership ended: they leave the floor and the office's chat. */
  removeMember(officeId: string, userId: string): Promise<void>;
  /** An agent doing something in its office (agent.ts): coming onto the floor, writing, reading what was said to it. */
  agent(identity: AgentIdentity, call: AgentCall): Promise<AgentAnswer>;
  /** Who is in the public lobby, across its copies: a few faces and the total. */
  lobbyPeople(): Promise<LobbyPeople>;
  /** The lobby's chat, for the admin page: its channels, and a page of one of them, newest last. */
  lobbyChat(channel: string, before?: number): Promise<LobbyChatPage>;
  /** Changes or takes down a message in the lobby's chat. False when it is already gone. */
  moderateLobbyChat(seq: number, change: { body: string } | { remove: true }): Promise<boolean>;
  /** An office's plan changed: its meeting hours a month, so a bigger plan lifts a pause at once. */
  setMeetingAllowance(officeId: string, hours: number): Promise<void>;
  /** A new office: the team hears about it on Discord. */
  officeCreated(event: { office: string; owner: string; where: Whereabouts }): Promise<void>;
  /**
   * The conversation with the TinyFloor team changed: the office's chat (or,
   * for a demo office visitor's, their own sockets in the lobby's) is told to
   * read it again, so its count turns up at once. With `news` (the team
   * wrote), it's also a notification: in the app where it's open, and a push
   * to everyone's other devices.
   */
  helpChanged(place: { officeId: string } | { visitor: string }, news?: HelpNews): Promise<void>;
  /** An office's layout as its room keeps it (null: it's on Campus), its version (0 for Campus), and whose desk is whose, by desk. */
  officeLayout(officeId: string): Promise<{ layout: unknown | null; version: number; desks: Array<{ desk: string; userId: string; name: string }> }>;
  /**
   * A new layout and the floor it makes (layout.ts), checked and worked out
   * by the API, for an office whose layout is still at `base`: kept, the
   * desks and what's on them carried onto it, and everyone on the floor moved
   * onto it. Its version, or the version it's at now when that isn't `base`.
   */
  publishOfficeLayout(officeId: string, layout: unknown, floor: string, base: number): Promise<{ ok: true; version: number } | { ok: false; version: number }>;
  /** The office's floor as its room keeps it, as JSON: null while it's on Campus. */
  officeFloor(officeId: string): Promise<{ version: number; floor: string } | null>;
  /** A push to these people's every device: the team hearing that someone wrote to them. */
  notify(userIds: string[], payload: PushPayload): Promise<void>;
  /** Someone wrote through Help and feedback: the team hears about it on Discord. */
  helpMessage(event: { place: string; name: string; body: string; first: boolean; link?: string; where: Whereabouts }): Promise<void>;
}

/** Where a request came from, as far as Cloudflare can tell. */
export interface Whereabouts {
  city?: string;
  region?: string;
  /** ISO 3166 code, e.g. "DE". */
  country?: string;
}

export interface LobbyPeople {
  here: number;
  faces: Array<{ id: string; name: string }>;
}

/** Someone on a floor right now. */
export interface PresentPerson {
  id: string;
  name: string;
  character: string;
  face?: string;
  status: PresenceStatus;
}

export interface LobbyChatPage {
  channels: Array<{ id: string; messages: number; lastAt: number | null }>;
  channel: string;
  messages: ChatMessage[];
  /** Older messages remain before the first one. */
  more: boolean;
}
