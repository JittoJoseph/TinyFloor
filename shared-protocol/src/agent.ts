import type { ChatMessage } from "./chat";
import type { StatusNote } from "./messages";

/**
 * Agents (docs/agents.md): an AI agent a teammate brings into the office,
 * like Claude Code. It has a name, a character and a desk, and it talks in
 * the office's chat. It isn't a seat: an office has up to AGENTS_MAX of them
 * on any plan. It connects with a key over MCP (the API's /mcp); while it's
 * working it sits at its desk on the floor, and it leaves a while after it
 * last did anything (AGENT_LINGER_MS).
 */
export const AGENTS_MAX = 10;

/** How long an agent stays on the floor after it last did anything. */
export const AGENT_LINGER_MS = 30 * 60 * 1000;

/** The longest an agent waits for a message in one call. */
export const AGENT_WAIT_MAX_S = 50;

/**
 * The tools an agent can run in, for its mark wherever it shows and for how
 * it connects. "mcp" is any other tool that takes a remote MCP server.
 */
export const AGENT_CLIENTS = ["claude", "claudeCode", "chatgpt", "codex", "cursor", "copilot", "gemini", "windsurf", "mcp"] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];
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

/** What an agent asks of the realtime side (realtime agent.ts), one call at a time. */
export type AgentCall =
  /** Onto the floor if it isn't there, with this status: working (busy) or waiting for someone (available). */
  | { t: "status"; note: StatusNote | null; busy: boolean }
  /** Writes into a channel or a direct message; mentions are ids, worked out by the API from the words. */
  | { t: "send"; channel: string; text: string; mentions: string[] }
  /** What was said to it since it last asked, waiting up to `wait` seconds for something. */
  | { t: "read"; wait: number }
  /** Off the floor now. */
  | { t: "leave" }
  /** The agent is gone for good: off the floor, its desk let go. */
  | { t: "forget" };

export type AgentAnswer =
  | { ok: true; seq?: number; messages?: ChatMessage[]; onFloor: boolean; desk: boolean }
  | { ok: false; code: "no_such_channel" | "empty" | "no_floor" };
