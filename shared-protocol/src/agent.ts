import type { AgentLink, ChatMessage } from "./chat";
import type { StatusNote } from "./messages";

/**
 * Agents (docs/agents.md): an AI agent a teammate brings into the office,
 * like Claude Code. It has a name, a character and a desk, and it talks in
 * the office's chat. It isn't a seat: an office has up to AGENTS_MAX of them
 * on any plan. It connects with a key over MCP (the API's /mcp). Once it
 * has, it lives at its desk on the floor for good, showing what it's up to
 * (AgentState); the room keeps it there without a connection of its own.
 */
export const AGENTS_MAX = 10;

/**
 * What an agent is up to, on the floor and in chat. Working: it's running
 * and says what on (its note). Waiting: it asked someone something and
 * needs an answer. Idle: it isn't running now; what's written to it waits
 * for its next run.
 */
export const AGENT_STATES = ["working", "waiting", "idle"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

/** How long after its last call a running agent counts as idle: a run that ended doesn't say so. */
export const AGENT_IDLE_MS = 10 * 60 * 1000;

/** The longest an agent waits for a message in one call: what the tools it runs in hold a call open for. */
export const AGENT_WAIT_MAX_S = 50;

/** Claude Code holds a call to a server like ours open for 5 minutes, so it can wait longer and check in less. */
export const AGENT_WAIT_LONG_S = 240;

/**
 * However an agent waits, its own object (realtime agent.ts) is asked for real
 * at least this often. In between, whoever waits for it reads only whether it
 * has mail (its row's `mail` and `heard`), and the object sleeps.
 */
export const AGENT_CHECK_MS = 55_000;

/**
 * How often a wait in the background is looked in on: soon while someone is
 * likely to be writing back, and still soon enough to feel answered while
 * anyone is around to write. Only a long quiet in an empty office is slower.
 */
export function agentLookEvery(since: number, now: number, around: boolean): number {
  const quiet = now - since;
  if (quiet < 5 * 60_000) return 3_000;
  return around || quiet < 30 * 60_000 ? 5_000 : 30_000;
}

/**
 * How lately an office was used (its active_at) for someone to count as
 * around: that's written as people come and go and every hour while they
 * stay, so a little over the hour.
 */
export const AGENT_AROUND_MS = 75 * 60_000;

/**
 * The tools an agent can run in, for its mark wherever it shows and for how
 * it connects. "mcp" is any other tool that takes a remote MCP server.
 */
export const AGENT_CLIENTS = ["claude", "claudeCode", "chatgpt", "codex", "cursor", "copilot", "gemini", "windsurf", "mcp"] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];
/** How long an agent running in this tool can wait in one call (AGENT_WAIT_MAX_S, or longer where it holds). */
export const agentWaitMax = (client: string | null | undefined): number => (client === "claudeCode" ? AGENT_WAIT_LONG_S : AGENT_WAIT_MAX_S);
export const isAgentClient = (value: unknown): value is AgentClient => typeof value === "string" && (AGENT_CLIENTS as readonly string[]).includes(value);

/** The tool an MCP client says it is (its clientInfo.name at initialize), or null when it's none we know. */
export function clientFrom(name: unknown): AgentClient | null {
  if (typeof name !== "string") return null;
  const said = name.toLowerCase();
  if (said.includes("claude-code") || said.includes("claude code")) return "claudeCode";
  if (said.includes("claude") || said.includes("anthropic")) return "claude";
  if (said.includes("codex")) return "codex";
  if (said.includes("openai") || said.includes("chatgpt")) return "chatgpt";
  if (said.includes("cursor")) return "cursor";
  if (said.includes("visual studio code") || said.includes("vscode") || said.includes("copilot")) return "copilot";
  if (said.includes("gemini")) return "gemini";
  if (said.includes("windsurf") || said.includes("codeium")) return "windsurf";
  return null;
}

/** Who an agent is, as the API knows it: everything the realtime side needs to bring it onto the floor. */
export interface AgentIdentity {
  id: string;
  officeId: string;
  name: string;
  character: string;
  face: string;
  /** The tool it runs in (AGENT_CLIENTS), "" when not known yet: its mark on the floor. */
  client: string;
}

/**
 * An agent at its desk, as the room keeps it (room.ts): on everyone's floor
 * like a person, though nobody's tab holds it there.
 */
