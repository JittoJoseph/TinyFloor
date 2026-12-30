import { DurableObject } from "cloudflare:workers";
import {
  AGENT_IDLE_MS,
  AGENT_WAIT_LONG_S,
  dmMembers,
  type AgentAnswer,
  type AgentCall,
  type AgentCard,
  type AgentLast,
  type AgentMail,
  type AgentIdentity,
  type AgentResident,
  type AgentState,
  type AgentWait,
  type StatusNote,
} from "shared-protocol";

/** How often "is writing a reply" is said again while it lasts: the app shows it for 15 seconds (TYPING_SHOWN_MS). */
const TYPING_EVERY_MS = 8_000;
/** The longest an agent seems to be writing a reply it never sends. */
const REPLY_MOST_MS = 3 * 60 * 1000;
/** Between looks for something new while an agent waits to be written to. */
const LOOK_EVERY_MS = 2_500;
/** A wait at least this long counts as listening: what's written reaches it at once. */
const LISTEN_MIN_MS = 5_000;
/**
 * How long it still counts as listening after a wait ends: an agent in a loop
 * reads what came, answers, and waits again, and shouldn't flicker off between.
 */
const LISTEN_GRACE_MS = 60_000;

/**
 * How often a wait in the background is looked in on, by how long it has been
 * quiet: soon while someone is likely to be writing back, easier after that.
 */
const LOOKS = [
  { within: 5 * 60_000, everyMs: 3_000 },
  { within: 30 * 60_000, everyMs: 5_000 },
  { within: Infinity, everyMs: 10_000 },
];
/** How late a look may come while its tool still follows the wait. */
const LOOK_LATE_MS = 5_000;
/** How long an agent stays beside whoever it asked while it waits in the background. */
const VISIT_MOST_MS = 4 * 60_000;

/** A wait in the background (AgentWait), kept until the next one: what came is handed over again if the tool asks again. */
interface Wait {
  id: string;
  since: number;
  /** When its tool last looked in. */
  seenAt: number;
  /** Beside whoever it asked, until then. */
  visitUntil?: number;
  messages?: AgentMail[];
}

const lookEvery = (wait: Wait, now: number) => LOOKS.find((one) => now - wait.since < one.within)!.everyMs;

/** A plan an agent posted in a conversation: its card, its steps, and the one it's on. */
interface Plan {
  seq: number;
  steps: string[];
  at: number;
}

/**
 * One AI agent in its office (shared-protocol agent.ts), named by the agent's
 * id. The API passes on what the agent asks over MCP. Once it has connected
 * it lives at its desk for good: the room keeps it there (Room.agentHere),
 * and this tells the room what it's up to: working while it runs, waiting
 * when it asked for an answer, idle when it's done or has gone quiet for
 * AGENT_IDLE_MS (a run that ends doesn't say so). It reads and writes the
 * office's chat through the chat's own object, and hands over what was
 * written to it with every answer, so a message reaches the model at its
 * next call of any kind.
 */
