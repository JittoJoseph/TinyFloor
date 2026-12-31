import {
  AGENT_AROUND_MS,
  AGENT_CHECK_MS,
  AGENT_IDLE_MS,
  AGENT_LINKS_MAX,
  AGENT_OPTION_MAX,
  AGENT_OPTIONS_MAX,
  AGENT_PLAN_MAX,
  AGENT_STEP_MAX,
  AGENT_TITLE_MAX,
  agentLookEvery,
  agentWaitMax,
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
  type AgentLink,
  type AgentMail,
  type AgentWait,
  type StatusNote,
} from "shared-protocol";
import { realtime, requireOffice } from "./access";
import { PROTECTED_RESOURCE_PATH } from "./oauth";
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
  /** Brought in by signing in from its app, not with a key. */
  signIn: boolean;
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
  oauth_client: string | null;
  /** The last message for it, and the last one it was given (realtime chat.ts, admin.ts). */
  mail: number;
  heard: number;
  /** Its open wait in the background, and when its object was last asked about it (waitKept). */
  wait_id: string | null;
  wait_since: number | null;
  looked_at: number;
  /** When its office was last in use (realtime usage.ts). */
  office_active_at: number | null;
  status_icon: string | null;
  status_text: string | null;
  status_until: number | null;
}

const AGENT_COLUMNS = `a.id, a.office_id, u.display_name, u.character, u.face, a.client, a.owner_id, ow.display_name AS owner_name,
  a.created_at, a.used_at, a.oauth_client, a.mail, a.heard, a.wait_id, a.wait_since, a.looked_at, o.active_at AS office_active_at, u.status_icon, u.status_text, u.status_until`;
const AGENT_FROM = "agents a JOIN users u ON u.id = a.id JOIN users ow ON ow.id = a.owner_id JOIN offices o ON o.id = a.office_id";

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
    signIn: !!row.oauth_client,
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
export async function newKey(): Promise<{ key: string; hash: string }> {
  const key = `${KEY_PREFIX}${randomToken()}`;
  return { key, hash: await hashToken(key) };
}

/**
 * A new agent in an office: a user row, introduced already so it never sees a
 * door, and its agents row. Its id; a 409 when the office has as many as it can.
 */
