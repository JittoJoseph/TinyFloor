import { DurableObject } from "cloudflare:workers";
import {
  AGENT_LINGER_MS,
  AGENT_WAIT_MAX_S,
  CloseCode,
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  TICKET_LIFETIME_MS,
  type AgentAnswer,
  type AgentCall,
  type AgentIdentity,
  type ChatMessage,
  type RoomTicket,
  type ServerMessage,
  type StatusNote,
} from "shared-protocol";
import { ROOM_HEADER, SPAWN_HEADER, TICKET_HEADER, WHERE_HEADER, writeTicket } from "./headers";

/** How often the agent's connection says it's still there; the room lets one go after 90 seconds of silence. */
const BEAT_MS = 30_000;
/** How often "is writing a reply" is said again while it lasts: the app shows it for 15 seconds (TYPING_SHOWN_MS). */
const TYPING_EVERY_MS = 8_000;
/** The longest an agent seems to be writing a reply it never sends. */
const REPLY_MOST_MS = 3 * 60 * 1000;
/** Between looks for something new while an agent waits to be written to. */
const LOOK_EVERY_MS = 2_500;
/** An agent never makes a floor full: the room's limit is for people (floorCap in the API). */
const NO_LIMIT = 10_000;
/** From the floor's welcome to sitting down: long enough to be seen walking to the chair. */
const WALK_MS = 1_500;

interface Desk {
  seat: number;
  x: number;
  y: number;
  arrival: { x: number; y: number } | null;
}

/**
 * One AI agent in its office (shared-protocol agent.ts), named by the agent's
 * id. The API passes on what the agent asks over MCP; this keeps it on the
 * floor as a real connection, the way a person's tab is, so the room and
 * everyone's floor treat it like anyone else at their desk. It writes and
 * reads the office's chat through the chat's own object.
 *
 * It stays on the floor while it's working and AGENT_LINGER_MS after its
 * last call; an alarm keeps the connection beating meanwhile, puts it back
 * if it dropped, and says the agent is writing a reply while it is.
 */
export class Agent extends DurableObject<Env> {
  private floor: WebSocket | null = null;
  private connecting: Promise<boolean> | null = null;
  /** Taken out of the office (CloseCode.AccessRevoked): it doesn't come back by itself. */
  private revoked = false;

  async act(identity: AgentIdentity, call: AgentCall): Promise<AgentAnswer> {
    await this.ctx.storage.put("identity", identity);
    const now = Date.now();
    switch (call.t) {
      case "status": {
        await this.ctx.storage.put({ note: call.note, busy: call.busy });
        const onFloor = await this.stay(identity, now);
        this.sendFloor({ t: "note", note: call.note });
        this.sendFloor({ t: "status", status: call.busy ? "busy" : "available" });
        return { ok: true, onFloor, desk: !!(await this.desk()) };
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
        const onFloor = await this.stay(identity, now);
        return { ok: true, seq: posted.seq, onFloor, desk: !!(await this.desk()) };
      }
      case "read": {
        const onFloor = await this.stay(identity, now);
        const messages = await this.read(identity, Math.max(0, Math.min(AGENT_WAIT_MAX_S, call.wait)) * 1000);
        await this.startReplying(identity, messages);
        return { ok: true, messages, onFloor, desk: !!(await this.desk()) };
      }
      case "leave":
        await this.leave(identity);
        return { ok: true, onFloor: false, desk: !!(await this.desk()) };
      case "forget":
        await this.leave(identity);
        await Promise.all([
          this.env.ROOM.getByName(identity.officeId).disconnectMember(identity.id),
          this.env.CHAT.getByName(identity.officeId).removeMember(identity.id),
        ]);
        await this.ctx.storage.deleteAll();
        return { ok: true, onFloor: false, desk: false };
    }
  }

  /** On the floor (coming in if it isn't), for another AGENT_LINGER_MS from now. */
  private async stay(identity: AgentIdentity, now: number): Promise<boolean> {
    await this.ctx.storage.put("until", now + AGENT_LINGER_MS);
    const here = await this.onFloor(identity);
    await this.schedule(now);
    return here;
  }

