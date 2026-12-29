/**
 * The TinyFloor API (tinyfloor-api). Sessions are an HttpOnly cookie the browser
 * sends by itself, so nothing about signing in is kept in JavaScript.
 */
import type { LobbyChatPage, PresentPerson } from "shared-protocol/admin";
import type { StatusNote } from "shared-protocol/messages";
import type { PushSubscriptionJson } from "shared-protocol/push";
import type { SpotifyShare } from "shared-protocol/spotify";

export type { LobbyChatPage, PresentPerson, SpotifyShare, StatusNote };
export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8787/v1";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The form field this is about, when there is one. */
    readonly field?: string,
    /** Everything else the answer said (a layout's problems, the version it's at now). */
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** An event on your own calendar, as the API reads it for your page (worker-api calendar.ts). */
export interface CalendarEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  /** It holds your time (not marked free). */
  busy: boolean;
  /** Marked private: its title is never shown to anyone else. */
  private: boolean;
  /** Where it happens online: a Meet or Zoom link, or one of ours. */
  link: string | null;
  /** A meeting or appointment, time out of office, or focus time. */
  kind: "event" | "out" | "focus";
  /** The event in Google Calendar itself. */
  url: string | null;
}

/** When a teammate is busy, as the office sees it: a title only where they share titles. */
export interface BusyBlock {
  start: number;
  end: number;
  kind: "event" | "out" | "focus";
  title?: string;
  call?: boolean;
}

/** Your connected Google Calendar: which account, whether your office sees titles, and the events asked for. */
export interface CalendarInfo {
  email: string | null;
  showTitles: boolean;
  events?: CalendarEvent[];
}

export interface SessionUser {
  id: string;
  email: string | null;
  displayName: string;
  character: string;
  /** Their photo or colour, off the floor (shared-protocol profile.ts). */
  face?: string;
  guest: boolean;
  /** Can sign in with Google. */
  google?: boolean;
  /** The email is shown to be theirs: by a code sent to it, or by Google. */
  emailVerified?: boolean;
  /** The link on their profile. */
  link?: string | null;
  /** Has said who they are on the floor. A new account hasn't, until its first door. */
  introduced?: boolean;
  /** Their status note, while it lasts. */
  status?: StatusNote | null;
  /** Their zone ("Europe/Berlin"), or null until a browser has said. */
  timeZone?: string | null;
  /** Whether the zone follows their browser, rather than one they picked. */
  timeZoneAuto?: boolean;
  /** What they last shared they're listening to on Spotify; cleared once `until` has passed. */
  spotify?: SpotifyShare | null;
}

/** What PATCH /me changes. A timeZone picks one; null follows the browser, whose zone is detectedZone. */
export interface ProfileChanges {
  displayName?: string;
  character?: string;
  /** The colour behind their initials, by its place in TONES; null for the one from their id. */
  tone?: number | null;
  link?: string;
  introduced?: boolean;
  timeZone?: string | null;
  detectedZone?: string;
}

/** Someone's profile, as the people they chat with see it. */
export interface PersonProfile {
  id: string;
  displayName: string;
  link: string | null;
  guest: boolean;
  /** Their zone, for their local time, or null. */
  timeZone?: string | null;
  /** What they're listening to on Spotify, while they share it. */
  spotify?: SpotifyShare | null;
}

export type OfficeRole = "admin" | "member";

/** Who can share an office's invite link. */
export type InvitePolicy = "everyone" | "admins";

export interface OfficeSummary {
  id: string;
  name: string;
  plan: string;
  seats: number;
  members: number;
  role: OfficeRole;
  /** Everyone in the office, oldest member first, for the dashboard (only from /v1/me). */
  team?: Array<{ id: string; displayName: string; role: OfficeRole }>;
  /** Who is on the floor right now (only from /v1/me). */
  here?: number;
  /** Who is on the floor right now, as they look (only from /v1/me). */
  inNow?: PresentPerson[];
  /** When the trial ends, while one runs (docs/pricing.md): the plan is the trial's until then. */
  trialEndsAt?: number | null;
  /** When the trial ended, until a plan is bought or Free is chosen: every office is asked. */
  trialEndedAt?: number | null;
  /** After an ended trial, a Free office keeps everyone on the floor until then; nobody new joins meanwhile. */
  graceEndsAt?: number | null;
}

export interface Office extends OfficeSummary {
  /** Who holds the subscription. */
  owner: string;
  invitePolicy?: InvitePolicy;
  /** The owner's company email domain, when it has one: colleagues there can find the office. */
  joinDomain?: string | null;
  /** How they get in: ask an admin (the default), walk straight in, or not find it at all. */
  domainJoin?: DomainAccess;
  /** Which of its own layouts its floor is on; 0 (or missing) for Campus. */
  layoutVersion?: number;
}