export class Agent extends DurableObject<Env> {
  async act(identity: AgentIdentity, call: AgentCall): Promise<AgentAnswer> {
    await this.ctx.storage.put("identity", identity);
    const now = Date.now();
    if (call.t === "forget") {
      await this.stopReplying(identity);
      await Promise.all([
        this.env.ROOM.getByName(identity.officeId).agentGone(identity.id),
        this.env.CHAT.getByName(identity.officeId).removeMember(identity.id),
      ]);
      await this.ctx.storage.deleteAll();
      return { ok: true, desk: false };
    }
    // Its tool looking in, not the agent doing something.
    if (call.t === "look") return this.look(identity, call.wait, now);
    if (call.t === "unwait") return this.unwait(identity, call.wait);
    // Its tool connecting again while it waits: the same run.
    if (call.t === "hello" && this.open(await this.waiting(), now)) return { ok: true, desk: true };
    await this.ctx.storage.put("lastCall", now);
    // Ready for what's next lasts while it offers follow-ups and waits; anything else it does ends it.
    if (call.t !== "read" && !(call.t === "ask" && call.followUp)) await this.ctx.storage.put("ready", false);
    switch (call.t) {
      case "hello": {
        // A new run: what the last one was on is over, plans and all.
        await this.ctx.storage.put({ startedAt: now, plans: {} });
        const desk = await this.be(identity, "working", null);
        return { ok: true, desk };
      }
      case "status": {
        const desk = await this.be(identity, call.waiting ? "waiting" : "working", call.note);
        return { ok: true, desk, messages: await this.inbox(identity, 0) };
      }
      case "plan": {
        const chat = this.env.CHAT.getByName(identity.officeId);
        const plans = (await this.ctx.storage.get<Record<string, Plan>>("plans")) ?? {};
        const card: AgentCard = { kind: "plan", steps: call.steps, at: call.at };
        // The plan it's on there moves on (or changes its steps); one it finished makes way for a new one.
        const open = plans[call.channel];
        let seq = open && open.at < open.steps.length && (await chat.agentCard(identity.id, open.seq, card)) ? open.seq : 0;
        if (!seq) {
          const posted = await chat.agentPost(identity.officeId, { id: identity.id, name: identity.name }, call.channel, call.text, [], card);
          if (!posted.ok) return posted;
          seq = posted.seq;
          await this.stopReplying(identity, call.channel);
        }
        plans[call.channel] = { seq, steps: call.steps, at: call.at };
        await this.ctx.storage.put("plans", plans);
        const desk = await this.be(identity, "working", call.note);
        return { ok: true, seq, desk, messages: await this.inbox(identity, 0) };
      }
      case "ask": {
        const posted = await this.env.CHAT.getByName(identity.officeId).agentPost(
          identity.officeId,
          { id: identity.id, name: identity.name },
          call.channel,
          call.text,
          call.mentions,
          { kind: "ask", options: call.options, ...(call.followUp ? { next: true } : {}) },
        );
        if (!posted.ok) return posted;
        await this.stopReplying(identity, call.channel);
        // What's next, offered: at its desk, ready, needing nobody. A real question: it needs them, and goes over to them.
        const followUp = !!call.followUp;
        if (followUp) await this.ctx.storage.put("ready", true);
        await this.be(identity, followUp ? "working" : "waiting", followUp ? null : call.note);
        // It goes over to whoever it asked (the other one in a direct message, or the one named in a channel) and waits there.
        const asked = followUp
          ? null
          : (dmMembers(call.channel)?.find((one) => one !== identity.id) ?? (call.mentions.length === 1 ? call.mentions[0] : null));
        const room = this.env.ROOM.getByName(identity.officeId);
        if (asked) {
          const ask = { channel: call.channel, seq: posted.seq, text: call.text.slice(0, 280), options: call.options };
          await room.agentVisit(identity.id, asked, ask);
        }
        if (call.background) {
          const answer = await this.waitOn(identity, now, asked ? now + VISIT_MOST_MS : undefined);
          return { ...answer, seq: posted.seq };
        }
        const wait = Math.max(0, Math.min(AGENT_WAIT_LONG_S, call.wait)) * 1000;
        const messages = await this.inbox(identity, wait);
        // Answered: back at work on it, and back to its desk. Not answered yet: back to its desk all the same, still waiting (or ready).
        if (messages.length) await this.ctx.storage.put("ready", false);
        const desk = await this.be(identity, messages.length || followUp ? "working" : "waiting", messages.length || followUp ? null : call.note);
        if (asked) await room.agentBack(identity.id);
        return { ok: true, seq: posted.seq, desk, messages };
      }
      case "send": {
        const posted = await this.env.CHAT.getByName(identity.officeId).agentPost(
          identity.officeId,
          { id: identity.id, name: identity.name },
          call.channel,
          call.text,
          call.mentions,
        );
        if (!posted.ok) return posted;
        await this.stopReplying(identity, call.channel);
        const desk = await this.be(identity, this.running(await this.state()), await this.note());
        return { ok: true, seq: posted.seq, desk, messages: await this.inbox(identity, 0) };
      }
      case "read": {
        const wait = Math.max(0, Math.min(AGENT_WAIT_LONG_S, call.wait)) * 1000;
        // Nothing left to say either: what it read and didn't answer ("thanks") needed no answer.
        if (call.background || wait >= LISTEN_MIN_MS) await this.stopReplying(identity);
        if (call.background) {
          // Nothing left to do but hear from people, unless it's still waiting for an answer.
          if ((await this.state()) !== "waiting") {
            await this.ctx.storage.put("ready", true);
            await this.be(identity, "working", null);
          }
          return this.waitOn(identity, now);
        }
        let desk = await this.be(identity, this.running(await this.state()), await this.note());
        const messages = await this.inbox(identity, wait);
        // The answer it was waiting for came: back at work.
        if (messages.length && (await this.state()) === "waiting") desk = await this.be(identity, "working", null);
        // Something to do after offering what's next: working on it.
        else if (messages.length && (await this.ctx.storage.get<boolean>("ready"))) {
          await this.ctx.storage.put("ready", false);
          desk = await this.be(identity, "working", await this.note());
        }
        return { ok: true, desk, messages };
      }
      case "done": {
        if (call.report) {
          const plans = (await this.ctx.storage.get<Record<string, Plan>>("plans")) ?? {};
          const startedAt = await this.ctx.storage.get<number>("startedAt");
          const steps = plans[call.report.channel]?.steps.length;
          const card: AgentCard = {
            kind: "result",
            title: call.report.title,
            ...(call.report.links.length ? { links: call.report.links } : {}),
            ...(startedAt ? { took: now - startedAt } : {}),
            ...(steps ? { steps } : {}),
          };
          const posted = await this.env.CHAT.getByName(identity.officeId).agentPost(
            identity.officeId,
            { id: identity.id, name: identity.name },
            call.report.channel,
            call.report.text,
            [],
            card,
          );
          if (!posted.ok) return posted;
          await this.ctx.storage.put("last", { text: call.report.title, at: now } satisfies AgentLast);
        }
        await this.stopReplying(identity);
        // Still waiting in the background, it's done and it hears people: ready, not gone.
        const open = this.open(await this.waiting(), now);
        if (open) await this.ctx.storage.put("ready", true);
        else await this.ctx.storage.put("listenUntil", 0);
        const desk = await this.be(identity, open ? "working" : "idle", null);
        return { ok: true, desk };
      }
    }
  }

