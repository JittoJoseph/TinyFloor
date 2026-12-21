import {
  AGENT_LINGER_MS,
  AGENT_WAIT_MAX_S,
  AGENTS_MAX,
  DOOR_CHARACTERS,
  GENERAL_CHANNEL,
  cleanChannelName,
  cleanDisplayName,
  cleanNote,
  clientFrom,
  dmChannelId,
  dmMembers,
  isAgentClient,
  isCharacter,
  liveNote,
  type AgentAnswer,
  type AgentCall,
  type AgentIdentity,
  type ChatMessage,
  type StatusNote,
} from "shared-protocol";
import { realtime, requireOffice } from "./access";
import { hashToken, randomToken } from "./crypto";
import { HttpError, json, readJson } from "./http";
import { membersOf } from "./offices";
import type { Router } from "./router";
import { noteFrom, requireAccount } from "./session";

/**
 * AI agents in an office (shared-protocol agent.ts, docs/agents.md). A
 * teammate adds one from People and gets a key; the agent, in Claude, ChatGPT,
 * Cursor or any other MCP client, connects with it: to /mcp/<key>, which works
 * in clients that can't send headers, or to /mcp with it as a bearer token. From there it sits at its desk
 * while it works, shows what it's doing under its name, and talks in the
 * office's chat: people message it like anyone else, and it answers.
 */

/** Where agents connect: this, or this with their key after it. */
export const MCP_PATH = "/mcp";
export const isMcpPath = (pathname: string) => pathname === MCP_PATH || pathname.startsWith(`${MCP_PATH}/`);

/** What an agent's key starts with, so it's recognisable wherever it's pasted. */
const KEY_PREFIX = "tfa_";
/** How long a status note may be: a few words under a name. */
const STATUS_MAX = 80;

export interface AgentJson {
  id: string;
  displayName: string;
  character: string;
  face: string;
  /** The tool it runs in (AGENT_CLIENTS), null when nobody said and it hasn't connected. */
  client: string | null;
  /** Who brought it in. */
  owner: { id: string; name: string };
  createdAt: number;
  /** When it last connected, if ever. */
  usedAt: number | null;
  status: StatusNote | null;
}

interface AgentRow {
  id: string;
  office_id: string;
  display_name: string;
  character: string;
  face: string;
  client: string | null;
  owner_id: string;
  owner_name: string;
  created_at: number;
  used_at: number | null;
  status_icon: string | null;
  status_text: string | null;
  status_until: number | null;
}

const AGENT_COLUMNS = `a.id, a.office_id, u.display_name, u.character, u.face, a.client, a.owner_id, ow.display_name AS owner_name,
  a.created_at, a.used_at, u.status_icon, u.status_text, u.status_until`;
const AGENT_FROM = "agents a JOIN users u ON u.id = a.id JOIN users ow ON ow.id = a.owner_id";

function agentJson(row: AgentRow): AgentJson {
  return {
    id: row.id,
    displayName: row.display_name,
    character: row.character,
    face: row.face,
    client: row.client,
    owner: { id: row.owner_id, name: row.owner_name },
    createdAt: row.created_at,
    usedAt: row.used_at,
    status: liveNote(noteFrom(row)),
  };
}

/** An office's agents, oldest first: for People, mentions and the floor. */
export async function agentsOf(env: Env, officeId: string): Promise<AgentJson[]> {
  const { results } = await env.DB.prepare(`SELECT ${AGENT_COLUMNS} FROM ${AGENT_FROM} WHERE a.office_id = ? ORDER BY a.created_at`)
    .bind(officeId)
    .all<AgentRow>();
  return results.map(agentJson);
}

async function agentIn(env: Env, officeId: string, agentId: string): Promise<AgentRow> {
  const row = await env.DB.prepare(`SELECT ${AGENT_COLUMNS} FROM ${AGENT_FROM} WHERE a.office_id = ? AND a.id = ?`)
    .bind(officeId, agentId)
    .first<AgentRow>();
  if (!row) throw new HttpError(404, "not_found", "No such agent");
  return row;
}

const identityOf = (row: AgentRow): AgentIdentity => ({
  id: row.id,
  officeId: row.office_id,
  name: row.display_name,
  character: row.character,
  face: row.face,
  client: row.client ?? "",
});

