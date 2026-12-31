import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call, makeUser } from "./helpers";

const VERSION = "2026-07-28";
const META = "io.modelcontextprotocol/";
const TASKS = `${META}tasks`;

interface FakeRealtime {
  answerAgent(kind: string, answer: unknown): Promise<void>;
  calls(): Promise<Array<[string, string, Record<string, unknown>]>>;
}
const realtime = () => env.REALTIME as unknown as FakeRealtime;

/** An agent in someone's office, and its tool talking to us in the version without a handshake. */
async function agentOf(name: string) {
  const person = await makeUser(name);
  const office = (await call<{ office: { id: string } }>(person, "POST", "/v1/offices", { name: `${name} Co` })).body.office.id;
  const made = (await call<Record<string, any>>(person, "POST", `/v1/offices/${office}/agents`, { name: "Helper" })).body;
  const ask = async (method: string, params: Record<string, unknown> = {}, { tasks = true, version = VERSION, header }: { tasks?: boolean; version?: string; header?: string } = {}) => {
    const response = await exports.default.fetch("https://api.tinyfloor.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${made.key}`, "MCP-Protocol-Version": header ?? version, "Mcp-Method": method },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method,
        params: {
          ...params,
          _meta: {
            [`${META}protocolVersion`]: version,
            [`${META}clientInfo`]: { name: "claude-code", version: "2.1.358" },
            [`${META}clientCapabilities`]: tasks ? { extensions: { [TASKS]: {} } } : {},
          },
        },
      }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  };
  return { person, office, made, ask };
}

const wait = (state: string, more = {}) => ({ id: "wait-1", since: Date.now(), state, ...more });