/** How colleagues at the owner's company get into an office. */
export type DomainAccess = "ask" | "open" | "off";

/** A colleague asking to join, for the office's admins. */
/** Someone who came to the office while it was full, waiting for a seat. */
export interface Waiting {
  id: string;
  displayName: string;
  email: string | null;
  since: number;
}

/** Your own place on an office's list. */
export interface SeatWait {
  officeId: string;
  officeName: string;
  since: number;
  /** How many have waited longer. */
  ahead: number;
}

export interface JoinRequest {
  id: string;
  displayName: string;
  email: string | null;
  askedAt: number;
}

/** An office your colleagues are in, found by your work email. */
export interface TeamOffice {
  id: string;
  name: string;
  members: number;
  /** The owner's name. */
  owner: string;
  /** Walk straight in, or ask an admin first. */
  access: "ask" | "open";
  /** Asked already, and nobody has answered. */
  asked: boolean;
  /** The first few members, for their faces. */
  faces: string[];
  /** No room, and no trial left to make some. */
  full: boolean;
}

export interface Member {
  id: string;
  displayName: string;
  character: string;
  face?: string;
  email: string | null;
  role: OfficeRole;
  joinedAt: number;
  /** Their status note, while it lasts: People shows it even while they're away. */
  status?: StatusNote | null;
}

/**
 * An AI agent someone brought into the office (shared-protocol agent.ts): it
 * has a desk and talks in chat like anyone, connects over MCP with a key, and
 * never takes a seat.
 */
export interface Agent {
  id: string;
  displayName: string;
  character: string;
  face?: string;
  /** The tool it runs in (shared-protocol AGENT_CLIENTS); null or missing when not known. */
  client?: string | null;
  /** Who added it. */
  owner: { id: string; name: string };
  createdAt: number;
  /** When it last connected, if it has. */
  usedAt: number | null;
  status?: StatusNote | null;
  /** Brought in by signing in from its app (Claude, ChatGPT), not with a key. */
  signIn?: boolean;
}

export interface OfficeOverview {
  office: Office;
  members: Member[];
  /** The office's agents, oldest first; missing from an API before agents. */
  agents?: Agent[];
  /** How many people are on the floor right now. */
  people: number;
  /** Colleagues asking to join, for an admin; always empty for a member. */
  requests?: JoinRequest[];
  /** People waiting for a seat, longest first, for an admin; always empty for a member. */
  waiting?: Waiting[];
}

export interface RoomTicket {
  ticket: string;
  url: string;
}

export interface IceServers {
  iceServers: RTCIceServer[];
  expiresAt: number;
}

/**
 * How an office has its plan, in the admin view: paying through Creem, on the
 * trial every new office starts with, given a plan by hand, or free.
 */
export type AdminStanding = "paying" | "trial" | "given" | "free";

/** The admin view (open only to the admin accounts). */
export interface AdminSummary {
  counts: Record<"accounts" | "guests" | "agents" | "offices" | "activeDay" | "activeWeek" | "newWeek" | "newMonth" | "withGoogle" | "helpUnread", number>;
  /** How many offices there are of each standing. */
  standings: Record<AdminStanding, number>;
  countries: Array<{ country: string; people: number }>;
  /** Sign-ups on each of the last 30 calendar days where the viewer is, oldest first. */
  signups: number[];
  /** Those days, as YYYY-MM-DD. */
  signupDays: string[];
  plans: {
    /** Paying offices whose last card payment failed. */
    pastDue: number;
    /** Paying offices whose plan has been cancelled and is running out. */
    ending: number;
  };
  /** The newest accounts. */
  newest: Array<{ id: string; displayName: string; email: string | null; face: string | null; country: string | null; createdAt: number }>;
}

/** Who is on a floor right now, office by office, and in the lobby (the admin view's Home). */
export interface AdminLive {
  offices: Array<{
    id: string;
    name: string;
    plan: string;
    standing: AdminStanding;
    trialEndsAt: number | null;
    members: number;
    /** How many are on its floor. */
    here: number;
    /** Who, a dozen at most. */
    people: Array<{ id: string; name: string; face?: string; status: string }>;
  }>;
  lobby: { here: number; people: Array<{ id: string; name: string; face: string | null }> };
  /** Agents that called in the last quarter of an hour. */
  agentsWorking: number;
  at: number;
}