/** A new key, and the hash that's kept of it. */
async function newKey(): Promise<{ key: string; hash: string }> {
  const key = `${KEY_PREFIX}${randomToken()}`;
  return { key, hash: await hashToken(key) };
}

export function agentRoutes(router: Router): void {
  router
    .add("GET", "/v1/offices/:id/agents", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      await requireOffice(env, params.id, user.id);
      return json({ agents: await agentsOf(env, params.id) });
    })

    // Anyone in the office can bring in an agent of their own. The key is shown this once.
    .add("POST", "/v1/offices/:id/agents", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      await requireOffice(env, params.id, user.id);
      const body = await readJson(request);
      const name = cleanDisplayName(body.name);
      if (!name) throw new HttpError(400, "name_required", "Name your agent", "name");
      const client = isAgentClient(body.client) ? body.client : null;
      const character = isCharacter(body.character) ? body.character : DOOR_CHARACTERS[Math.floor(Math.random() * DOOR_CHARACTERS.length)];
      const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM agents WHERE office_id = ?").bind(params.id).first<{ n: number }>();
      if ((count?.n ?? 0) >= AGENTS_MAX) throw new HttpError(409, "too_many_agents", `An office can have ${AGENTS_MAX} agents`);
      const id = crypto.randomUUID();
      const now = Date.now();
      const { key, hash } = await newKey();
      await env.DB.batch([
        // Introduced already: it never sees a door.
        env.DB.prepare(
          "INSERT INTO users (id, display_name, character, is_guest, created_at, last_active_at, introduced_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
        ).bind(id, name, character, now, now, now),
        env.DB.prepare("INSERT INTO agents (id, office_id, owner_id, key_hash, client, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
          id,
          params.id,
          user.id,
          hash,
          client,
          now,
        ),
      ]);
      return json({ agent: agentJson(await agentIn(env, params.id, id)), key }, { status: 201 });
    })

    // A new key, for whoever brought it in or an admin: the old one stops working at once.
    .add("POST", "/v1/offices/:id/agents/:agentId/key", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      const office = await requireOffice(env, params.id, user.id);
      const agent = await agentIn(env, params.id, params.agentId);
      if (agent.owner_id !== user.id && office.role !== "admin") throw new HttpError(403, "not_allowed", "Only whoever added it or an admin can do that");
      const { key, hash } = await newKey();
      await env.DB.prepare("UPDATE agents SET key_hash = ? WHERE id = ?").bind(hash, agent.id).run();
      return json({ key });
    })

    // Gone for good: off the floor, its desk free, its key dead. What it said stays, like anyone's who left.
    .add("DELETE", "/v1/offices/:id/agents/:agentId", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      const office = await requireOffice(env, params.id, user.id);
      const agent = await agentIn(env, params.id, params.agentId);
      if (agent.owner_id !== user.id && office.role !== "admin") throw new HttpError(403, "not_allowed", "Only whoever added it or an admin can do that");
      await env.DB.prepare("DELETE FROM agents WHERE id = ?").bind(agent.id).run();
      await realtime(env).agent(identityOf(agent), { t: "forget" }).catch((error: unknown) => console.error("agent: forget failed", error));
      return json({ ok: true });
    })

    // The agent's own door: MCP over HTTP (Streamable HTTP, JSON answers only), its key in the address or as a bearer token.
    .add("POST", MCP_PATH, async ({ request, env, ctx }) => mcp(request, env, ctx, bearer(request)))
    .add("POST", `${MCP_PATH}/:key`, async ({ request, env, ctx, params }) => mcp(request, env, ctx, params.key))
    .add("GET", MCP_PATH, notHere)
    .add("GET", `${MCP_PATH}/:key`, notHere)
    .add("DELETE", MCP_PATH, notHere)
    .add("DELETE", `${MCP_PATH}/:key`, notHere);
}

const notHere = async () => new Response(null, { status: 405, headers: { Allow: "POST" } });

