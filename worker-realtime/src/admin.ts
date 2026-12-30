import { WorkerEntrypoint } from "cloudflare:workers";
import {
  AGENT_CHECK_MS,
  AGENT_WAIT_LONG_S,
  type AgentAnswer,
  type AgentCall,
  type AgentIdentity,
  LOBBY_CHAT,
  LOBBY_COPY_CAPACITY,
  type HelpNews,
  type LobbyChatPage,
  type LobbyPeople,
  type PresentPerson,
  type PushPayload,
  type RealtimeAdminApi,
  type Whereabouts,
} from "shared-protocol";
import { Reporter, type HelpEvent } from "./discord";
import { lobbyCopy } from "./lobby";
import { pushTo } from "./push";

/** Faces the lobby door shows. */
const FACES = 5;

/** Between looks for an agent's mail while it waits in a call: soon at first, easier once it has been quiet a while. */
const MAIL_EVERY_MS = 2_500;
const MAIL_EASY_MS = 5_000;
const MAIL_EASY_AFTER_MS = 60_000;

/** How long an agent's call waits for an answer or a message; one in the background answers at once. */
const waitOf = (call: AgentCall): number =>
  (call.t === "read" || call.t === "ask") && !call.background ? Math.max(0, Math.min(AGENT_WAIT_LONG_S, call.wait)) * 1000 : 0;

/**
 * What tinyfloor-api may do to rooms. Reachable only through the API's service
 * binding, never from the internet.
 */
export class RealtimeAdmin extends WorkerEntrypoint<Env> implements RealtimeAdminApi {
  /** People in each room right now. Each room counts its own; a person is in one to three offices. */
  async presenceCounts(roomIds: string[]): Promise<Record<string, number>> {
    const counts = await Promise.all(roomIds.map((id) => this.env.ROOM.getByName(id).presenceCount()));
    return Object.fromEntries(roomIds.map((id, index) => [id, counts[index]]));
  }

  /** Who is in each office, a dozen at most each: enough for faces and names on the dashboard. */
  async officePresence(officeIds: string[]): Promise<Record<string, PresentPerson[]>> {
    const people = await Promise.all(officeIds.map((id) => this.env.ROOM.getByName(id).presentPeople(12)));
    return Object.fromEntries(officeIds.map((id, index) => [id, people[index]]));
  }

  async forgetOffice(officeId: string): Promise<void> {
    await Promise.all([this.env.ROOM.getByName(officeId).forget(), this.env.CHAT.getByName(officeId).forget()]);
  }

  /**
   * The lobby's door: the copies in order, until two in a row are empty (a
   * copy can empty out while the next still has people). Normally two calls.
   */
  async lobbyPeople(): Promise<LobbyPeople> {
    let here = 0;
    let empty = 0;
    const faces: LobbyPeople["faces"] = [];
    for (let number = 1; number <= 50 && empty < 2; number++) {
      const people = await this.env.ROOM.getByName(lobbyCopy(number)).presentPeople(LOBBY_COPY_CAPACITY);
      empty = people.length ? 0 : empty + 1;
      here += people.length;
      for (const one of people) if (faces.length < FACES) faces.push({ id: one.id, name: one.name });
    }
    return { here, faces };
  }

  async lobbyChat(channel: string, before?: number): Promise<LobbyChatPage> {
    return this.env.CHAT.getByName(LOBBY_CHAT).moderationPage(channel, before);
  }

  async moderateLobbyChat(seq: number, change: { body: string } | { remove: true }): Promise<boolean> {
    return this.env.CHAT.getByName(LOBBY_CHAT).moderate(seq, change);
  }

  async setMeetingAllowance(officeId: string, hours: number): Promise<void> {
    await this.env.ROOM.getByName(officeId).setMeetingAllowance(officeId, hours);
  }

  /** A new office, for the team's Discord. The webhook lives here, with the lobby's. */
  async officeCreated(event: { office: string; owner: string; where: Whereabouts }): Promise<void> {
    await new Reporter(this.env.DISCORD_WEBHOOK_URL).report({ kind: "office_created", ...event });
  }

  /** The conversation with the team changed: the chat where it's followed says so, and with news, notifies (chat.ts). */
  async helpChanged(place: { officeId: string } | { visitor: string }, news?: HelpNews): Promise<void> {
    if ("officeId" in place) await this.env.CHAT.getByName(place.officeId).helpChanged(undefined, news, place.officeId);
    else await this.env.CHAT.getByName(LOBBY_CHAT).helpChanged(place.visitor, news);
  }