/** What happened on the floors on each of the last 181 days (UTC), oldest first, as the rooms counted it. */
export interface AdminUsage {
  /** The days, as YYYY-MM-DD. */
  days: string[];
  /** Every office together, or the one asked for. */
  offices: AdminUsageDays;
  lobby: AdminUsageDays;
}
export interface AdminUsageDays {
  /** Minutes on the floor, added up across everyone. */
  here: number[];
  /** The part of them in a call or a meeting. */
  talking: number[];
  /** The most people at once; across offices, the busiest one's. */
  peak: number[];
  /** Different people on each floor, added up across floors; 0 on days before they were counted. */
  people: number[];
  /** How many floors anyone was on. */
  open: number[];
}

/** An office on the analytics page. */
export interface AdminTeam {
  id: string;
  name: string;
  plan: string;
  standing: AdminStanding;
  trialEndsAt: number | null;
  createdAt: number;
  members: number;
}

/** The analytics page: the floors day by day, accounts made, and every office made or used in the last 91 days with its own days. */
export interface AdminAnalytics extends AdminUsage {
  /** Accounts made on each day. */
  accounts: number[];
  teams: AdminTeam[];
  /** One for each day an office was used: which of `teams`, which of `days`, then minutes on the floor, the part in calls, the most at once, and different people (0 before they were counted). */
  used: Array<[team: number, day: number, here: number, talking: number, peak: number, people: number]>;
}

export type AdminKind = "accounts" | "agents" | "guests";

export interface AdminPerson {
  id: string;
  displayName: string;
  email: string | null;
  face: string | null;
  character: string;
  country: string | null;
  createdAt: number;
  lastActiveAt: number;
  google: number;
  /** A guest: no account, kept for a week. */
  guest: number;
  /** An agent: the tool it runs in. */
  agent: string | null;
}

export interface AdminOffice {
  id: string;
  name: string;
  plan: string;
  seats: number;
  createdAt: number;
  standing: AdminStanding;
  /** When its trial ends (or ended, until it's swept to Free); 0 or null without one. */
  trialEndsAt: number | null;
  /** Its owner's address and country, which the list goes by. */
  ownerEmail: string | null;
  ownerCountry: string | null;
  /** How many people are in it. */
  members: number;
  /** When anyone in it was last around; null for an office nobody is in. */
  lastActiveAt: number | null;
  /** The Creem subscription's status while it holds the plan (active, trialing, past_due, scheduled_cancel); null when nothing is paid. */
  billing: string | null;
  cancelAt: number | null;
  /** Meeting seconds used this month. */
  meetingSeconds: number;
  here: number;
}

/** An account opened in the admin view, with the offices it's in. */
export interface AdminPersonDetail {
  person: AdminPerson;
  offices: Array<{ id: string; name: string; plan: string; standing: AdminStanding; trialEndsAt: number | null; role: OfficeRole; owner: number; joinedAt: number }>;
  /** For an agent: where it works, who added it, and how it connects. */
  agent: { officeId: string; officeName: string; ownerId: string | null; ownerName: string | null; ownerFace: string | null; signIn: number; createdAt: number } | null;
}

/** An office opened in the admin view, with its people. */
export interface AdminOfficeDetail {
  office: AdminOffice;
  members: AdminMember[];
  /** Its conversation with the team: the open one, or the latest. */
  ticket: { id: string; status: "open" | "closed" } | null;
  /** Its agents, and who added each. */
  agents: Array<{ id: string; displayName: string; face: string | null; client: string; ownerName: string | null; lastActiveAt: number }>;
}

/** Someone in an office, as the admin view shows them when it's opened. */
export interface AdminMember {
  id: string;
  displayName: string;
  email: string | null;
  face: string | null;
  role: OfficeRole;
  joinedAt: number;
  lastActiveAt: number;
  country: string | null;
  owner: number;
  /** On the office's floor right now. */
  here: boolean;
}

/** Help and feedback: the open ticket with the TinyFloor team where you are. */
export interface HelpTicket {
  id: string;
  /** New since you last had it on screen; nothing until you have. */
  unread: number;
}

export interface HelpMessage {
  id: number;
  /** Who wrote it; null for the team. */
  author: string | null;
  /** Their picture, as they have it now. */
  face?: string | null;
  mine: boolean;
  team: boolean;
  name: string;
  body: string;
  at: number;
}

export interface HelpTicketView {
  id: string;
  status: "open" | "closed";
  messages: HelpMessage[];
}

/** A ticket in the admin view's list. */
export interface AdminHelpTicket {
  id: string;
  /** The office's name then, or "Demo office". */
  place: string;
  officeId: string | null;
  lobby: boolean;
  /** Who opened it. */
  name: string;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  /** Messages from them the team hasn't read. */
  unread: number;
  /** The latest message, shortened. */
  last: string;
}