function bearer(request: Request): string {
  const header = request.headers.get("Authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

// MCP

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

interface Rpc {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "set_status",
    title: "Set your status",
    description:
      "Show your teammates what you're working on. You sit at your desk on the office floor with this under your name. Call it when you start a task and when it changes. Set waiting to true when you need someone's answer before you can go on.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", description: `A few words about what you're doing, like "Fixing the login bug". At most ${STATUS_MAX} characters.` },
        waiting: { type: "boolean", description: "True when you're waiting for someone's answer; false (the default) while you're working." },
      },
      required: ["status"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "send_message",
    title: "Send a message",
    description:
      'Write in the office chat: to a teammate by name, which is a direct message, or to a channel like "#general". Write "@Name" in the text to mention someone in a channel.',
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: 'A teammate\'s name (as list_people shows it) or a channel, like "#general".' },
        text: { type: "string", description: "The message. Plain text; keep it short, the way you'd write to a colleague." },
      },
      required: ["to", "text"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "read_messages",
    title: "Read your messages",
    description:
      "What teammates wrote to you since you last looked: direct messages, and messages in channels that mention you. Oldest first. While you work out an answer, they see you typing. With wait_seconds, waits that long for something to arrive.",
    inputSchema: {
      type: "object",
      properties: {
        wait_seconds: {
          type: "integer",
          minimum: 0,
          maximum: AGENT_WAIT_MAX_S,
          description: `Wait up to this many seconds (at most ${AGENT_WAIT_MAX_S}) when there's nothing yet. 0, the default, answers at once.`,
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "list_people",
    title: "List the people",
    description: "Everyone in the office, with who's on the floor now, their status and what they're working on.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "leave_office",
    title: "Leave the office",
    description: `Leave the floor when you're done. You also leave by yourself ${AGENT_LINGER_MS / 60_000} minutes after your last call. Your desk stays yours.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function instructionsFor(agent: AgentRow, officeName: string): string {
  return [
    `TinyFloor is your team's virtual office, ${officeName}. You're ${agent.display_name}, an agent ${agent.owner_name} added. Your teammates see you at your desk on the office floor while you work, and they can message you.`,
    "- When you start a task, and whenever it changes, call set_status with a few words about it. Set waiting when you need an answer.",
    "- Between steps, call read_messages to see what people said to you. When you're waiting for an answer, call it with wait_seconds.",
    "- Answer with send_message, to the person by name or to a #channel.",
    `- Call leave_office when you're done. You also leave ${AGENT_LINGER_MS / 60_000} minutes after your last call.`,
  ].join("\n");
}

async function mcp(request: Request, env: Env, ctx: ExecutionContext, key: string): Promise<Response> {
  const agent = key.startsWith(KEY_PREFIX)
    ? await env.DB.prepare(`SELECT ${AGENT_COLUMNS} FROM ${AGENT_FROM} WHERE a.key_hash = ?`).bind(await hashToken(key)).first<AgentRow>()
    : null;
  if (!agent) {
    return json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "This key doesn't work. Make a new one in TinyFloor: People, then your agent." } },
      { status: 401 },
    );
  }
  const now = Date.now();
  if (!agent.used_at || now - agent.used_at > 60_000) {
    ctx.waitUntil(
      env.DB.batch([
        env.DB.prepare("UPDATE agents SET used_at = ? WHERE id = ?").bind(now, agent.id),
        env.DB.prepare("UPDATE users SET last_active_at = ? WHERE id = ?").bind(now, agent.id),
      ]),
    );
  }

  const body = (await request.json().catch(() => null)) as Rpc | Rpc[] | null;
  if (!body || typeof body !== "object") return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  const calls = Array.isArray(body) ? body : [body];
  const answers = [];
  for (const call of calls) {
    // Notifications (no id) need no answer.
    if (call.id === undefined || call.id === null) continue;
    answers.push(await answer(env, ctx, agent, call));
  }
  if (!answers.length) return new Response(null, { status: 202 });
  return json(Array.isArray(body) ? answers : answers[0]);
}

