import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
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

  it("marks a question that only offers what's next", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await run.act(agent, { t: "ask", channel: dmChannelId("ada", agent.id), text: "What next?", options: ["Tests"], mentions: [], wait: 0, note: null, followUp: true });
    expect((await ada.next("chat_new")).message.card).toEqual({ kind: "ask", options: ["Tests"], next: true });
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

  it("gets the last few messages of a channel with one that names it, each once", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    const bo = await ChatClient.open(office, { id: "bo", name: "Bo" });
    await ada.next("chat_ready");
    await bo.next("chat_ready");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    const say = async (who: ChatClient, body: string, mentions?: string[]) => {
      who.send({ t: "chat_send", channel: "general", body, ...(mentions ? { mentions } : {}) });
      await ada.next("chat_new");
    };
    for (let index = 0; index < 12; index++) await say(bo, `line ${index}`);
    await say(ada, "@Release bot what do you think?", [agent.id]);
    await say(ada, "and the second one?", [agent.id]);

    const heard = await run.act(agent, { t: "read", wait: 0 });
    const mail = heard.ok ? heard.messages! : [];
    expect(mail.map((one) => one.body)).toEqual(["@Release bot what do you think?", "and the second one?"]);
    expect(mail[0].before?.map((one) => one.body)).toEqual(Array.from({ length: 10 }, (_, index) => `line ${index + 2}`));
    expect(mail[0].before?.[0]).toMatchObject({ author: "bo", authorName: "Bo" });
    // Nothing between the two of hers: nothing said twice.
    expect(mail[1].before?.some((one) => one.body.startsWith("@Release bot")) ?? false).toBe(false);
  });

  it("stops seeming to write once it waits again without answering", async () => {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: "ada", name: "Ada" });
    await ada.next("chat_ready");
    const channel = dmChannelId("ada", agent.id);
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    ada.send({ t: "chat_send", channel, body: "thanks!" });
    await ada.next("chat_new");
    await run.act(agent, { t: "read", wait: 0 });
    expect(await ada.next("chat_typing")).toMatchObject({ on: true });
    await run.act(agent, { t: "read", wait: 0, background: true });
    expect(await ada.next("chat_typing")).toMatchObject({ on: false });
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

