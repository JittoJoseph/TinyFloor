import { DurableObject } from "cloudflare:workers";
import {
  AGENT_CHECK_MS,
  AGENT_IDLE_MS,
  AGENT_WAIT_LONG_S,
  agentLookEvery,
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
/** A wait at least this long counts as listening: what's written reaches it at once. */
const LISTEN_MIN_MS = 5_000;
/**
 * How long it still counts as listening after a wait ends: an agent in a loop
 * reads what came, answers, and waits again, and shouldn't flicker off between.
 */
const LISTEN_GRACE_MS = 60_000;

/** How long an agent stays beside whoever it asked while it waits in the background. */
const VISIT_MOST_MS = 4 * 60_000;

/** A wait in the background (AgentWait), kept until the next one: what came is handed over again if the tool asks again. */
interface Wait {
  id: string;
  since: number;
  /** When its tool was last known to look in: told here every AGENT_CHECK_MS or so, not each time (the API's tasks/get). */
  seenAt: number;
  messages?: AgentMail[];
}

const lookEvery = (wait: Wait, now: number) => agentLookEvery(wait.since, now);
/** How long after its tool was last known to look in a wait still counts as open. */
const openFor = (wait: Wait, now: number) => AGENT_CHECK_MS + lookEvery(wait, now) + LISTEN_GRACE_MS;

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
 *
 * It never holds a call open: an object is paid for by the second while one
 * is. A wait is held outside, by the Worker that passed the call on (admin.ts)
 * or by the agent's own tool in its background, which look at the agent's row
 * for mail and ask here only when there is some, and every AGENT_CHECK_MS.
 * Only what changed is written, as each write is counted too.
 */
export class Agent extends DurableObject<Env> {
  async act(identity: AgentIdentity, call: AgentCall): Promise<AgentAnswer> {
    await this.keep({ identity });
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
    if (call.t === "check") {
      const messages = await this.inbox(identity);
      return { ok: true, desk: messages.length ? await this.heard(identity, now) : true, messages };
    }
    // Its tool connecting again while it waits: the same run, or a new one with the last one closed (waitOn finds out).
    if (call.t === "hello" && this.open(await this.waiting(), now)) {
      await this.ctx.storage.put("helloAt", now);
      return { ok: true, desk: true };
    }
    await this.ctx.storage.put("lastCall", now);
    // Ready for what's next lasts while it offers follow-ups and waits; anything else it does ends it.
    if (call.t !== "read" && !(call.t === "ask" && call.followUp)) await this.keep({ ready: false });
    switch (call.t) {
      case "hello": {
        // A new run: what the last one was on is over, plans and all.
        await this.ctx.storage.put({ startedAt: now, plans: {} });
        const desk = await this.be(identity, "working", null);
        return { ok: true, desk };
      }
      case "status": {
        const desk = await this.be(identity, call.waiting ? "waiting" : "working", call.note);
        return { ok: true, desk, messages: await this.inbox(identity) };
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
        return { ok: true, seq, desk, messages: await this.inbox(identity) };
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
        const wait = Math.max(0, Math.min(AGENT_WAIT_LONG_S, call.wait)) * 1000;
        if (followUp) await this.keep({ ready: true });
        if (!call.background) await this.listen(wait, now);
        const desk = await this.be(identity, followUp ? "working" : "waiting", followUp ? null : call.note);
        // It goes over to whoever it asked (the other one in a direct message, or the one named in a channel) and waits there.
        const asked = followUp
          ? null
          : (dmMembers(call.channel)?.find((one) => one !== identity.id) ?? (call.mentions.length === 1 ? call.mentions[0] : null));
        if (asked) {
          const ask = { channel: call.channel, seq: posted.seq, text: call.text.slice(0, 280), options: call.options };
          const went = await this.env.ROOM.getByName(identity.officeId).agentVisit(identity.id, asked, ask);
          // Back at its desk once answered (heard), or when the wait is over (the alarm): still waiting for them there.
          if (went) {
            await this.ctx.storage.put("visitUntil", now + (call.background ? VISIT_MOST_MS : wait));
            await this.schedule(now);
          }
        }
        if (call.background) return { ...(await this.waitOn(identity, now)), seq: posted.seq };
        const messages = await this.inbox(identity);
        return { ok: true, seq: posted.seq, desk: messages.length ? await this.heard(identity, now) : desk, messages };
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
        return { ok: true, seq: posted.seq, desk, messages: await this.inbox(identity) };
      }
      case "read": {
        const wait = Math.max(0, Math.min(AGENT_WAIT_LONG_S, call.wait)) * 1000;
        // Nothing left to say either: what it read and didn't answer ("thanks") needed no answer.
        if (call.background || wait >= LISTEN_MIN_MS) await this.stopReplying(identity);
        if (call.background) {
          // Nothing left to do but hear from people, unless it's still waiting for an answer.
          if ((await this.state()) !== "waiting") {
            await this.keep({ ready: true });
            await this.be(identity, "working", null);
          }
          return this.waitOn(identity, now);
        }
        await this.listen(wait, now);
        const desk = await this.be(identity, this.running(await this.state()), await this.note());
        const messages = await this.inbox(identity);
        return { ok: true, desk: messages.length ? await this.heard(identity, now) : desk, messages };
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
        await this.keep(open ? { ready: true } : { listenUntil: 0 });
        const desk = await this.be(identity, open ? "working" : "idle", null);
        return { ok: true, desk };
      }
    }
  }

  /** Writes what differs from what's kept, and nothing when it's all the same. */
  private async keep(values: Record<string, unknown>): Promise<void> {
    const had = await this.ctx.storage.get(Object.keys(values));
    const changed = Object.entries(values).filter(([key, value]) => JSON.stringify(had.get(key)) !== JSON.stringify(value));
    if (changed.length) await this.ctx.storage.put(Object.fromEntries(changed));
  }

  private async waiting(): Promise<Wait | null> {
    return (await this.ctx.storage.get<Wait>("wait")) ?? null;
  }

  /** Whether a wait is going on: nothing came yet, and its tool looked in lately (it stops when its app closes). */
  private open(wait: Wait | null, now: number): boolean {
    return !!wait && !wait.messages && now - wait.seenAt < openFor(wait, now);
  }

  private said(wait: Wait, now: number, already = false): AgentWait {
    return { id: wait.id, since: wait.since, everyMs: lookEvery(wait, now), state: wait.messages ? "done" : "open", ...(already ? { already } : {}) };
  }

  /** Waits in the background from here on, unless something was written already: then that's the answer. One wait at a time. */
  private async waitOn(identity: AgentIdentity, now: number): Promise<AgentAnswer & { ok: true }> {
    const messages = await this.inbox(identity);
    if (messages.length) return { ok: true, desk: await this.heard(identity, now), messages };
    const before = await this.waiting();
    // Its tool connected since that wait was last looked in on (the API asks for a look right after): a session closed
    // before leaves a wait nobody hears, so a new one takes over. One still followed is looked in on again by now.
    const helloAt = (await this.ctx.storage.get<number>("helloAt")) ?? 0;
    const already = !!before && this.open(before, now) && helloAt <= before.seenAt;
    const wait: Wait = already ? before : { id: crypto.randomUUID(), since: now, seenAt: now };
    if (!already) await this.ctx.storage.put("wait", wait);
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
    const messages = await this.inbox(identity);
    if (messages.length) wait.messages = messages;
    // Over, it still counts as listening a little longer: it answers, and waits again.
    await this.ctx.storage.put({ wait, ...(messages.length ? { listenUntil: now } : {}) });
    if (messages.length) return { ok: true, desk: await this.heard(identity, now), wait: this.said(wait, now), messages };
    // Its app is open again after being closed or asleep: here, and ready.
    if (lapsed && (await this.state()) === "idle") {
      await this.keep({ ready: true });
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
    await this.keep({ wait: { ...wait, seenAt: 0 }, listenUntil: 0, ready: false });
    await this.backFromVisit(identity);
    await this.be(identity, "idle", null);
  }

  /** Something was written to it: back at work, and back at its desk from whoever it asked. */
  private async heard(identity: AgentIdentity, now: number): Promise<boolean> {
    // The answer it waited for came: what it asked is over. Otherwise it's still on what it was on.
    const note = (await this.state()) === "waiting" ? null : await this.note();
    const until = (await this.ctx.storage.get<number>("listenUntil")) ?? 0;
    await this.keep({ ready: false, lastCall: now, listenUntil: Math.min(until, now) });
    await this.backFromVisit(identity);
    return this.be(identity, "working", note);
  }

  /** Back from whoever it went over to, if it did. */
  private async backFromVisit(identity: AgentIdentity): Promise<void> {
    if (await this.ctx.storage.delete("visitUntil")) await this.env.ROOM.getByName(identity.officeId).agentBack(identity.id);
  }

  /** A real wait: listening from now until it ends, and a little after (LISTEN_GRACE_MS). */
  private async listen(waitMs: number, now: number): Promise<void> {
    if (waitMs >= LISTEN_MIN_MS) await this.ctx.storage.put("listenUntil", now + waitMs);
  }

  /** Waiting for messages now, or a wait ended moments ago (LISTEN_GRACE_MS). */
  private async listening(now = Date.now()): Promise<boolean> {
    if (this.open(await this.waiting(), now)) return true;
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
    await this.keep({ state, note });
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
  private async inbox(identity: AgentIdentity): Promise<AgentMail[]> {
    const after = (await this.ctx.storage.get<number>("cursor")) ?? 0;
    const { messages, last } = await this.env.CHAT.getByName(identity.officeId).agentInbox(identity.id, after);
    await this.keep({ cursor: last });
    await this.startReplying(identity, messages);
    return messages;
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

  /** The next alarm: soon while it's writing a reply, when it's due back from a visit, otherwise when it would go idle (none once it is). */
  private async schedule(now: number): Promise<void> {
    const state = await this.state();
    const last = (await this.ctx.storage.get<number>("lastCall")) ?? now;
    const replying = (await this.ctx.storage.get<Record<string, number>>("replying")) ?? {};
    const times: number[] = [];
    const wait = await this.waiting();
    // Waiting in the background, it's here for as long as its tool looks in.
    if (wait && this.open(wait, now)) times.push(wait.seenAt + openFor(wait, now));
    else if (state !== "idle") times.push(last + AGENT_IDLE_MS);
    const until = (await this.ctx.storage.get<number>("listenUntil")) ?? 0;
    if (until > 0 && !this.open(wait, now)) times.push(until + LISTEN_GRACE_MS);
    const visitUntil = await this.ctx.storage.get<number>("visitUntil");
    if (visitUntil) times.push(visitUntil);
    if (Object.keys(replying).length) times.push(now + TYPING_EVERY_MS);
    const set = await this.ctx.storage.getAlarm();
    if (!times.length) return set === null ? undefined : this.ctx.storage.deleteAlarm();
    const next = Math.max(now + 1000, Math.min(...times));
    if (set === null || set > next || set < now) await this.ctx.storage.setAlarm(next);
  }

  async alarm(): Promise<void> {
    const identity = await this.ctx.storage.get<AgentIdentity>("identity");
    if (!identity) return;
    const now = Date.now();
    const wait = await this.waiting();
    const open = this.open(wait, now);
    const last = (await this.ctx.storage.get<number>("lastCall")) ?? 0;
    if (((await this.ctx.storage.get<number>("visitUntil")) ?? Infinity) <= now) await this.backFromVisit(identity);
    // Its tool stopped looking in, and it does nothing else: its app was closed, or the computer sleeps.
    if (wait && !open && wait.seenAt && !wait.messages && now - last >= LISTEN_GRACE_MS) await this.endWait(identity, wait);
    // Quiet for a while: its run ended without saying so.
    if (!open && (await this.state()) !== "idle" && now - last >= AGENT_IDLE_MS) {
      await this.stopReplying(identity);
      await this.keep({ listenUntil: 0 });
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
    await this.keep({ replying });
    await this.schedule(now);
  }
}