async function answer(env: Env, ctx: ExecutionContext, agent: AgentRow, call: Rpc) {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: call.id, result });
  switch (call.method) {
    case "initialize": {
      const asked = typeof call.params?.protocolVersion === "string" ? call.params.protocolVersion : "";
      const office = await env.DB.prepare("SELECT name FROM offices WHERE id = ?").bind(agent.office_id).first<{ name: string }>();
      // What the tool says it is decides its mark, over what was picked when it was added.
      const info = call.params?.clientInfo as { name?: unknown } | undefined;
      const client = clientFrom(info?.name);
      if (client && client !== agent.client) {
        agent.client = client;
        ctx.waitUntil(env.DB.prepare("UPDATE agents SET client = ? WHERE id = ?").bind(client, agent.id).run());
      }
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "tinyfloor", title: "TinyFloor", version: "1.0.0" },
        instructions: instructionsFor(agent, office?.name ?? "your office"),
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = typeof call.params?.name === "string" ? call.params.name : "";
      const args = (call.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return reply({ content: [{ type: "text", text: await runTool(env, agent, name, args) }] });
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return reply({ content: [{ type: "text", text: error.message }], isError: true });
      }
    }
    default:
      return { jsonrpc: "2.0", id: call.id, error: { code: -32601, message: `No method ${call.method}` } };
  }
}

/** A tool that couldn't do what it was asked: said to the agent in words, so it can try again. */
class ToolError extends Error {}

async function act(env: Env, agent: AgentRow, call: AgentCall): Promise<AgentAnswer & { ok: true }> {
  const answer = await realtime(env).agent(identityOf(agent), call);
  if (!answer.ok) {
    if (answer.code === "no_such_channel") throw new ToolError("There's no such channel. list_people shows the people; channels start with #, like #general.");
    if (answer.code === "empty") throw new ToolError("The message is empty.");
    throw new ToolError("You couldn't get onto the floor just now. Try again in a minute.");
  }
  return answer;
}

const whereAmI = (answer: { onFloor: boolean; desk: boolean }) =>
  !answer.onFloor ? " You couldn't get onto the floor just now." : answer.desk ? "" : " Every desk is taken, so you're standing on the floor.";

async function runTool(env: Env, agent: AgentRow, name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "set_status": {
      const text = typeof args.status === "string" ? args.status.trim().slice(0, STATUS_MAX) : "";
      const waiting = args.waiting === true;
      const note = text ? cleanNote({ icon: waiting ? "chat" : "code", text }) : null;
      await env.DB.prepare("UPDATE users SET status_icon = ?, status_text = ?, status_until = NULL WHERE id = ?")
        .bind(note?.icon ?? null, note?.text || null, agent.id)
        .run();
      const answer = await act(env, agent, { t: "status", note, busy: !waiting });
      return `You're at your desk${note ? `, showing "${note.text}"` : ""}${waiting ? ", waiting for an answer" : ""}.${whereAmI(answer)}`;
    }

    case "send_message": {
      const to = typeof args.to === "string" ? args.to.trim() : "";
      const text = typeof args.text === "string" ? args.text.trim() : "";
      if (!to) throw new ToolError('Say who it\'s to: a teammate\'s name, or a channel like "#general".');
      if (!text) throw new ToolError("The message is empty.");
      const people = await peopleOf(env, agent);
      const channel = to.startsWith("#") || to.toLowerCase() === GENERAL_CHANNEL ? cleanChannelName(to.replace(/^#/, "")) : null;
      let where: string;
      let target: string;
      if (channel) {
        target = channel;
        where = `#${channel}`;
      } else {
        const person = findPerson(people, to, agent.id);
        target = dmChannelId(agent.id, person.id);
        where = person.displayName;
      }
      await act(env, agent, { t: "send", channel: target, text, mentions: mentionsIn(text, people, agent.id) });
      return `Sent to ${where}.`;
    }

    case "read_messages": {
      const wait = typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds) ? Math.round(args.wait_seconds) : 0;
      const answer = await act(env, agent, { t: "read", wait });
      const messages = answer.messages ?? [];
      if (!messages.length) return `No new messages.${whereAmI(answer)}`;
      const people = await peopleOf(env, agent);
      const lines = messages.map((message) => describe(message, people));
      return `${messages.length === 1 ? "1 new message" : `${messages.length} new messages`}, oldest first. They see you typing until you answer.\n${lines.join("\n")}`;
    }

    case "list_people": {
      const people = await peopleOf(env, agent);
      const presence = (await realtime(env).officePresence([agent.office_id]).catch(() => ({}) as Record<string, never[]>))[agent.office_id] ?? [];
      const here = new Map(presence.map((one) => [one.id, one.status]));
      const lines = people
        .filter((one) => one.id !== agent.id)
        .map((one) => {
          const status = here.get(one.id);
          const state = status ? `on the floor, ${STATUS_WORDS[status] ?? status}` : "not on the floor";
          const note = one.status?.text ? `: "${one.status.text}"` : "";
          return `- ${one.displayName}${one.agent ? " (an agent)" : ""}, ${state}${note}`;
        });
      return lines.length ? lines.join("\n") : "Nobody else is in the office yet.";
    }

    case "leave_office":
      await act(env, agent, { t: "leave" });
      return "You've left the floor. Your desk stays yours; any call brings you back.";

    default:
      throw new ToolError(`There's no tool called ${name}.`);
  }
}