describe("an agent whose tool follows tasks", () => {
  it("connects without a handshake and is told to wait in the background", async () => {
    const { ask, made, person, office } = await agentOf("Tessa");
    const found = await ask("server/discover");
    expect(found.status).toBe(200);
    expect(found.body.result).toMatchObject({ resultType: "complete", supportedVersions: [VERSION], capabilities: { extensions: { [TASKS]: {} } } });
    expect(found.body.result.instructions).toContain("in the background");
    expect(found.body.result.instructions).not.toContain("wait_seconds");
    const tools = (await ask("tools/list")).body.result.tools as Array<{ name: string; inputSchema: { properties: object } }>;
    expect(Object.keys(tools.find((one) => one.name === "read_messages")!.inputSchema.properties)).toEqual(["wait"]);
    expect(Object.keys(tools.find((one) => one.name === "ask")!.inputSchema.properties)).not.toContain("wait_seconds");
    const agents = (await call<{ agents: Array<{ id: string; client: string }> }>(person, "GET", `/v1/offices/${office}/agents`)).body.agents;
    expect(agents.find((one) => one.id === made.agent.id)?.client).toBe("claudeCode");
  });

  it("waits as a task, which ends with what was written", async () => {
    const { ask, person, made } = await agentOf("Theo");
    await realtime().answerAgent("read", { ok: true, desk: true, wait: wait("open") });
    const begun = await ask("tools/call", { name: "read_messages", arguments: { wait: true } });
    expect(begun.body.result).toMatchObject({ resultType: "task", taskId: "wait-1", status: "working", ttlMs: null, pollIntervalMs: 3000 });

    // Quiet, it's answered from the agent's row, and nothing is asked of its object.
    const looks = async () => (await realtime().calls()).filter(([, id, call]) => id === made.agent.id && call.t === "look");
    expect((await ask("tasks/get", { taskId: "wait-1" })).body.result).toMatchObject({ resultType: "complete", status: "working", pollIntervalMs: 3000 });
    expect(await looks()).toHaveLength(0);

    // Now and then it's asked for real, and whenever there's mail.
    await realtime().answerAgent("look", { ok: true, desk: true, wait: wait("open") });
    await env.DB.prepare("UPDATE agents SET looked_at = looked_at - 60000 WHERE id = ?").bind(made.agent.id).run();
    expect((await ask("tasks/get", { taskId: "wait-1" })).body.result).toMatchObject({ status: "working", pollIntervalMs: 3000 });
    expect(await looks()).toHaveLength(1);
    await ask("tasks/get", { taskId: "wait-1" });
    expect(await looks()).toHaveLength(1);
    await env.DB.prepare("UPDATE agents SET mail = 1 WHERE id = ?").bind(made.agent.id).run();

    const message = { seq: 1, channel: "general", author: person.id, authorName: "Theo", body: "Ship it", at: Date.now() };
    await realtime().answerAgent("look", { ok: true, desk: true, wait: wait("done"), messages: [message] });
    const over = (await ask("tasks/get", { taskId: "wait-1" })).body.result;
    expect(over.status).toBe("completed");
    expect(over.result.content[0].text).toContain('"Ship it"');
    expect((await looks()).at(-1)?.[2]).toEqual({ t: "look", wait: "wait-1", mail: 1 });

    await realtime().answerAgent("look", { ok: true, desk: false, wait: wait("gone") });
    expect((await ask("tasks/get", { taskId: "older" })).body.result.status).toBe("cancelled");
    expect((await ask("tasks/cancel", { taskId: "wait-1" })).body.result).toEqual({ resultType: "complete" });
    expect((await realtime().calls()).at(-1)?.[2]).toEqual({ t: "unwait", wait: "wait-1" });
  });

  it("asks about an open wait again once its tool connects anew, and looks easier once it's quiet with nobody around", async () => {
    const { ask, made, office } = await agentOf("Tilda");
    const row = () => env.DB.prepare("SELECT wait_id, looked_at FROM agents WHERE id = ?").bind(made.agent.id).first<{ wait_id: string | null; looked_at: number }>();
    await realtime().answerAgent("read", { ok: true, desk: true, wait: wait("open", { id: "wait-2" }) });
    await ask("tools/call", { name: "read_messages", arguments: { wait: true } });
    await env.DB.prepare("UPDATE agents SET wait_since = wait_since - 3600000 WHERE id = ?").bind(made.agent.id).run();
    const pace = async (usedAt: number | null) => {
      await env.DB.prepare("UPDATE offices SET active_at = ? WHERE id = ?").bind(usedAt, office).run();
      return (await ask("tasks/get", { taskId: "wait-2" })).body.result.pollIntervalMs;
    };
    expect(await pace(null)).toBe(30_000);
    expect(await pace(Date.now() - 2 * 3_600_000)).toBe(30_000);
    expect(await pace(Date.now() - 3_600_000)).toBe(5_000);
    // Looked at for real, the pace is the same.
    await realtime().answerAgent("look", { ok: true, desk: true, wait: wait("open", { id: "wait-2", since: Date.now() - 3_600_000 }) });
    await env.DB.prepare("UPDATE agents SET looked_at = 0 WHERE id = ?").bind(made.agent.id).run();
    expect(await pace(Date.now())).toBe(5_000);
    await ask("server/discover");
    await expect.poll(async () => (await row())?.looked_at).toBe(0);
    await ask("tasks/cancel", { taskId: "wait-2" });
    expect((await row())?.wait_id).toBeNull();
  });

  it("never gets a task where it can't follow one", async () => {
    const { ask } = await agentOf("Tom");
    await realtime().answerAgent("read", { ok: true, desk: true });
    const plain = await ask("tools/call", { name: "read_messages", arguments: { wait_seconds: 1 } }, { tasks: false });
    expect(plain.body.result).toMatchObject({ resultType: "complete", content: [{ type: "text" }] });
    expect((await realtime().calls()).at(-1)?.[2]).toMatchObject({ t: "read", wait: 1, background: false });
    expect((await ask("server/discover", {}, { tasks: false })).body.result.instructions).toContain("wait_seconds");
  });

  it("says which versions it takes, and what it doesn't know", async () => {
    const { ask } = await agentOf("Tara");
    const newer = await ask("tools/list", {}, { version: "2030-01-01" });
    expect(newer.status).toBe(400);
    expect(newer.body.error).toMatchObject({ code: -32022, data: { requested: "2030-01-01" } });
    expect(newer.body.error.data.supported[0]).toBe(VERSION);
    expect((await ask("tools/list", {}, { header: "2025-06-18" })).body.error.code).toBe(-32020);
    const unknown = await ask("prompts/list");
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe(-32601);
  });
});