export interface AgentResident {
  id: string;
  name: string;
  character: string;
  face: string;
  client: string;
  state: AgentState;
  note: StatusNote | null;
  /** What it last got done (a result it reported), for when it's idle. */
  last?: AgentLast | null;
  /**
   * Waiting for messages right now (a read or an ask with a wait, or one
   * that ended moments ago in a loop): what's written to it reaches it at
   * once. Otherwise it reads it on its next call.
   */
  listening?: boolean;
  /**
   * Done with what it was asked and listening for what's next (it offered
   * follow-ups to press): at its desk, needing nobody.
   */
  ready?: boolean;
  /** Gone over to someone it asked, waiting beside them (room.ts agentVisit); kept by the room. */
  visit?: AgentVisit | null;
}

/**
 * An agent up from its desk, over to someone it asked something: who (`to`),
 * and the tile it's headed for: theirs on the floor, or their desk's chair
 * (`seat`) when they're away from it. Every floor stands it on the free tile
 * beside that, the way walking over to someone does.
 */
export interface AgentVisit {
  to: string;
  x: number;
  y: number;
  seat: number | null;
  /** What it asked them, to answer there on the floor: the message (in `channel`) and its answers. */
  ask?: { channel: string; seq: number; text: string; options: string[] };
}

/** What an agent last got done, in a few words, and when. */
export interface AgentLast {
  text: string;
  at: number;
}

/** What an agent asks of the realtime side (realtime agent.ts), one call at a time. */
export type AgentCall =
  /** It started a run (MCP initialize): at its desk, working. */
  | { t: "hello" }
  /** What it's on now: working, or waiting for someone's answer. */
  | { t: "status"; note: StatusNote | null; waiting: boolean }
  /** Writes into a channel or a direct message; mentions are ids, worked out by the API from the words. */
  | { t: "send"; channel: string; text: string; mentions: string[] }
  /** What was said to it since it last asked, waiting up to `wait` seconds for something, or in the background (AgentWait). */
  | { t: "read"; wait: number; background?: boolean }
  /** Its plan where it's working: posted the first time (with `text` over it), ticked on after; `at` is the step it's on. */
  | { t: "plan"; channel: string; text: string; steps: string[]; at: number; note: StatusNote | null }
  /** A question for someone, with answers to press: it waits for an answer, up to `wait` seconds, or in the background (AgentWait). */
  | { t: "ask"; channel: string; text: string; options: string[]; mentions: string[]; wait: number; note: StatusNote | null; followUp?: boolean; background?: boolean }
  /** Its tool looks in on a wait in the background: still quiet, or what came. `mail`: the message its row says is there for it. */
  | { t: "look"; wait: string; mail?: number }
  /** During a wait held for it outside its object (realtime admin.ts): what came, if anything. Not the agent doing something. */
  | { t: "check" }
  /** Its tool lets go of a wait in the background. */
  | { t: "unwait"; wait: string }
  /** Done for now: idle at its desk until its next run; with a report, what it got done, as a card where it says. */
  | { t: "done"; report?: { channel: string; text: string; title: string; links: AgentLink[] } }
  /** The agent is gone for good: off the floor, its desk let go. */
  | { t: "forget" };

/**
 * A wait that goes on after the call that began it, in the tool's background:
 * the model's turn is over and it costs nothing, and the tool looks in now and
 * then (agentLookEvery) until something is written, which starts the model's
 * next turn (an MCP task). `already`: one was open, so this call began no other.
 */
export interface AgentWait {
  id: string;
  since: number;
  state: "open" | "done" | "gone";
  already?: boolean;
}

/**
 * A message as an agent gets it. In a channel, `before` is the little that was
 * said there just before it, oldest first, so "what do you think of that?"
 * makes sense to it.
 */
export type AgentMail = ChatMessage & { before?: Array<{ author: string; authorName: string; body: string }> };

/** How much of a channel comes with a message that names an agent: this many messages, from this long before it. */
export const AGENT_BEFORE_MAX = 10;
export const AGENT_BEFORE_MS = 24 * 60 * 60 * 1000;

export type AgentAnswer =
  /** `messages`: what was written to it since it last looked, handed over with every answer. */
  | { ok: true; seq?: number; messages?: AgentMail[]; desk: boolean; wait?: AgentWait }
  | { ok: false; code: "no_such_channel" | "empty" | "no_floor" };