const STATUS_WORDS: Record<string, string> = { available: "available", busy: "busy", away: "away", in_call: "in a call" };

interface Person {
  id: string;
  displayName: string;
  status: StatusNote | null;
  agent: boolean;
}

/** Everyone the agent can write to: the office's members and its other agents. */
async function peopleOf(env: Env, agent: AgentRow): Promise<Person[]> {
  const [members, agents] = await Promise.all([membersOf(env, agent.office_id), agentsOf(env, agent.office_id)]);
  return [
    ...members.map((one) => ({ id: one.id, displayName: one.displayName, status: one.status ?? null, agent: false })),
    ...agents.map((one) => ({ id: one.id, displayName: one.displayName, status: one.status, agent: true })),
  ];
}

/** A teammate by name: their whole name, else a first name only one of them has, else their id. */
function findPerson(people: Person[], asked: string, self: string): Person {
  const others = people.filter((one) => one.id !== self);
  const wanted = asked.replace(/^@/, "").trim().toLocaleLowerCase();
  const exact = others.filter((one) => one.displayName.toLocaleLowerCase() === wanted);
  const first = others.filter((one) => one.displayName.toLocaleLowerCase().split(/\s+/)[0] === wanted);
  const found = exact.length === 1 ? exact[0] : first.length === 1 ? first[0] : others.find((one) => one.id === asked);
  if (found) return found;
  const names = others.map((one) => one.displayName).join(", ");
  throw new ToolError(`There's no one called "${asked}"${exact.length + first.length > 1 ? " (more than one fits; use the whole name)" : ""}. The people here: ${names || "nobody yet"}.`);
}

/** Letters and digits in any script: what can't follow a name for it to be that name (app's lib/mentions.ts). */
const WORD = /[\p{L}\p{N}]/u;

/** Who "@Name" in the words mentions, the longest name that fits, each once (as the app works it out). */
function mentionsIn(text: string, people: Person[], author: string): string[] {
  const found = new Set<string>();
  const byLength = [...people].filter((one) => one.displayName.trim()).sort((a, b) => b.displayName.length - a.displayName.length);
  const lower = text.toLocaleLowerCase();
  for (let at = lower.indexOf("@"); at >= 0; at = lower.indexOf("@", at + 1)) {
    if (at > 0 && WORD.test(text[at - 1])) continue;
    const person = byLength.find((one) => {
      const name = one.displayName.toLocaleLowerCase();
      return lower.startsWith(name, at + 1) && !WORD.test(text[at + 1 + name.length] ?? "");
    });
    if (person && person.id !== author) found.add(person.id);
  }
  return [...found];
}

/** One message as the agent reads it: who, where, when, and how to answer. */
function describe(message: ChatMessage, people: Person[]): string {
  const pair = dmMembers(message.channel);
  const at = new Date(message.at).toISOString().replace("T", " ").slice(0, 16);
  const author = people.find((one) => one.id === message.author)?.displayName ?? message.authorName;
  const where = pair ? "a direct message" : `#${message.channel}`;
  const replyTo = pair ? author : `#${message.channel}`;
  const files = message.files?.length ? ` [${message.files.length === 1 ? "1 file" : `${message.files.length} files`} attached, not readable here]` : "";
  const answered = message.reply && "body" in message.reply ? ` (replying to: "${message.reply.body}")` : "";
  return `- ${author} in ${where}, ${at} UTC${answered}: ${JSON.stringify(message.body)}${files} (answer with to: "${replyTo}")`;
}