/** A ticket opened in the admin view: who opened it, from where, and everything said. */
export interface AdminHelpDetail {
  ticket: Omit<AdminHelpTicket, "updatedAt" | "unread" | "last"> & {
    userId: string | null;
    email: string | null;
    page: string | null;
    userAgent: string | null;
    screen: string | null;
    locale: string | null;
    country: string | null;
    replay: string | null;
    status: "open" | "closed";
  };
  messages: HelpMessage[];
  /** The last message the team has read (adminHelpRead marks the rest): what's after it, from them, is new. */
  seenBefore: number;
  /** How far each of the people it's for has read (the id of the last message they've seen); only those who have. */
  reads: Array<{ id: string; name: string; face: string | null; seen: number }>;
}

/** Where a ticket was opened from, for the team. */
export interface HelpContext {
  page: string;
  locale: string;
  screen: string;
  replay?: string | null;
}

/** A page of a list in the admin view. */
export interface AdminPage {
  page: number;
  pageSize: number;
  total: number;
}

export type PlanId = "free" | "pro";
export interface Plan {
  id: PlanId;
  seats: number;
  /** Meeting hours a month: time a meeting has two or more people in it (docs/pricing.md). */
  meetingHours: number;
  /** US cents a month before tax; null for the free plan. */
  price: number | null;
  /** How many days back the office's chat reads; null for all of it. */
  historyDays: number | null;
}

/** The plans, and whether paid plans are on sale here (Creem's test mode or its live store). */
/** One of Pro's sizes: its price covers 15 people, and every 5 more add $10 a month. */
export interface PlanSize {
  seats: number;
  /** US cents a month before tax. */
  price: number;
}

export interface Plans {
  plans: Plan[];
  /** Pro's sizes on sale, smallest first. */
  sizes: PlanSize[];
  billing: { mode: "test" | "live" } | null;
  /** How long a new office's trial runs where plans are on sale; 0 where there's none (docs/pricing.md). */
  trialDays: number;
  /** The plan the trial gives, where there is one. */
  trialPlan: PlanId | null;
}

/** An office's plan, as its admins see it in settings. */
export interface OfficeBilling {
  plan: PlanId;
  seats: number;
  members: number;
  meetingHours: number;
  /** Meeting seconds used this month (UTC), and when the count starts again. */
  usage: { seconds: number; resetsAt: number };
  /** The trial, while it runs and nothing is paid (docs/pricing.md). */
  trial: { plan: PlanId; endsAt: number } | null;
  /** When the trial ended, until a plan is bought or Free is chosen. */
  trialEndedAt: number | null;
  /** After an ended trial: everyone stays on the floor until then. */
  graceEndsAt: number | null;
  subscription: {
    plan: PlanId;
    /** The size it's on, and its price a month (US cents, before tax). */
    seats: number;
    price: number;
    /** active, trialing, past_due (a card being retried) or scheduled_cancel. */
    status: string;
    renewsAt: number | null;
    /** Set once it's cancelled: the plan runs until then. */
    endsAt: number | null;
    /** The account that pays: the only one Creem's portal (card, invoices) opens for. */
    payer?: string | null;
  } | null;
}

export interface Payment {
  id: string;
  at: number;
  plan: PlanId | null;
  /** In the currency's smallest unit, tax included. */
  amount: number;
  currency: string;
  status: "paid" | "refunded" | "partly_refunded" | "failed" | "due";
  invoice: boolean;
}

/** What moving a paying office to a size would mean: its price a month, and what's charged today for the rest of the period. */
export interface SizeQuote {
  seats: number;
  price: number;
  today: number;
  currency: string;
  /** When the period ends: the new price is charged from then. */
  renewsAt: number | null;
}

/** The slower half of the billing page, from Creem. Creem keeps the card itself, so `card` is null. */
export interface BillingDetails {
  nextCharge: { at: number; amount: number; currency: string } | null;
  card: { brand: string; last4: string; expires: string | null } | null;
  history: Payment[];
}

/** How long signing in waits for an answer: on a connection that hangs, it says so rather than spinning for good. */
const SIGN_IN_WAIT_MS = 20_000;

async function request<T>(method: string, path: string, body?: unknown, waitMs?: number): Promise<T> {
  const signal = waitMs ? AbortSignal.timeout(waitMs) : undefined;
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch {
    throw unreachable();
  }

  const data = await response.json().catch(() => null);
  if (data === null && signal?.aborted) throw unreachable();
  if (!response.ok) {
    const error = data?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "unknown",
      error?.message ?? "Something went wrong",
      error?.field,
      data && typeof data === "object" ? data : undefined,
    );
  }
  return data as T;
}

const unreachable = () => new ApiError(0, "network", "Can't reach TinyFloor. Check your connection and try again.");

