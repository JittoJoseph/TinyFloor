import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ChatClient, officeId } from "./chat-client";
import { Client as RoomClient } from "./client";
import { dmChannelId, type AgentIdentity } from "shared-protocol";

let sequence = 0;

function agentIn(office: string): AgentIdentity {
  sequence += 1;
  return { id: `agent-${sequence}`, officeId: office, name: "Release bot", character: "", face: "", client: "claudeCode" };
}

describe("agents in chat", () => {
  it("shows a plan as one card that ticks itself off", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    const channel = dmChannelId("ada", agent.id);
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });

    const steps = ["Run the tests", "Tag the release", "Post the notes"];
    const first = await run.act(agent, { t: "plan", channel, text: "Plan for 2.4", steps, at: 0, note: null });
    expect(first.ok).toBe(true);
    const posted = await ada.next("chat_new");
    expect(posted.message).toMatchObject({ author: agent.id, body: "Plan for 2.4", card: { kind: "plan", steps, at: 0 } });

    const next = await run.act(agent, { t: "plan", channel, text: "Plan for 2.4", steps, at: 1, note: null });
    expect(next.ok && next.seq).toBe(posted.message.seq);
    const moved = await ada.next("chat_card");
    expect(moved).toMatchObject({ seq: posted.message.seq, channel, card: { kind: "plan", at: 1 } });

    // Finished, the next plan is a card of its own.
    await run.act(agent, { t: "plan", channel, text: "Plan for 2.4", steps, at: 3, note: null });
    await ada.next("chat_card");
    const fresh = await run.act(agent, { t: "plan", channel, text: "Plan for 2.5", steps: ["Start"], at: 0, note: null });
    expect(fresh.ok && fresh.seq).not.toBe(posted.message.seq);
  });

  it("waits on a question, takes the answer pressed, and marks the card answered", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    const channel = dmChannelId("ada", agent.id);
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });

    const asking = run.act(agent, { t: "ask", channel, text: "The build failed. Retry?", options: ["Retry", "Skip"], mentions: [], wait: 20, note: null });
    const question = await ada.next("chat_new");
    expect(question.message.card).toEqual({ kind: "ask", options: ["Retry", "Skip"] });

    ada.send({ t: "chat_send", channel, body: "Retry", replyTo: question.message.seq });
    const answered = await ada.next("chat_card");
    expect(answered.card).toEqual({ kind: "ask", options: ["Retry", "Skip"], answer: "Retry" });

    const answer = await asking;
    expect(answer.ok).toBe(true);
    expect(answer.ok && answer.messages?.map((one) => one.body)).toEqual(["Retry"]);
  });

  it("hears a reply to what it said in a channel, without being named", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    const said = await run.act(agent, { t: "send", channel: "general", text: "2.4 is out", mentions: [] });
    const out = await ada.next("chat_new");
    expect(said.ok).toBe(true);

    ada.send({ t: "chat_send", channel: "general", body: "nice, thanks", replyTo: out.message.seq });
    await ada.next("chat_new");
    const heard = await run.act(agent, { t: "read", wait: 0 });
    expect(heard.ok && heard.messages?.map((one) => one.body)).toEqual(["nice, thanks"]);
  });

  it("reports what it got done as a card, with its steps and links", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    const channel = dmChannelId("ada", agent.id);
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await run.act(agent, { t: "plan", channel, text: "Plan", steps: ["One", "Two"], at: 2, note: null });
    await ada.next("chat_new");

    const links = [{ label: "Pull request", url: "https://example.com/pr/1" }];
    await run.act(agent, { t: "done", report: { channel, text: "Released and announced.", title: "Shipped 2.4", links } });
    const result = await ada.next("chat_new");
    expect(result.message).toMatchObject({ body: "Released and announced.", card: { kind: "result", title: "Shipped 2.4", links, steps: 2 } });
    expect(result.message.card).toHaveProperty("took");
  });
});

describe("agents on the floor", () => {
  it("goes over to whoever it asks, and back to its desk when the wait is over", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ava = await RoomClient.open(office, { sub: "ava-visit", name: "Ava" });
    await ava.next("welcome");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await ava.next("player_joined");

    const asked = await run.act(agent, { t: "ask", channel: dmChannelId("ava-visit", agent.id), text: "Ship now?", options: ["Yes", "No"], mentions: [], wait: 1, note: null });
    expect(asked.ok).toBe(true);
    const visit = await ava.next("agent_visit");
    expect(visit).toMatchObject({ id: agent.id, visit: { to: "ava-visit", ask: { text: "Ship now?", options: ["Yes", "No"] } } });
    const back = await ava.next("sat");
    expect(back.id).toBe(agent.id);
  });

  it("shows as listening while it waits for messages", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ava = await RoomClient.open(office, { sub: "ava-listen", name: "Ava" });
    await ava.next("welcome");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    const joined = await ava.next("player_joined");
    expect(joined.player.agentListening).toBe(false);

    // A quick look isn't listening; a real wait is, and it says so as it starts.
    await run.act(agent, { t: "read", wait: 0 });
    const reading = run.act(agent, { t: "read", wait: 5 });
    const listening = await ava.next("agent_state");
    expect(listening).toMatchObject({ id: agent.id, state: "working", listening: true });
    await reading;

    // Done for now: idle, and not listening.
    await run.act(agent, { t: "done" });
    const bo = await RoomClient.open(office, { sub: "bo-listen", name: "Bo" });
    const welcome = await bo.next("welcome");
    expect(welcome.players.find((one) => one.id === agent.id)).toMatchObject({ agentState: "idle", agentListening: false });
  }, 20_000);

  it("offering what's next stays at its desk, ready, until it does something else", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ava = await RoomClient.open(office, { sub: "ava-next", name: "Ava" });
    await ava.next("welcome");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await ava.next("player_joined");
    const asking = run.act(agent, {
      t: "ask",
      channel: dmChannelId("ava-next", agent.id),
      text: "Anything else?",
      options: ["That's all"],
      mentions: [],
      wait: 5,
      note: null,
      followUp: true,
    });
    const ready = await ava.next("agent_state");
    expect(ready).toMatchObject({ id: agent.id, state: "working", listening: true, ready: true });
    await asking;
    expect(ava.messages.some((message) => message.t === "agent_visit")).toBe(false);

    // Back at something: working, not ready.
    await run.act(agent, { t: "status", waiting: false, note: null });
    const bo = await RoomClient.open(office, { sub: "bo-next", name: "Bo" });
    const welcome = await bo.next("welcome");
    expect(welcome.players.find((one) => one.id === agent.id)).toMatchObject({ agentState: "working", agentReady: false });
  }, 20_000);

  it("stays at its desk when the one it asks is focusing", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ava = await RoomClient.open(office, { sub: "ava-busy", name: "Ava" });
    await ava.next("welcome");
    ava.send({ t: "status", status: "busy" });
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await ava.next("player_joined");
    await run.act(agent, { t: "ask", channel: dmChannelId("ava-busy", agent.id), text: "Ship now?", options: [], mentions: [], wait: 0, note: null });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ava.messages.some((message) => message.t === "agent_visit")).toBe(false);
  });
});

describe("agents asking someone who isn't in", () => {
  it("stays at its desk", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ava = await RoomClient.open(office, { sub: "ava-watch", name: "Ava" });
    await ava.next("welcome");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await ava.next("player_joined");
    await run.act(agent, { t: "ask", channel: dmChannelId("ben-away", agent.id), text: "Ship now?", options: [], mentions: [], wait: 0, note: null });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ava.messages.some((message) => message.t === "agent_visit")).toBe(false);
  });
});