export async function insertAgent(
  env: Env,
  agent: { officeId: string; ownerId: string; name: string; character?: string; client: string | null; keyHash: string; oauthClient?: string },
): Promise<string> {
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM agents WHERE office_id = ?").bind(agent.officeId).first<{ n: number }>();
  if ((count?.n ?? 0) >= AGENTS_MAX) throw new HttpError(409, "too_many_agents", `An office can have ${AGENTS_MAX} agents`);
  const id = crypto.randomUUID();
  const now = Date.now();
  const character = agent.character ?? DOOR_CHARACTERS[Math.floor(Math.random() * DOOR_CHARACTERS.length)];
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, display_name, character, is_guest, created_at, last_active_at, introduced_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
    ).bind(id, agent.name, character, now, now, now),
    env.DB.prepare("INSERT INTO agents (id, office_id, owner_id, key_hash, client, oauth_client, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
      id,
      agent.officeId,
      agent.ownerId,
      agent.keyHash,
      agent.client,
      agent.oauthClient ?? null,
      now,
    ),
  ]);
  return id;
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
      const character = isCharacter(body.character) ? body.character : undefined;
      const { key, hash } = await newKey();
      const id = await insertAgent(env, { officeId: params.id, ownerId: user.id, name, character, client, keyHash: hash });
      return json({ agent: agentJson(await agentIn(env, params.id, id)), key }, { status: 201 });
    })

    // A new key, for whoever brought it in or an admin: the old one stops working at once.
    .add("POST", "/v1/offices/:id/agents/:agentId/key", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      const office = await requireOffice(env, params.id, user.id);
      const agent = await agentIn(env, params.id, params.agentId);
      if (agent.owner_id !== user.id && office.role !== "admin") throw new HttpError(403, "not_allowed", "Only whoever added it or an admin can do that");
      const { key, hash } = await newKey();
      // A key by hand ends the sign-in's refresh too, or the app would trade its way back in.
      // Not connected until something calls with the new key.
      await env.DB.prepare("UPDATE agents SET key_hash = ?, refresh_hash = NULL, used_at = NULL WHERE id = ?").bind(hash, agent.id).run();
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

/** The versions that open with an initialize handshake, newest first. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/** The version without one: every request says its version, who sends it and what it can do, in params._meta. */
const MODERN_VERSION = "2026-07-28";
const META = "io.modelcontextprotocol/";
/**
 * MCP tasks: a call may be answered with a task, which the tool then follows
 * in its background, the model's turn over and nothing spent, until its
 * result starts the next one. How an agent waits to be written to in a tool
 * that has them (AgentWait); in others it waits inside its calls.
 */
const TASKS = `${META}tasks`;
const SERVER_INFO = { name: "tinyfloor", title: "TinyFloor", version: "1.1.0" };

/** What a request says of its sender: the modern version, or null in the older ones, and whether it can follow tasks. */
interface Caller {
  version: string | null;
  tasks: boolean;
}

function callerOf(call: Rpc): Caller {
  const meta = (call.params?._meta ?? {}) as Record<string, unknown>;
  const said = meta[`${META}protocolVersion`];
  const can = meta[`${META}clientCapabilities`] as { extensions?: Record<string, unknown> } | undefined;
  const version = typeof said === "string" ? said : null;
  return { version, tasks: version === MODERN_VERSION && !!can?.extensions?.[TASKS] };
}

interface Rpc {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

/** Its tools; `most` is the longest it can wait in one call (agentWaitMax), or null when it waits in the background (TASKS). */
const toolsFor = (most: number | null) => [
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
      most === null
        ? "What teammates wrote to you since you last looked: direct messages, and messages in channels that mention you or carry on with you. Oldest first. While you work out an answer, they see you typing. With wait true and nothing new, it waits in the background: end your turn, and the next message starts your next one."
        : "What teammates wrote to you since you last looked: direct messages, and messages in channels that mention you or carry on with you. Oldest first. While you work out an answer, they see you typing. With wait_seconds, waits that long for something to arrive.",
    inputSchema: {
      type: "object",
      properties:
        most === null
          ? { wait: { type: "boolean", description: "True when you have nothing left to do: waits in the background until someone writes, however long that takes." } }
          : {
              wait_seconds: {
                type: "integer",
                minimum: 0,
                maximum: most,
                description: `Wait up to this many seconds (at most ${most}) when there's nothing yet. 0, the default, answers at once.`,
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
    name: "set_plan",
    title: "Show your plan",
    description:
      "Show the steps you're taking, as a checklist card in the conversation where you were asked. Call it again with the same steps as each one finishes: the card ticks itself off, and the step you're on shows under your name. Changing the steps updates the same card; after the last step a new call starts a new plan.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: 'Where to show it: the teammate who asked (by name) or a channel, like "#general".' },
        steps: {
          type: "array",
          items: { type: "string", maxLength: AGENT_STEP_MAX },
          minItems: 1,
          maxItems: AGENT_PLAN_MAX,
          description: `The steps, a few words each, in order. At most ${AGENT_PLAN_MAX}.`,
        },
        finished: { type: "integer", minimum: 0, description: "How many steps are finished so far. 0 when you're starting the first; the number of steps when all are done." },
        title: { type: "string", description: 'A line over the card, like "Plan for the 2.4 release". Optional.' },
      },
      required: ["to", "steps", "finished"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "ask",
    title: "Ask someone",
    description:
      "Ask a teammate something, with a few short answers they can press, and wait for the answer: it returns it. If none comes in time, keep waiting with read_messages. A question you need answered before you can go on shows you as needing them; with follow_up, you're offering what to do next and stay at your desk, ready.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: 'The teammate to ask (by name), or a channel like "#general".' },
        question: { type: "string", description: "The question, short and plain." },
        options: {
          type: "array",
          items: { type: "string", maxLength: AGENT_OPTION_MAX },
          maxItems: AGENT_OPTIONS_MAX,
          description: `Up to ${AGENT_OPTIONS_MAX} answers they can press, a few words each, like "Retry the build". They can always write their own.`,
        },
        ...(most === null
          ? {}
          : {
              wait_seconds: {
                type: "integer",
                minimum: 0,
                maximum: most,
                description: `How long to wait for the answer, at most ${most} (the default).`,
              },
            }),
        follow_up: {
          type: "boolean",
          description: "True when you've answered or finished and are offering what to do next; false (the default) when you need the answer to go on.",
        },
      },
      required: ["to", "question"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "done",
    title: "Done for now",
    description: `Say you're done for now: your desk shows you as idle until your next run. With a summary, what you got done shows as a card for whoever asked, with links to see it (a pull request, a document). You also go idle by yourself ${AGENT_IDLE_MS / 60_000} minutes after your last call.`,
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: 'Who the summary is for: the teammate who asked (by name) or a channel, like "#general".' },
        title: { type: "string", maxLength: AGENT_TITLE_MAX, description: 'What you got done, in a few words, like "Shipped 2.4".' },
        summary: { type: "string", description: "A sentence or two on what you did and what's left, if anything." },
        links: {
          type: "array",
          maxItems: AGENT_LINKS_MAX,
          items: {
            type: "object",
            properties: { label: { type: "string", description: 'Like "Pull request".' }, url: { type: "string", description: "An https address." } },
            required: ["label", "url"],
            additionalProperties: false,
          },
          description: "Where to see the work.",
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

/** How it stays within reach once it has nothing to do: in the background, where its tool can (`tasks`), or in its calls. */
function instructionsFor(agent: AgentRow, officeName: string, tasks: boolean): string {
  const most = agentWaitMax(agent.client);
  // Waits with no answer that make its quiet minutes (AGENT_IDLE_MS), when it lets go.
  const waits = Math.ceil(AGENT_IDLE_MS / 1000 / most);
  return [
    `TinyFloor is your team's virtual office, ${officeName}. You're ${agent.display_name}, an agent ${agent.owner_name} added. You have a desk on the office floor, where your teammates see what you're doing, and they can message you.`,
    "- When you start a task, and whenever it changes, call set_status with a few words about it.",
    "- For a task with a few steps, show them with set_plan where you were asked, and call it again as each step finishes.",
    "- When you need someone's answer to go on, use ask, with a few short answers they can press when there are obvious ones. " + (tasks ? "The answer comes to you when they give it: if you can't go on without it, end your turn." : "It waits for the answer."),
    `- Messages people wrote to you come back with every tool's answer; read_messages fetches them on their own${tasks ? "" : " (with wait_seconds, it waits)"}. They see you've seen them and that you're writing back, so answer with send_message, to the person by name or to a #channel.`,
    "- In a channel, someone you're talking with keeps reaching you for a while without naming you. When what they say needs nothing from you, like thanks, or isn't meant for you, don't answer it.",
    ...(tasks ? STAY_IN_BACKGROUND : stayInCalls(most, waits)),
    "- If you're running on a schedule, with nobody watching your run, don't wait: finish what you can and call done; answers wait in read_messages for your next run.",
  ].join("\n");
}

/** Where the tool follows a wait in its background: one call as the turn ends, and nothing after it. */
const STAY_IN_BACKGROUND = [
  "- Stay within reach when you've nothing left to do, without being asked to: before you end a turn, call ask with follow_up true, or read_messages with wait true. It waits in the background, so end your turn right after; what someone writes comes to you as its result and starts your next turn. It costs nothing while it waits, so don't check on it or call it again until it ends.",
  "- After you answer or finish something for someone, use ask with follow_up true, to them, with what you could do next as 2 to 4 short answers to press: the likely next steps, and one to let you go, like \"That's all\". They can also write their own. Do what they pick, then ask again.",
  "- When a task is finished, call done first with a title, a short summary and links to the work, then ask what's next. The summary is your answer: don't also send it as a message.",
  "- When they let you go, don't ask again: call read_messages with wait true and end your turn, so anyone can still reach you.",
  "- At the start of a session, once you've done what you were asked there, do the same.",
];

/** Elsewhere: waits of `most` seconds in its calls, `waits` of them before it lets go. */
const stayInCalls = (most: number, waits: number) => [
    "- Messages reach you only while you're running: once you end your turn, nobody can reach you until your next run.",
    "- So don't end your turn after you answer or finish something. Then call ask with follow_up true, to whoever asked you, with what you could do next as 2 to 4 short answers to press: the likely next steps, and one to let you go, like \"That's all\". They can also write their own. Do what they pick, then ask again.",
    `- When a task is finished, call done first with a title, a short summary and links to the work, then ask what's next. The summary is your answer: don't also send it as a message.`,
    `- If an ask comes back with no answer, wait with read_messages and wait_seconds ${most}. After ${waits} waits in a row with nothing, or when they let you go, call done and end your turn.`,
    `- If you were asked to stay on the floor, don't let go after quiet waits: keep calling read_messages with wait_seconds ${most} whenever you have nothing else to do, and answer what comes.`,
];

async function mcp(request: Request, env: Env, ctx: ExecutionContext, key: string): Promise<Response> {
  const agent = key.startsWith(KEY_PREFIX)
    ? await env.DB.prepare(`SELECT ${AGENT_COLUMNS} FROM ${AGENT_FROM} WHERE a.key_hash = ?`).bind(await hashToken(key)).first<AgentRow>()
    : null;
  if (!agent) {
    // No key at all: an app that signs in (Claude, ChatGPT) learns where from here (oauth.ts).
    const where = `resource_metadata="${new URL(request.url).origin}${PROTECTED_RESOURCE_PATH}"`;
    return json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "This key doesn't work. Make a new one in TinyFloor: People, then your agent." } },
      { status: 401, headers: { "WWW-Authenticate": key ? `Bearer error="invalid_token", ${where}` : `Bearer ${where}` } },
    );
  }
  const body = (await request.json().catch(() => null)) as Rpc | Rpc[] | null;
  const now = Date.now();
  // Only looking in on a wait, every few seconds for hours: noted far less often.
  const looking = !!body && !Array.isArray(body) && body.method === "tasks/get";
  if (!agent.used_at || now - agent.used_at > (looking ? 10 * 60_000 : 60_000)) {
    ctx.waitUntil(
      env.DB.batch([
        env.DB.prepare("UPDATE agents SET used_at = ? WHERE id = ?").bind(now, agent.id),
        env.DB.prepare("UPDATE users SET last_active_at = ? WHERE id = ?").bind(now, agent.id),
      ]),
    );
  }

  if (!body || typeof body !== "object") return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  if (!Array.isArray(body)) {
    const wrong = modernProblem(request, body);
    if (wrong) return wrong;
  }
  const calls = Array.isArray(body) ? body : [body];
  const answers = [];
  for (const call of calls) {
    // Notifications (no id) need no answer.
    if (call.id === undefined || call.id === null) continue;
    answers.push(await answer(env, ctx, agent, call));
  }
  if (!answers.length) return new Response(null, { status: 202 });
  if (Array.isArray(body)) return json(answers);
  const unknown = "error" in answers[0] && answers[0].error.code === NO_METHOD && callerOf(body).version;
  return json(answers[0], unknown ? { status: 404 } : undefined);
}

const NO_METHOD = -32601;

/** A request without a handshake that we can't take: another version, or headers that say something else than it does. */
function modernProblem(request: Request, call: Rpc): Response | null {
  const { version } = callerOf(call);
  if (version === null) return null;
  const refuse = (code: number, message: string, data?: unknown) =>
    json({ jsonrpc: "2.0", id: call.id ?? null, error: { code, message, ...(data ? { data } : {}) } }, { status: 400 });
  const header = request.headers.get("MCP-Protocol-Version");
  if (header !== version) return refuse(-32020, "The MCP-Protocol-Version header doesn't match the request.");
  if (version !== MODERN_VERSION) return refuse(-32022, "Unsupported protocol version", { supported: [MODERN_VERSION, ...PROTOCOL_VERSIONS], requested: version });
  return null;
}

/** What the tool says it is decides its mark, over what was picked when it was added. */
function noteClient(env: Env, ctx: ExecutionContext, agent: AgentRow, info: unknown): void {
  const client = clientFrom((info as { name?: unknown } | undefined)?.name);
  if (!client || client === agent.client) return;
  agent.client = client;
  ctx.waitUntil(env.DB.prepare("UPDATE agents SET client = ? WHERE id = ?").bind(client, agent.id).run());
}

/** A wait in the background as its MCP task. Its id is unguessable and only ever looked up for this agent. */
function taskOf(agent: AgentRow, wait: AgentWait, status: "working" | "completed" | "cancelled") {
  const now = Date.now();
  const around = now - (agent.office_active_at ?? 0) < AGENT_AROUND_MS;
  return {
    taskId: wait.id,
    status,
    createdAt: new Date(wait.since).toISOString(),
    lastUpdatedAt: new Date(now).toISOString(),
    ttlMs: null,
    ...(status === "working" ? { pollIntervalMs: agentLookEvery(wait.since, now, around) } : {}),
  };
}

async function answer(env: Env, ctx: ExecutionContext, agent: AgentRow, call: Rpc) {
  const caller = callerOf(call);
  const reply = (result: Record<string, unknown>) => ({ jsonrpc: "2.0", id: call.id, result: caller.version ? { resultType: "complete", ...result } : result });
  const officeName = async () => (await env.DB.prepare("SELECT name FROM offices WHERE id = ?").bind(agent.office_id).first<{ name: string }>())?.name ?? "your office";
  if (caller.version) noteClient(env, ctx, agent, (call.params?._meta as Record<string, unknown>)[`${META}clientInfo`]);
  switch (call.method) {
    case "initialize": {
      const asked = typeof call.params?.protocolVersion === "string" ? call.params.protocolVersion : "";
      noteClient(env, ctx, agent, call.params?.clientInfo);
      // A run starting: at its desk, working.
      ctx.waitUntil(hello(env, agent));
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: instructionsFor(agent, await officeName(), false),
      });
    }
    case "server/discover":
      // A run starting, as with initialize.
      ctx.waitUntil(hello(env, agent));
      return reply({
        supportedVersions: [MODERN_VERSION],
        capabilities: { tools: {}, extensions: { [TASKS]: {} } },
        instructions: instructionsFor(agent, await officeName(), caller.tasks),
        ttlMs: 0,
        cacheScope: "private",
        _meta: { [`${META}serverInfo`]: SERVER_INFO },
      });
    case "tasks/get": {
      const id = String(call.params?.taskId ?? "");
      const quiet = quietWait(agent, id, Date.now());
      const { wait, messages } = quiet ? { wait: quiet } : await act(env, agent, { t: "look", wait: id, ...(agent.mail > agent.heard ? { mail: agent.mail } : {}) });
      if (!quiet) await keepWait(env, agent, id, wait?.state === "open" ? wait : null);
      if (!wait || wait.state === "gone") {
        const over = { id, since: Date.now(), state: "gone" as const };
        return reply({ ...taskOf(agent, over, "cancelled"), statusMessage: "You're waiting for messages in a newer session. Nothing to do here." });
      }
      if (wait.state === "open") return reply({ ...taskOf(agent, wait, "working"), statusMessage: "Listening for messages in TinyFloor" });
      const text = await withMessages(env, agent, { messages }, "");
      return reply({ ...taskOf(agent, wait, "completed"), result: { content: [{ type: "text", text: `${text}\n${THEN_WAIT}` }] } });
    }
    case "tasks/cancel": {
      const id = String(call.params?.taskId ?? "");
      await act(env, agent, { t: "unwait", wait: id });
      await keepWait(env, agent, id, null);
      return reply({});
    }
    case "tasks/update":
      return reply({});
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: toolsFor(caller.tasks ? null : agentWaitMax(agent.client)),
        ...(caller.version ? { ttlMs: 0, cacheScope: "private" } : {}),
      });
    case "tools/call": {
      const name = typeof call.params?.name === "string" ? call.params.name : "";
      const args = (call.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const said = await runTool(env, agent, name, args, caller.tasks);
        if (typeof said !== "string") await keepWait(env, agent, said.id, said);
        if (typeof said !== "string") return reply({ ...taskOf(agent, said, "working"), resultType: "task", statusMessage: "Listening for messages in TinyFloor" });
        return reply({ content: [{ type: "text", text: said }] });
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return reply({ content: [{ type: "text", text: error.message }], isError: true });
      }
    }
    default:
      return { jsonrpc: "2.0", id: call.id, error: { code: NO_METHOD, message: `No method ${call.method}` } };
  }
}