  /** What was said to it since it last looked, waiting up to `waitMs` for something. */
  private async read(identity: AgentIdentity, waitMs: number): Promise<ChatMessage[]> {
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
  private async startReplying(identity: AgentIdentity, messages: ChatMessage[]): Promise<void> {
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

  private async leave(identity: AgentIdentity): Promise<void> {
    await this.stopReplying(identity);
    await this.ctx.storage.put("until", 0);
    await this.ctx.storage.deleteAlarm();
    const floor = this.floor;
    this.floor = null;
    if (floor) {
      try {
        floor.close(1000, "left");
      } catch {
        // Already closed.
      }
    }
  }

  private desk(): Promise<Desk | undefined> {
    return this.ctx.storage.get<Desk>("desk");
  }

  /** The agent's connection to its office's floor, opened if it isn't: true once it's there. */
  private onFloor(identity: AgentIdentity): Promise<boolean> {
    if (this.floor) return Promise.resolve(true);
    if (this.revoked) return Promise.resolve(false);
    this.connecting ??= this.comeIn(identity).finally(() => (this.connecting = null));
    return this.connecting;
  }

  private async comeIn(identity: AgentIdentity): Promise<boolean> {
    const room = this.env.ROOM.getByName(identity.officeId);
    const desk = await room.agentDesk(identity.id, identity.name).catch(() => null);
    if (desk) await this.ctx.storage.put("desk", desk);
    else await this.ctx.storage.delete("desk");
    const note = (await this.ctx.storage.get<StatusNote | null>("note")) ?? null;
    const busy = (await this.ctx.storage.get<boolean>("busy")) ?? true;
    // Walking in the first time; coming back after a dropped connection, it's simply there again.
    const arriving = !(await this.ctx.storage.get<boolean>("arrived"));
    const ticket: RoomTicket = {
      v: 1,
      room: identity.officeId,
      sub: identity.id,
      name: identity.name,
      character: identity.character,
      face: identity.face,
      role: "member",
      cap: NO_LIMIT,
      agent: identity.client || "mcp",
      ...(note ? { note } : {}),
      exp: Date.now() + TICKET_LIFETIME_MS,
    };
    const at = desk ? (arriving ? (desk.arrival ?? desk) : desk) : null;
    const headers = new Headers({
      Upgrade: "websocket",
      [TICKET_HEADER]: writeTicket(ticket),
      [ROOM_HEADER]: identity.officeId,
      [SPAWN_HEADER]: `${at?.x ?? ""},${at?.y ?? ""},${arriving ? 1 : 0}`,
      [WHERE_HEADER]: encodeURIComponent("{}"),
    });
    const response = await room.fetch(new Request(`https://room/rooms/${identity.officeId}`, { headers }));
    const socket = response.webSocket;
    if (!socket) return false;
    socket.accept();
    this.floor = socket;
    await this.ctx.storage.put("arrived", true);
    socket.addEventListener("message", (event) => this.heard(socket, desk, busy, arriving, event.data));
    socket.addEventListener("close", (event) => {
      if (this.floor === socket) this.floor = null;
      if (event.code === CloseCode.AccessRevoked || event.code === CloseCode.RoomClosed) this.revoked = true;
    });
    return true;
  }

  /** What the floor says to the agent. Most of it is for people's screens; a few things it answers. */
  private heard(socket: WebSocket, desk: Desk | null, busy: boolean, arriving: boolean, data: unknown): void {
    if (typeof data !== "string" || data === HEARTBEAT_PONG) return;
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    if (message.t === "welcome") {
      if (busy) this.sendFloor({ t: "status", status: "busy" });
      if (!desk) return;
      // In through the door and over to its chair, then down into it.
      if (arriving) this.sendFloor({ t: "walk_to", x: desk.x, y: desk.y });
      setTimeout(() => this.floor === socket && this.sendFloor({ t: "sit", seat: desk.seat, x: desk.x, y: desk.y }), arriving ? WALK_MS : 0);
    } else if (message.t === "call" && message.kind === "invite") {
      // An agent can't talk: asking it is answered at once, instead of ringing out.
      this.sendFloor({ t: "call", kind: "decline", to: message.from });
    }
  }

  private sendFloor(message: Record<string, unknown>): void {
    try {
      this.floor?.send(JSON.stringify(message));
    } catch {
      // Gone; the next alarm or call brings it back.
    }
  }

  /** The next alarm: soon while it's writing a reply, otherwise at the next heartbeat, never past when it leaves. */
  private async schedule(now: number): Promise<void> {
    const until = (await this.ctx.storage.get<number>("until")) ?? 0;
    if (until <= now) return;
    const replying = (await this.ctx.storage.get<Record<string, number>>("replying")) ?? {};
    const next = Math.min(until, now + (Object.keys(replying).length ? TYPING_EVERY_MS : BEAT_MS));
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > next || set < now) await this.ctx.storage.setAlarm(next);
  }

  async alarm(): Promise<void> {
    const identity = await this.ctx.storage.get<AgentIdentity>("identity");
    if (!identity) return;
    const now = Date.now();
    const until = (await this.ctx.storage.get<number>("until")) ?? 0;
    if (until <= now) {
      await this.leave(identity);
      return;
    }
    if (this.floor) {
      try {
        this.floor.send(HEARTBEAT_PING);
      } catch {
        this.floor = null;
      }
    }
    if (!this.floor) await this.onFloor(identity);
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