  async officeLayout(officeId: string): ReturnType<RealtimeAdminApi["officeLayout"]> {
    return this.env.ROOM.getByName(officeId).officeLayout();
  }

  /** A layout the API checked and worked out: the office's room keeps it and moves everyone onto it (room.ts publishLayout). */
  async publishOfficeLayout(officeId: string, layout: unknown, floor: string, base: number): ReturnType<RealtimeAdminApi["publishOfficeLayout"]> {
    return this.env.ROOM.getByName(officeId).publishLayout(layout, floor, base);
  }

  async officeFloor(officeId: string): ReturnType<RealtimeAdminApi["officeFloor"]> {
    return this.env.ROOM.getByName(officeId).officeFloor();
  }

  /** A push to every device of these people (push.ts): the team hearing someone wrote to them. */
  async notify(userIds: string[], payload: PushPayload): Promise<void> {
    await pushTo(this.env, userIds, payload);
  }

  /** Someone wrote to the team: it's on Discord too, with the lobby and new offices. */
  async helpMessage(event: Omit<HelpEvent, "kind">): Promise<void> {
    await new Reporter(this.env.DISCORD_WEBHOOK_URL).report({ kind: "help", ...event });
  }

  /** Who's waiting for a seat changed: the office's chat tells its open tabs, and pushes the news to its admins. */
  async seatWaitChanged(officeId: string, joined?: { id: string; name: string }): Promise<void> {
    await this.env.CHAT.getByName(officeId).seatWaitChanged(officeId, joined);
  }

  /**
   * An agent doing something in its office: its own object keeps it on the floor
   * and talks to the chat (agent.ts). A call that waits is held here, not there:
   * time spent waiting costs a Worker nothing, and an object is paid for by
   * the second for as long as a call to it is open.
   */
  async agent(identity: AgentIdentity, call: AgentCall): Promise<AgentAnswer> {
    const ends = Date.now() + waitOf(call);
    const answer = await this.env.AGENT.getByName(identity.id).act(identity, call);
    if (!answer.ok) return answer;
    const came = answer.messages?.length ? null : await this.hold(identity, ends);
    const last = came ?? answer;
    // What it was given now. Nothing given though its row says there's mail: that was given before.
    const heard = last.messages?.at(-1)?.seq ?? (call.t === "look" ? call.mail : undefined);
    if (heard) await this.heard(identity.id, heard);
    return came ? { ...answer, desk: came.desk, messages: came.messages } : answer;
  }

  /** Waits until something is written to an agent, or until `ends` (null). Its object sleeps meanwhile. */
  private async hold(identity: AgentIdentity, ends: number): Promise<(AgentAnswer & { ok: true }) | null> {
    const since = Date.now();
    let checked = since;
    for (;;) {
      const every = Date.now() - since < MAIL_EASY_AFTER_MS ? MAIL_EVERY_MS : MAIL_EASY_MS;
      if (Date.now() + every > ends) return null;
      await scheduler.wait(every);
      const mail = await this.mailOf(identity.id);
      if (!mail && Date.now() - checked < AGENT_CHECK_MS) continue;
      checked = Date.now();
      const answer = await this.env.AGENT.getByName(identity.id).act(identity, { t: "check" });
      if (answer.ok && answer.messages?.length) return answer;
      if (mail) await this.heard(identity.id, mail);
    }
  }

  /** The last message there is for an agent that it hasn't been given; 0 when there's none, or its row can't be read just now. */
  private async mailOf(agentId: string): Promise<number> {
    const row = await this.env.DB.prepare("SELECT mail FROM agents WHERE id = ? AND mail > heard")
      .bind(agentId)
      .first<{ mail: number }>()
      .catch(() => null);
    return row?.mail ?? 0;
  }

  /** It was given everything up to this message. Not written, it's only asked once more for nothing. */
  private async heard(agentId: string, seq: number): Promise<void> {
    await this.env.DB.prepare("UPDATE agents SET heard = ?1 WHERE id = ?2 AND heard < ?1")
      .bind(seq, agentId)
      .run()
      .catch((error: unknown) => console.error("agent: couldn't note what it heard", error));
  }

  /** A membership ended: the floor and the office's chat both let go of them. */
  async removeMember(officeId: string, userId: string): Promise<void> {
    await Promise.all([
      this.env.ROOM.getByName(officeId).disconnectMember(userId),
      this.env.CHAT.getByName(officeId).removeMember(userId),
    ]);
  }
}