const get = <T>(path: string) => request<T>("GET", path);
const post = <T>(path: string, body: unknown = {}, waitMs?: number) => request<T>("POST", path, body, waitMs);
const patch = <T>(path: string, body: unknown) => request<T>("PATCH", path, body);
const put = <T>(path: string, body: unknown) => request<T>("PUT", path, body);
const del = <T>(path: string) => request<T>("DELETE", path, {});
const id = encodeURIComponent;

export const api = {
  // Signing in
  session: () => get<{ user: SessionUser | null }>("/session"),
  /** Emails a sign-in code to the address; the answer is the same whether or not it has an account. */
  /** Which ways in work right now: email is off while the day's sending allowance is used up. */
  authMethods: () => get<{ email: boolean }>("/auth/methods"),
  sendCode: (body: { email: string; turnstileToken: string }) => post<{ ok: true }>("/auth/code", body, SIGN_IN_WAIT_MS),
  /** Signs in with the code, making the account the first time. */
  verifyCode: (body: { email: string; code: string }) => post<{ user: SessionUser; created: boolean }>("/auth/code/verify", body, SIGN_IN_WAIT_MS),
  /** Signs in with the one-time code from Google's popup, making an account the first time. */
  /** Google's popup code (the button), or One Tap's signed ID token. */
  signInWithGoogle: (from: { code: string } | { credential: string }) => post<{ user: SessionUser; created: boolean }>("/auth/google", from, SIGN_IN_WAIT_MS),
  /** A browser signed in makes a one-time code for the desktop app that sent the challenge (lib/desktop.ts). */
  desktopCode: (challenge: string) => post<{ code: string }>("/auth/desktop/codes", { challenge }),
  /** The desktop app trades that code and its secret for a session. */
  signInFromBrowser: (code: string, verifier: string) => post<{ user: SessionUser }>("/auth/desktop/exchange", { code, verifier }),
  continueAsGuest: (body: { name: string; character: string; turnstileToken: string }) =>
    post<{ user: SessionUser; lobby?: RoomTicket }>("/auth/guest", body, SIGN_IN_WAIT_MS),
  signOut: () => post<{ ok: true }>("/auth/logout"),

  // The signed-in person
  /** `waiting`: offices they're waiting for a seat in. */
  me: () => get<{ user: SessionUser; offices: OfficeSummary[]; waiting?: Array<{ id: string; name: string }> }>("/me"),
  updateMe: (body: ProfileChanges) => patch<{ user: SessionUser }>("/me", body),
  /** Your photo, cropped and shrunk already (lib/picture.ts); answers your face with it. */
  uploadPicture: async (blob: Blob) => {
    const response = await fetch(`${API_URL}/me/picture`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/octet-stream" }, body: blob });
    if (!response.ok) throw new Error(`picture_${response.status}`);
    return (await response.json()) as { face: string };
  },
  removePicture: () => del<{ face: string }>("/me/picture"),
  /** Connects a Google account to the signed-in account, with the code from Google's popup. */
  connectGoogle: (code: string) => post<{ user: SessionUser }>("/me/google", { code }),
  person: (id: string) => get<{ person: PersonProfile }>(`/people/${encodeURIComponent(id)}`),
  /** Emails a code to your own address, to confirm it (with verifyCode). */
  sendMyCode: () => post<{ ok: true }>("/me/email-code"),
  /** Your status note, kept with your account; null clears it. The floor hears it from your own socket. */
  setStatusNote: (status: StatusNote | null) => put<{ status: StatusNote | null }>("/me/status", { status }),
  /** What a Spotify link is, before it's shared. */
  lookUpSpotify: (url: string) => get<{ found: Omit<SpotifyShare, "until"> }>(`/spotify?url=${encodeURIComponent(url)}`),
  /** An album's, playlist's or artist's songs, to play one at a time. */
  spotifySongs: (url: string) => get<{ tracks: Omit<SpotifyShare, "until">[] }>(`/spotify/songs?url=${encodeURIComponent(url)}`),
  /** What plays on after these songs (newest first), from an artist not yet heard. */
  spotifyAfter: (songs: string[], played: string[]) =>
    get<{ artist: string | null; tracks: Omit<SpotifyShare, "until">[] }>(
      `/spotify/after?${new URLSearchParams([...songs.map((one) => ["song", one]), ...played.map((one) => ["played", one])])}`,
    ),
  shareSpotify: (url: string) => put<{ spotify: SpotifyShare }>("/me/spotify", { url }),
  stopSpotify: () => del<{ spotify: null }>("/me/spotify"),

  // The admin view
  adminSummary: () =>
    get<AdminSummary>(`/admin/summary?${new URLSearchParams({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone })}`),
  adminLive: () => get<AdminLive>("/admin/live"),
  adminAnalytics: () => get<AdminAnalytics>("/admin/analytics"),
  adminUsage: (officeId?: string) => get<AdminUsage>(`/admin/usage${officeId ? `?office=${id(officeId)}` : ""}`),
  adminPeople: (params: { q?: string; kind?: AdminKind; page?: number }) =>
    get<AdminPage & { users: AdminPerson[] }>(
      `/admin/users?${new URLSearchParams({
        ...(params.q ? { q: params.q } : {}),
        ...(params.kind && params.kind !== "accounts" ? { kind: params.kind } : {}),
        ...(params.page ? { page: String(params.page) } : {}),
      })}`,
    ),
  adminPerson: (userId: string) => get<AdminPersonDetail>(`/admin/users/${id(userId)}`),
  adminOffices: (params: { q?: string; page?: number; standing?: AdminStanding }) =>
    get<AdminPage & { offices: AdminOffice[] }>(
      `/admin/offices?${new URLSearchParams({
        ...(params.q ? { q: params.q } : {}),
        ...(params.page ? { page: String(params.page) } : {}),
        ...(params.standing ? { standing: params.standing } : {}),
      })}`,
    ),
  adminOffice: (officeId: string) => get<AdminOfficeDetail>(`/admin/offices/${id(officeId)}`),
  adminLobbyChat: (channel: string, before?: number) =>
    get<LobbyChatPage & { messages: Array<LobbyChatPage["messages"][number] & { authorFace: string | null }> }>(`/admin/lobby-chat?${new URLSearchParams({ channel, ...(before ? { before: String(before) } : {}) })}`),
  adminEditLobbyMessage: (seq: number, body: string) => patch<{ ok: true }>(`/admin/lobby-chat/${seq}`, { body }),
  adminDeleteLobbyMessage: (seq: number) => del<{ ok: true }>(`/admin/lobby-chat/${seq}`),
  adminRenamePerson: (userId: string, displayName: string) => patch<{ ok: true }>(`/admin/users/${id(userId)}`, { displayName }),
  adminDeletePerson: (userId: string) => del<{ ok: true; handedOver: string[]; closed: string[] }>(`/admin/users/${id(userId)}`),
  adminUpdateOffice: (officeId: string, changes: { name?: string; plan?: PlanId; seats?: number }) => patch<{ ok: true }>(`/admin/offices/${id(officeId)}`, changes),
  adminExtendTrial: (officeId: string, days: number) => post<{ trialEndsAt: number }>(`/admin/offices/${id(officeId)}/trial`, { days }),
  adminDeleteOffice: (officeId: string) => del<{ ok: true }>(`/admin/offices/${id(officeId)}`),
  adminHelp: (params: { status: "open" | "closed"; page?: number }) =>
    get<AdminPage & { tickets: AdminHelpTicket[] }>(
      `/admin/help?${new URLSearchParams({ status: params.status, ...(params.page ? { page: String(params.page) } : {}) })}`,
    ),
  adminHelpTicket: (ticketId: string) => get<AdminHelpDetail>(`/admin/help/${id(ticketId)}`),
  adminHelpRead: (ticketId: string) => post<{ ok: true }>(`/admin/help/${id(ticketId)}/read`),
  adminHelpReply: (ticketId: string, body: string) => post<{ ok: true }>(`/admin/help/${id(ticketId)}/messages`, { body }),
  adminHelpEdit: (ticketId: string, messageId: number, body: string) => patch<{ ok: true }>(`/admin/help/${id(ticketId)}/messages/${messageId}`, { body }),
  adminHelpDelete: (ticketId: string, messageId: number) => del<{ ok: true }>(`/admin/help/${id(ticketId)}/messages/${messageId}`),
  /** The team writing to an office: in its open conversation, or the first message of a new one. */
  adminWriteToOffice: (officeId: string, body: string) => post<{ id: string }>(`/admin/offices/${id(officeId)}/help`, { body }),
  adminHelpClose: (ticketId: string) => post<{ ok: true }>(`/admin/help/${id(ticketId)}/close`),

  // Help and feedback: the ticket with the team where you are (an office, or the demo office)
  helpOpen: (office?: string) => get<{ ticket: HelpTicket | null }>(`/help${office ? `?${new URLSearchParams({ office })}` : ""}`),
  /** Adds to the open ticket, or opens one. */
  sayToHelp: (body: { body: string; office?: string } & Partial<HelpContext>) => post<{ id: string }>("/help", body),
  /** A ticket on screen; reading it makes it read. */
  helpTicket: (ticketId: string) => get<HelpTicketView>(`/help/${id(ticketId)}`),

  // Offices
  createOffice: (name: string) => post<{ office: Office }>("/offices", { name }),
  office: (officeId: string) => get<{ office: Office }>(`/offices/${id(officeId)}`),
  /** The office, its people and its invitations in one request. */
  overview: (officeId: string) => get<OfficeOverview>(`/offices/${id(officeId)}/overview`),
  /** The floor an office is on: its own (layout.ts), or none for Campus. */
  officeFloor: (officeId: string) => get<{ version: number; floor?: unknown }>(`/offices/${id(officeId)}/floor`),
  /** The office's layout for its editor (admins): its own or Campus, the version it's at, and whose desk is whose by desk. */
  /** `staff`: the team's, from the admin panel, for any office. */
  officeLayout: (officeId: string, staff = false) =>
    get<{ layout: unknown; version: number; desks: Array<{ desk: string; userId: string; name: string }>; limits: { items: number } }>(
      `${staff ? "/admin" : ""}/offices/${id(officeId)}/layout`,
    ),
  /** Publishing a layout made from version `base`: 409 (body.version) when someone published since, 422 (body.problems) when it can't be an office. */
  publishLayout: (officeId: string, layout: unknown, base: number, staff = false) =>
    put<{ version: number }>(`${staff ? "/admin" : ""}/offices/${id(officeId)}/layout`, { layout, base }),
  renameOffice: (officeId: string, name: string) => patch<{ office: Office }>(`/offices/${id(officeId)}`, { name }),
  /** An admin's changes to the office: who can invite. */
  updateOffice: (officeId: string, changes: { invitePolicy?: InvitePolicy; domainJoin?: DomainAccess }) =>
    patch<{ office: Office }>(`/offices/${id(officeId)}`, changes),
  closeOffice: (officeId: string) => del<{ ok: true }>(`/offices/${id(officeId)}`),

  // Paid plans (worker-api/src/billing.ts)
  plans: () => get<Plans>("/plans"),
  billing: (officeId: string) => get<OfficeBilling>(`/offices/${id(officeId)}/billing`),
  billingDetails: (officeId: string) => get<BillingDetails>(`/offices/${id(officeId)}/billing/details`),
  /** Creem's customer portal (card and invoices), for the person who pays for the plan. */
  billingPortal: (officeId: string) => post<{ url: string }>(`/offices/${id(officeId)}/billing/portal`),
  /** A checkout made by the API for this office, to open over the page. */
  checkout: (officeId: string, plan: PlanId, seats?: number) =>
    post<{ checkoutId: string; url: string }>(`/offices/${id(officeId)}/billing/checkout`, { plan, ...(seats ? { seats } : {}) }),
  /** What a paying office would pay to move to a size, before it does. */
  sizeQuote: (officeId: string, seats: number) => get<SizeQuote>(`/offices/${id(officeId)}/billing/size?seats=${seats}`),
  /** Moves a paying office to a size: more seats are charged to the card on file at once. */
  resize: (officeId: string, seats: number) => post<OfficeBilling>(`/offices/${id(officeId)}/billing/size`, { seats }),
  /** After paying: the plan from Creem's record of that checkout, without waiting for the webhook. */
  syncCheckout: (officeId: string, checkoutId: string) =>
    post<OfficeBilling>(`/offices/${id(officeId)}/billing/sync`, { checkoutId }),
  cancelPlan: (officeId: string) => post<OfficeBilling>(`/offices/${id(officeId)}/billing/cancel`),
  /** After the trial: stay on Free, on purpose. */
  stayOnFree: (officeId: string) => post<OfficeBilling>(`/offices/${id(officeId)}/billing/free`),
  resumePlan: (officeId: string) => post<OfficeBilling>(`/offices/${id(officeId)}/billing/resume`),
  setRole: (officeId: string, userId: string, role: OfficeRole) =>
    patch<{ ok: true }>(`/offices/${id(officeId)}/members/${id(userId)}`, { role }),
  agents: (officeId: string) => get<{ agents: Agent[] }>(`/offices/${id(officeId)}/agents`),
  addAgent: (officeId: string, body: { name: string; character?: string; client?: string }) =>
    post<{ agent: Agent; key: string }>(`/offices/${id(officeId)}/agents`, body),
  newAgentKey: (officeId: string, agentId: string) => post<{ key: string }>(`/offices/${id(officeId)}/agents/${id(agentId)}/key`),
  removeAgent: (officeId: string, agentId: string) => del<{ ok: true }>(`/offices/${id(officeId)}/agents/${id(agentId)}`),
  // Signing in from an app to bring an agent in (/connect)
  oauthApp: (clientId: string, redirectUri: string) => post<{ name: string; client: string | null }>("/oauth/app", { clientId, redirectUri }),
  oauthApprove: (body: {
    clientId: string;
    redirectUri: string;
    challenge: string;
    challengeMethod: string;
    state: string;
    officeId: string;
    /** One of theirs to connect as; without it, a new agent with this name. */
    agentId?: string;
    name?: string;
  }) =>
    post<{ redirect: string; agentId: string }>("/oauth/approve", body),
  removeMember: (officeId: string, userId: string) =>
    del<{ ok: true }>(`/offices/${id(officeId)}/members/${id(userId)}`),
  handOver: (officeId: string, userId: string) => post<{ ok: true }>(`/offices/${id(officeId)}/transfer`, { userId }),

  // The office's one invite link (lib/inviteLink.ts)
  inviteLink: (officeId: string) => get<{ code: string }>(`/offices/${id(officeId)}/invite`),
  resetInviteLink: (officeId: string) => post<{ code: string }>(`/offices/${id(officeId)}/invite/reset`),
  invitePreview: (token: string) =>
    get<{ invite: { officeId: string; officeName: string; members: number; team?: { id: string; character: string }[]; role: OfficeRole; full: boolean } }>(`/invites/${id(token)}`),
  /** `waiting`: the office is full, and they're on its list for the next seat. */
  acceptInvite: (token: string) => post<{ officeId: string; waiting?: boolean }>(`/invites/${id(token)}/accept`),
  /** Your colleagues' offices, by your verified work email. */
  myTeam: () => get<{ domain: string | null; offices: TeamOffice[] }>("/me/team"),
  /** Walking into one of them where it's open; asking its admins where it isn't. */
  joinTeamOffice: (officeId: string) => post<{ officeId: string; joined: boolean; waiting?: boolean }>(`/offices/${id(officeId)}/join`),
  /** Taking back a request nobody has answered. */
  cancelJoinRequest: (officeId: string) => del<{ ok: true }>(`/offices/${id(officeId)}/join`),
  /** An admin letting someone in, or not. */
  answerJoinRequest: (officeId: string, userId: string, approve: boolean) =>
    post<{ requests: JoinRequest[]; waiting: Waiting[] }>(`/offices/${id(officeId)}/requests/${id(userId)}`, { approve }),
  /** Where you stand with an office you're waiting for a seat in: still waiting, or in. 404 when neither. */
  seatWait: (officeId: string) => get<{ joined?: true; waiting?: SeatWait }>(`/offices/${id(officeId)}/wait`),
  /** Off the list. */
  leaveSeatWait: (officeId: string) => del<{ ok: true }>(`/offices/${id(officeId)}/wait`),
  /** An admin taking someone off the list. */
  removeWaiting: (officeId: string, userId: string) => del<{ waiting: Waiting[] }>(`/offices/${id(officeId)}/waiting/${id(userId)}`),

  // Walking in, chatting, calling
  officeTicket: (officeId: string) => post<RoomTicket>(`/offices/${id(officeId)}/ticket`),
  chatTicket: (officeId: string) => post<RoomTicket>(`/offices/${id(officeId)}/chat-ticket`),
  lobbyTicket: () => post<RoomTicket>("/lobby/ticket"),
  lobbyChatTicket: () => post<RoomTicket>("/lobby/chat-ticket"),
  /** Who is in the public lobby right now, for its door. */
  lobbyPeople: () => get<{ here: number; faces: Array<{ id: string; name: string }> }>("/lobby"),
  iceServers: () => post<IceServers>("/calls/ice-servers"),

  // Your Google Calendar (Settings), read for your own page only
  /** Your events between two times, or null when it isn't connected (lost: Google took the access back). */
  calendar: (from: number, to: number) => get<{ calendar: CalendarInfo | null; lost?: boolean }>(`/me/calendar?from=${from}&to=${to}`),
  /** Connects it with the code from Google's popup, asked for with the calendar's scope. */
  connectCalendar: (code: string) => post<{ calendar: CalendarInfo }>("/me/calendar", { code }),
  showCalendarTitles: (showTitles: boolean) => patch<{ ok: true }>("/me/calendar", { showTitles }),
  disconnectCalendar: () => del<{ ok: true }>("/me/calendar"),
  /** The team's day: when each of the office's people with a calendar connected is busy, out or focusing. */
  teamCalendar: (officeId: string, from: number, to: number) =>
    get<{ people: Array<{ id: string; timeZone: string | null; blocks: BusyBlock[] }> }>(`/offices/${id(officeId)}/calendars?from=${from}&to=${to}`),

  // Reaching this browser when TinyFloor is closed (app-frontend's lib/push.ts)
  savePush: (subscription: PushSubscriptionJson) => put<{ ok: true }>("/push", subscription),
  dropPush: (endpoint: string) => request<{ ok: true }>("DELETE", "/push", { endpoint }),
};