describe("agents waiting in the background", () => {
  /** An agent in its office, with Ada in its chat and Ava on its floor. */
  async function here(name: string) {
    const office = officeId();
    const agent = agentIn(office);
    const ada = await ChatClient.open(office, { id: `ada-${name}`, name: "Ada" });
    await ada.next("chat_ready");
    const ava = await RoomClient.open(office, { sub: `ava-${name}`, name: "Ava" });
    await ava.next("welcome");
    const run = env.AGENT.getByName(agent.id);
    await run.act(agent, { t: "hello" });
    await ava.next("player_joined");
    return { office, agent, ada, ava, run, channel: dmChannelId(`ada-${name}`, agent.id) };
  }

  /** As if its tool had last looked in `ms` ago. */
  const quietFor = (run: ReturnType<typeof env.AGENT.getByName>, ms: number) =>
    runInDurableObject(run, async (_, state) => {
      const wait = (await state.storage.get<{ seenAt: number }>("wait"))!;
      await state.storage.put({ wait: { ...wait, seenAt: Date.now() - ms }, lastCall: Date.now() - ms, listenUntil: Date.now() - ms });
    });

  it("answers at once and shows ready, then hands over what comes, again if asked again", async () => {
    const { agent, ada, ava, run, channel } = await here("bg");
    const begun = await run.act(agent, { t: "read", wait: 0, background: true });
    expect(begun.ok && begun.wait).toMatchObject({ state: "open", everyMs: 3_000 });
    const id = (begun.ok && begun.wait?.id) || "";
    await expect.poll(() => ava.messages.filter((one) => one.t === "agent_state").at(-1)).toMatchObject({ state: "working", listening: true, ready: true });

    const quiet = await run.act(agent, { t: "look", wait: id });
    expect(quiet.ok && quiet.wait?.state).toBe("open");
    expect(quiet.ok && quiet.messages).toBeFalsy();

    ada.send({ t: "chat_send", channel, body: "Can you check the logs?" });
    await ada.next("chat_new");
    for (let time = 0; time < 2; time++) {
      const heard = await run.act(agent, { t: "look", wait: id });
      expect(heard.ok && heard.wait?.state).toBe("done");
      expect(heard.ok && heard.messages?.map((one) => one.body)).toEqual(["Can you check the logs?"]);
    }
    await expect.poll(() => ava.messages.filter((one) => one.t === "agent_state").at(-1)).toMatchObject({ state: "working", ready: false });
  });

  it("gives what was written already instead of waiting", async () => {
    const { agent, ada, run, channel } = await here("already");
    ada.send({ t: "chat_send", channel, body: "Morning" });
    await ada.next("chat_new");
    const answer = await run.act(agent, { t: "read", wait: 0, background: true });
    expect(answer.ok && answer.wait).toBeUndefined();
    expect(answer.ok && answer.messages?.map((one) => one.body)).toEqual(["Morning"]);
  });

  it("keeps one wait: a question asked meanwhile is answered through it", async () => {
    const { agent, ada, run, channel } = await here("one");
    const first = await run.act(agent, { t: "read", wait: 0, background: true });
    const id = (first.ok && first.wait?.id) || "";
    const asked = await run.act(agent, { t: "ask", channel, text: "What next?", options: ["Tests"], mentions: [], wait: 0, note: null, followUp: true, background: true });
    expect(asked.ok && asked.wait).toMatchObject({ id, already: true });
    // Finishing doesn't end it, and neither does its tool connecting again.
    await run.act(agent, { t: "done" });
    await run.act(agent, { t: "hello" });
    const question = await ada.next("chat_new");
    ada.send({ t: "chat_send", channel, body: "Tests", replyTo: question.message.seq });
    await ada.next("chat_card");
    const heard = await run.act(agent, { t: "look", wait: id });
    expect(heard.ok && heard.messages?.map((one) => one.body)).toEqual(["Tests"]);
  });

  it("goes idle once its app stops looking in, and picks up where it was when it's back", async () => {
    const { agent, ada, ava, run, channel } = await here("closed");
    const begun = await run.act(agent, { t: "read", wait: 0, background: true });
    const id = (begun.ok && begun.wait?.id) || "";
    // Looked in on, it stays, however long since it did anything.
    await runInDurableObject(run, async (_, state) => void (await state.storage.put("lastCall", Date.now() - 3 * 60 * 60_000)));
    await runDurableObjectAlarm(run);
    const last = () => ava.messages.filter((one) => one.t === "agent_state").at(-1);
    await expect.poll(last).toMatchObject({ state: "working", listening: true, ready: true });

    await quietFor(run, 2 * 60_000);
    await runDurableObjectAlarm(run);
    await expect.poll(last).toMatchObject({ state: "idle", listening: false });

    ada.send({ t: "chat_send", channel, body: "For later" });
    await ada.next("chat_new");
    const back = await run.act(agent, { t: "look", wait: id });
    expect(back.ok && back.messages?.map((one) => one.body)).toEqual(["For later"]);
    await expect.poll(last).toMatchObject({ state: "working" });
  });

  it("takes over from a session closed a moment ago", async () => {
    const { agent, run } = await here("reopened");
    const first = await run.act(agent, { t: "read", wait: 0, background: true });
    await quietFor(run, 20_000);
    await run.act(agent, { t: "hello" });
    const second = await run.act(agent, { t: "read", wait: 0, background: true });
    expect(second.ok && second.wait?.already).toBeUndefined();
    expect(second.ok && second.wait?.id).not.toBe(first.ok && first.wait?.id);
  });

  it("stops when its tool lets go, and an older wait knows it's over", async () => {
    const { agent, ava, run } = await here("stop");
    const first = await run.act(agent, { t: "read", wait: 0, background: true });
    const id = (first.ok && first.wait?.id) || "";
    await run.act(agent, { t: "unwait", wait: id });
    await expect.poll(() => ava.messages.filter((one) => one.t === "agent_state").at(-1)).toMatchObject({ state: "idle", listening: false });
    const second = await run.act(agent, { t: "read", wait: 0, background: true });
    expect(second.ok && second.wait?.id).not.toBe(id);
    const old = await run.act(agent, { t: "look", wait: id });
    expect(old.ok && old.wait?.state).toBe("gone");
  });
});