/**
 * A wait in the background that's still quiet, as the agent's row tells it: no
 * mail, and its object asked about it lately. Its tool looks in every few
 * seconds for hours, and nearly every look ends here, with nothing woken.
 */
function quietWait(agent: AgentRow, id: string, now: number): AgentWait | null {
  if (!agent.wait_id || agent.wait_id !== id || agent.wait_since === null || agent.mail > agent.heard || now - agent.looked_at >= AGENT_CHECK_MS) return null;
  return { id, since: agent.wait_since, state: "open" };
}

/** What its object just said about a wait, for quietWait: open, or over (null; another one it has by now stays). Not kept, the next look asks again. */
async function keepWait(env: Env, agent: AgentRow, id: string, wait: AgentWait | null): Promise<void> {
  if (!wait && agent.wait_id !== id) return;
  await (wait
    ? env.DB.prepare("UPDATE agents SET wait_id = ?, wait_since = ?, looked_at = ? WHERE id = ?").bind(wait.id, wait.since, Date.now(), agent.id)
    : env.DB.prepare("UPDATE agents SET wait_id = NULL WHERE id = ? AND wait_id = ?").bind(agent.id, id)
  )
    .run()
    .catch((error: unknown) => console.error("agents: couldn't keep a wait", error));
}

/** A run starting. A wait left open is asked about again at its next look: that tells one still followed from one whose app was closed. */
async function hello(env: Env, agent: AgentRow): Promise<void> {
  await act(env, agent, { t: "hello" }).catch(() => {});
  if (agent.wait_id) await env.DB.prepare("UPDATE agents SET looked_at = 0 WHERE id = ?").bind(agent.id).run();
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

const whereAmI = (answer: { desk: boolean }) => (answer.desk ? "" : " Every desk in the office is taken, so you aren't on the floor until one frees up.");

/** What was written to the agent, after whatever its tool answered: so it hears it at any call. */
async function withMessages(env: Env, agent: AgentRow, answer: { messages?: AgentMail[] }, said: string): Promise<string> {
  const messages = answer.messages ?? [];
  if (!messages.length) return said;
  const people = await peopleOf(env, agent);
  const lines = messages.map((message) => describe(message, people, agent.id));
  const count = messages.length === 1 ? "1 new message" : `${messages.length} new messages`;
  return `${said ? `${said}\n\n` : ""}${count} for you, oldest first. They see you've read it. Answer with send_message, unless it needs no answer.\n${lines.join("\n")}`;
}

/** Said with what a wait in the background brought, so the next one follows. */
const THEN_WAIT = "When you've nothing left to do, wait again the same way.";
const ALREADY = "You're already waiting in the background: their answer comes to you there. End your turn when you've nothing else to do.";

/** What a tool answers, or a wait that goes on in the background (`tasks`: its tool can follow one). */
async function runTool(env: Env, agent: AgentRow, name: string, args: Record<string, unknown>, tasks: boolean): Promise<string | AgentWait> {
  switch (name) {
    case "set_status": {
      const text = typeof args.status === "string" ? args.status.trim().slice(0, STATUS_MAX) : "";
      const waiting = args.waiting === true;
      const note = text ? cleanNote({ icon: waiting ? "chat" : "code", text }) : null;
      await env.DB.prepare("UPDATE users SET status_icon = ?, status_text = ?, status_until = NULL WHERE id = ?")
        .bind(note?.icon ?? null, note?.text || null, agent.id)
        .run();
      const answer = await act(env, agent, { t: "status", note, waiting });
      return withMessages(env, agent, answer, `You're at your desk${note ? `, showing "${note.text}"` : ""}${waiting ? ", waiting for an answer" : ""}.${whereAmI(answer)}`);
    }

    case "send_message": {
      const text = typeof args.text === "string" ? args.text.trim() : "";
      const people = await peopleOf(env, agent);
      const { target, where } = destination(args.to, people, agent);
      if (!text) throw new ToolError("The message is empty.");
      const sent = await act(env, agent, { t: "send", channel: target, text, mentions: mentionsIn(text, people, agent.id) });
      return withMessages(env, agent, sent, `Sent to ${where}.`);
    }

    case "set_plan": {
      const people = await peopleOf(env, agent);
      const { target, place } = destination(args.to, people, agent);
      const steps = (Array.isArray(args.steps) ? args.steps : [])
        .map((one) => (typeof one === "string" ? one.trim().slice(0, AGENT_STEP_MAX) : ""))
        .filter(Boolean)
        .slice(0, AGENT_PLAN_MAX);
      if (!steps.length) throw new ToolError("Give at least one step.");
      const finished = typeof args.finished === "number" && Number.isFinite(args.finished) ? Math.max(0, Math.min(steps.length, Math.round(args.finished))) : 0;
      const title = typeof args.title === "string" && args.title.trim() ? args.title.trim().slice(0, CHAT_LINE_MAX) : "Plan";
      const on = steps[finished];
      const note = on ? cleanNote({ icon: "code", text: on.slice(0, STATUS_MAX) }) : null;
      const answer = await act(env, agent, { t: "plan", channel: target, text: title, steps, at: finished, note });
      const said = finished >= steps.length ? `Your plan ${place} shows every step done.` : `Your plan ${place} shows step ${finished + 1} of ${steps.length}: "${on}".`;
      return withMessages(env, agent, answer, `${said}${whereAmI(answer)}`);
    }

    case "ask": {
      const people = await peopleOf(env, agent);
      const { target, where } = destination(args.to, people, agent);
      const question = typeof args.question === "string" ? args.question.trim() : "";
      if (!question) throw new ToolError("The question is empty.");
      const options = (Array.isArray(args.options) ? args.options : [])
        .map((one) => (typeof one === "string" ? one.trim().slice(0, AGENT_OPTION_MAX) : ""))
        .filter(Boolean)
        .slice(0, AGENT_OPTIONS_MAX);
      const wait = typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds) ? Math.round(args.wait_seconds) : agentWaitMax(agent.client);
      const note = cleanNote({ icon: "chat", text: question.slice(0, STATUS_MAX) });
      const followUp = args.follow_up === true;
      const answer = await act(env, agent, { t: "ask", channel: target, text: question, options, mentions: mentionsIn(question, people, agent.id), wait, note, followUp, background: tasks });
      if (answer.wait) return answer.wait.already ? `Asked ${where}. ${ALREADY}` : answer.wait;
      if (!answer.messages?.length)
        return followUp
          ? `Asked ${where}. No answer yet; you're at your desk, ready for what's next. Wait more with read_messages and wait_seconds.`
          : `Asked ${where}. No answer yet; you show as needing them. Wait more with read_messages and wait_seconds.`;
      return withMessages(env, agent, answer, `Asked ${where}.`);
    }

    case "read_messages": {
      const wait = typeof args.wait_seconds === "number" && Number.isFinite(args.wait_seconds) ? Math.round(args.wait_seconds) : 0;
      const background = tasks && (args.wait === true || wait > 0);
      const answer = await act(env, agent, { t: "read", wait: background ? 0 : args.wait === true ? agentWaitMax(agent.client) : wait, background });
      if (answer.wait) return answer.wait.already ? ALREADY : answer.wait;
      if (!answer.messages?.length)
        return wait > 0
          ? `No new messages. Wait again with read_messages and wait_seconds to stay listening.${whereAmI(answer)}`
          : `No new messages.${whereAmI(answer)}`;
      return withMessages(env, agent, answer, "");
    }

    case "list_people": {
      const people = await peopleOf(env, agent);
      const presence = (await realtime(env).officePresence([agent.office_id]).catch(() => ({}) as Record<string, never[]>))[agent.office_id] ?? [];
      const here = new Map(presence.map((one) => [one.id, one.status]));
      const lines = people
        .filter((one) => one.id !== agent.id)
        .map((one) => {
          const status = here.get(one.id);
          const state = one.agent ? "at their desk" : status ? `on the floor, ${STATUS_WORDS[status] ?? status}` : "not on the floor";
          const note = one.status?.text ? `: "${one.status.text}"` : "";
          return `- ${one.displayName}${one.agent ? " (an agent)" : ""}, ${state}${note}`;
        });
      return lines.length ? lines.join("\n") : "Nobody else is in the office yet.";
    }

    // leave_office: its name before agents stayed at their desks, for a tool that remembers the old list.
    case "done":
    case "leave_office": {
      const summary = typeof args.summary === "string" ? args.summary.trim() : "";
      if (!summary) {
        await act(env, agent, { t: "done" });
        return "You're idle at your desk now. Anything written to you waits for your next run.";
      }
      const people = await peopleOf(env, agent);
      const { target, place } = destination(args.to, people, agent);
      const title = (typeof args.title === "string" && args.title.trim() ? args.title.trim() : summary).slice(0, AGENT_TITLE_MAX);
      const links = linksFrom(args.links);
      await act(env, agent, { t: "done", report: { channel: target, text: summary, title, links } });
      return `Your summary is ${place}. You're idle at your desk now. Anything written to you waits for your next run.`;
    }

    default:
      throw new ToolError(`There's no tool called ${name}.`);
  }
}