  private async waiting(): Promise<Wait | null> {
    return (await this.ctx.storage.get<Wait>("wait")) ?? null;
  }

  /** Whether a wait is going on: nothing came yet, and its tool looked in lately (it stops when its app closes). */
  private open(wait: Wait | null, now: number): boolean {
    return !!wait && !wait.messages && now - wait.seenAt < lookEvery(wait, now) + LISTEN_GRACE_MS;
  }

  private said(wait: Wait, now: number, already = false): AgentWait {
    return { id: wait.id, since: wait.since, everyMs: lookEvery(wait, now), state: wait.messages ? "done" : "open", ...(already ? { already } : {}) };
  }

  /** Waits in the background from here on, unless something was written already: then that's the answer. One wait at a time. */
  private async waitOn(identity: AgentIdentity, now: number, visitUntil?: number): Promise<AgentAnswer & { ok: true }> {
    const messages = await this.inbox(identity, 0);
    if (messages.length) {
      if (visitUntil) await this.env.ROOM.getByName(identity.officeId).agentBack(identity.id);
      return { ok: true, desk: await this.heard(identity), messages };
    }
    const before = await this.waiting();
    // Followed right now, not just lately: a session closed a moment ago leaves one nobody hears, so a new one takes over.
    const already = !!before && this.open(before, now) && now - before.seenAt < lookEvery(before, now) + LOOK_LATE_MS;
    const wait: Wait = already ? before : { id: crypto.randomUUID(), since: now, seenAt: now };
    if (visitUntil) wait.visitUntil = visitUntil;
    await this.ctx.storage.put({ wait, listenUntil: now + lookEvery(wait, now) });
    const desk = await this.be(identity, await this.state(), await this.note());
    return { ok: true, desk, wait: this.said(wait, now, already) };
  }

  /** Its tool looks in: what came since, or nothing yet. */
  private async look(identity: AgentIdentity, id: string, now: number): Promise<AgentAnswer> {
    const wait = await this.waiting();
    if (!wait || wait.id !== id) return { ok: true, desk: false, wait: { id, since: now, everyMs: 0, state: "gone" } };
    if (wait.messages) return { ok: true, desk: true, wait: this.said(wait, now), messages: wait.messages };
    const lapsed = !this.open(wait, now);
    wait.seenAt = now;
    const messages = await this.inbox(identity, 0);
    if (messages.length) wait.messages = messages;
    const back = !!wait.visitUntil && (messages.length > 0 || now > wait.visitUntil);
    if (back) delete wait.visitUntil;
    await this.ctx.storage.put({ wait, listenUntil: now + (messages.length ? 0 : lookEvery(wait, now)) });
    if (back) await this.env.ROOM.getByName(identity.officeId).agentBack(identity.id);
    if (messages.length) {
      await this.ctx.storage.put("lastCall", now);
      return { ok: true, desk: await this.heard(identity), wait: this.said(wait, now), messages };
    }
    // Its app is open again after being closed or asleep: here, and ready.
    if (lapsed && (await this.state()) === "idle") {
      await this.ctx.storage.put("ready", true);
      await this.be(identity, "working", null);
    } else await this.schedule(now);
    return { ok: true, desk: true, wait: this.said(wait, now) };
  }