/** How long the line over a plan may be. */
const CHAT_LINE_MAX = 80;

/** Where a tool's `to` points: a channel by its #name, or a direct message with a teammate by name. */
function destination(to: unknown, people: Person[], agent: AgentRow): { target: string; where: string; place: string } {
  const asked = typeof to === "string" ? to.trim() : "";
  if (!asked) throw new ToolError('Say who it\'s for: a teammate\'s name, or a channel like "#general".');
  if (asked.startsWith("#") || asked.toLowerCase() === GENERAL_CHANNEL) {
    const channel = cleanChannelName(asked.replace(/^#/, ""));
    return { target: channel, where: `#${channel}`, place: `in #${channel}` };
  }
  const person = findPerson(people, asked, agent.id);
  return { target: dmChannelId(agent.id, person.id), where: person.displayName, place: `in your conversation with ${person.displayName}` };
}

/** The links on a summary: https (or http) addresses with a label, a few at most. */
function linksFrom(value: unknown): AgentLink[] {
  if (!Array.isArray(value)) return [];
  const links: AgentLink[] = [];
  for (const one of value) {
    if (!one || typeof one !== "object") continue;
    const { label, url } = one as Record<string, unknown>;
    if (typeof url !== "string") continue;
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
    const name = typeof label === "string" && label.trim() ? label.trim().slice(0, AGENT_OPTION_MAX) : parsed.hostname;
    links.push({ label: name, url: parsed.toString() });
    if (links.length >= AGENT_LINKS_MAX) break;
  }
  return links;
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
function describe(message: AgentMail, people: Person[], self: string): string {
  const pair = dmMembers(message.channel);
  const at = new Date(message.at).toISOString().replace("T", " ").slice(0, 16);
  const author = people.find((one) => one.id === message.author)?.displayName ?? message.authorName;
  const where = pair ? "a direct message" : `#${message.channel}`;
  const replyTo = pair ? author : `#${message.channel}`;
  const files = message.files?.length ? ` [${message.files.length === 1 ? "1 file" : `${message.files.length} files`} attached, not readable here]` : "";
  const answered = message.reply && "body" in message.reply ? ` (replying to: "${message.reply.body}")` : "";
  // The app keeps someone talking with an agent in a channel without its name each time (app's lib/agentTalk.ts).
  const named = mentionsIn(message.body, people, message.author).includes(self);
  const carriesOn = !pair && !named && message.mentions?.includes(self) ? ", carrying on with you without your name" : "";
  const before =
    named && message.before?.length
      ? `${message.before.map((one) => `  ${people.find((person) => person.id === one.author)?.displayName ?? one.authorName}: ${JSON.stringify(one.body)}`).join("\n")}\n`
      : "";
  return `${before ? `- Said in ${where} just before, for context:\n${before}` : ""}- ${author} in ${where}, ${at} UTC${carriesOn}${answered}: ${JSON.stringify(message.body)}${files} (answer with to: "${replyTo}")`;
}