  /** Its tool let go of the wait: nothing written reaches it until its next call. */
  private async unwait(identity: AgentIdentity, id: string): Promise<AgentAnswer> {
    const wait = await this.waiting();
    if (wait?.id === id && !wait.messages) await this.endWait(identity, wait);
    return { ok: true, desk: true };
  }

  private async endWait(identity: AgentIdentity, wait: Wait): Promise<void> {
    // Kept, so an app that opens again goes on with it; not looked in on, it isn't open.
    await this.ctx.storage.put({ wait: { ...wait, seenAt: 0, visitUntil: undefined }, listenUntil: 0, ready: false });
    if (wait.visitUntil) await this.env.ROOM.getByName(identity.officeId).agentBack(identity.id);
    await this.be(identity, "idle", null);
  }

  /** Something was written to it while it waited: back at work. */
  private async heard(identity: AgentIdentity): Promise<boolean> {
    await this.ctx.storage.put("ready", false);
    return this.be(identity, "working", null);
  }

  /** Waiting for messages now, or a wait ended moments ago (LISTEN_GRACE_MS). */
  private async listening(now = Date.now()): Promise<boolean> {
    const until = (await this.ctx.storage.get<number>("listenUntil")) ?? 0;
    return now < until + LISTEN_GRACE_MS && until > 0;
  }

  /** Called at all, an idle agent is running again; working or waiting stays as it was. */
  private running(state: AgentState): AgentState {
    return state === "idle" ? "working" : state;
  }

  private async state(): Promise<AgentState> {
    return (await this.ctx.storage.get<AgentState>("state")) ?? "idle";
  }

  private async note(): Promise<StatusNote | null> {
    return (await this.ctx.storage.get<StatusNote | null>("note")) ?? null;
  }

  /**
   * At its desk in this state: the room is told when anything it shows
   * changed (or it isn't placed yet). True when it has a desk.
   */
  private async be(identity: AgentIdentity, state: AgentState, note: StatusNote | null): Promise<boolean> {
    const resident: AgentResident = {
      id: identity.id,
      name: identity.name,
      character: identity.character,
      face: identity.face,
      client: identity.client,
      state,
      note,
      last: (await this.ctx.storage.get<AgentLast>("last")) ?? null,
      listening: state !== "idle" && (await this.listening()),
    };
    if (resident.listening && state === "working" && (await this.ctx.storage.get<boolean>("ready"))) resident.ready = true;
    await this.ctx.storage.put({ state, note });
    const told = await this.ctx.storage.get<string>("told");
    const now = JSON.stringify(resident);
    let desk = told === now;
    if (!desk) {
      desk = await this.env.ROOM.getByName(identity.officeId)
        .agentHere(resident)
        .catch(() => false);
      if (desk) await this.ctx.storage.put("told", now);
    }
    await this.schedule(Date.now());
    return desk;
  }

  /** What was written to it since it last looked: it's writing back there now, and the writer sees it was seen. */
  private async inbox(identity: AgentIdentity, waitMs: number): Promise<AgentMail[]> {
    // A real wait: listening from now until it ends, and a little after (LISTEN_GRACE_MS).
    const listens = waitMs >= LISTEN_MIN_MS;
    if (listens) {
      const was = await this.listening();
      await this.ctx.storage.put("listenUntil", Date.now() + waitMs);
      if (!was) await this.be(identity, await this.state(), await this.note());
    }
    const messages = await this.read(identity, waitMs);
    if (listens) {
      await this.ctx.storage.put("listenUntil", Date.now());
      await this.schedule(Date.now());
    }
    await this.startReplying(identity, messages);
    return messages;
  }

  /** What was said to it since it last looked, waiting up to `waitMs` for something. */
  private async read(identity: AgentIdentity, waitMs: number): Promise<AgentMail[]> {
    const chat = this.env.CHAT.getByName(identity.officeId);
    const ends = Date.now() + waitMs;
    for (;;) {
      const after = (await this.ctx.storage.get<number>("cursor")) ?? 0;
      const { messages, last } = await chat.agentInbox(identity.id, after);
      await this.ctx.storage.put("cursor", last);
      if (messages.length || Date.now() + LOOK_EVERY_MS > ends) return messages;
      await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
    }
  }

  /** Where it was written to, it's now writing back: the team sees it typing there until it does, or gives up. */
  private async startReplying(identity: AgentIdentity, messages: AgentMail[]): Promise<void> {
    if (!messages.length) return;
    const replying = (await this.ctx.storage.get<Record<string, number>>("replying")) ?? {};
    const now = Date.now();
    const chat = this.env.CHAT.getByName(identity.officeId);
    for (const channel of new Set(messages.map((message) => message.channel))) {
      replying[channel] = now;
      await chat.agentTyping({ id: identity.id, name: identity.name }, channel, true);
    }
    await this.ctx.storage.put("replying", replying);
    await this.schedule(now);
  }

  private async stopReplying(identity: AgentIdentity, channel?: string): Promise<void> {
    const replying = (await this.ctx.storage.get<Record<string, number>>("replying")) ?? {};
    const done = channel ? [channel].filter((one) => one in replying) : Object.keys(replying);
    if (!done.length) return;
    const chat = this.env.CHAT.getByName(identity.officeId);
    for (const one of done) {
      delete replying[one];
      // A message just sent ends the typing on everyone's screen by itself; elsewhere it's said.
      if (!channel) await chat.agentTyping({ id: identity.id, name: identity.name }, one, false);
    }
    await this.ctx.storage.put("replying", replying);
  }

  /** The next alarm: soon while it's writing a reply, otherwise when it would go idle (none once it is). */
  private async schedule(now: number): Promise<void> {
    const state = await this.state();
    const last = (await this.ctx.storage.get<number>("lastCall")) ?? now;
    const replying = (await this.ctx.storage.get<Record<string, number>>("replying")) ?? {};
    const times: number[] = [];
    const wait = await this.waiting();
    // Waiting in the background, it's here for as long as its tool looks in.
    if (wait && this.open(wait, now)) times.push(wait.seenAt + lookEvery(wait, now) + LISTEN_GRACE_MS);
    else if (state !== "idle") times.push(last + AGENT_IDLE_MS);
    const until = (await this.ctx.storage.get<number>("listenUntil")) ?? 0;
    if (until > 0 && !this.open(wait, now)) times.push(until + LISTEN_GRACE_MS);
    if (Object.keys(replying).length) times.push(now + TYPING_EVERY_MS);
    if (!times.length) return this.ctx.storage.deleteAlarm();
    const next = Math.max(now + 1000, Math.min(...times));
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > next || set < now) await this.ctx.storage.setAlarm(next);
  }

  async alarm(): Promise<void> {
    const identity = await this.ctx.storage.get<AgentIdentity>("identity");
    if (!identity) return;
    const now = Date.now();
    const wait = await this.waiting();
    const open = this.open(wait, now);
    const last = (await this.ctx.storage.get<number>("lastCall")) ?? 0;
    // Its tool stopped looking in, and it does nothing else: its app was closed, or the computer sleeps.
    if (wait && !open && wait.seenAt && !wait.messages && now - last >= LISTEN_GRACE_MS) await this.endWait(identity, wait);
    // Quiet for a while: its run ended without saying so.
    if (!open && (await this.state()) !== "idle" && now - last >= AGENT_IDLE_MS) {
      await this.stopReplying(identity);
      await this.ctx.storage.put("listenUntil", 0);
      await this.be(identity, "idle", null);
    }
    // A wait that ended a while ago with none after it: not listening any more.
    const until = (await this.ctx.storage.get<number>("listenUntil")) ?? 0;
    if (until > 0 && !(await this.listening(now))) {
      await this.ctx.storage.put("listenUntil", 0);
      if ((await this.state()) !== "idle") await this.be(identity, await this.state(), await this.note());
    }
    // Still writing back where it was written to, for a few minutes at most.
    const replying = (await this.ctx.storage.get<Record<string, number>>("replying")) ?? {};
    const chat = this.env.CHAT.getByName(identity.officeId);
    for (const [channel, since] of Object.entries(replying)) {
      const on = now - since < REPLY_MOST_MS;
      await chat.agentTyping({ id: identity.id, name: identity.name }, channel, on).catch(() => {});
      if (!on) delete replying[channel];
    }
    await this.ctx.storage.put("replying", replying);
    await this.schedule(now);
  }
}
