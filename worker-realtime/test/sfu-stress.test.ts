import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, uniqueRoom } from "./client";

/**
 * A meeting filling up against an SFU that behaves like Cloudflare's where it
 * matters: a session with an offer out refuses everything but the answer
 * ("expecting a remote answer"), and replies take a while. People join,
 * publish, take everyone's voice and some cameras, change layers, talk, leave
 * and come back, answering offers late, the way browsers do under load.
 */
describe("a busy meeting against a strict SFU", () => {
  let sessions: Map<string, { offerOut: boolean; mids: number }>;
  type Refusal = { id: string; action: string; at: number };
  let refused: Refusal[];
  let requests: number;
  /** Each session's last request other than a close, by count. */
  let lastAsked: Map<string, number>;

  beforeEach(() => {
    sessions = new Map();
    refused = [];
    requests = 0;
    lastAsked = new Map();
    const tag = crypto.randomUUID().slice(0, 8);
    const realFetch = globalThis.fetch;
    const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://rtc.live.cloudflare.com/")) return realFetch(input, init);
      const path = new URL(request.url).pathname.replace("/v1/apps/test-app", "");
      const body = request.method === "GET" ? null : ((await request.json().catch(() => null)) as Record<string, unknown> | null);
      await later(20 + Math.random() * 230);
      if (path === "/sessions/new") {
        const id = `s${sessions.size + 1}-${tag}`;
        sessions.set(id, { offerOut: false, mids: 0 });
        return Response.json({ sessionId: id }, { status: 201 });
      }
      const [, , id, ...rest] = path.split("/");
      const session = sessions.get(id);
      // A room's timer from another test.
      if (!session) return Response.json({ requiresImmediateRenegotiation: false, tracks: [] });
      requests++;
      const action = rest.join("/");
      if (action !== "tracks/close") lastAsked.set(id, requests);
      if (action === "renegotiate") {
        if (!session.offerOut) refused.push({ id, action: "answer with no offer out", at: requests });
        session.offerOut = false;
        return Response.json({});
      }
      if (session.offerOut) {
        refused.push({ id, action, at: requests });
        return Response.json(
          { errorCode: "invalid_session_description", errorDescription: "The current signaling state is expecting a remote answer" },
          { status: 406 },
        );
      }
      const tracks = (body?.tracks ?? []) as { location?: string; trackName?: string; mid?: string }[];
      if (action === "tracks/new") {
        const remote = tracks.some((track) => track.location === "remote");
        // A track asked for before its first packets: not found yet.
        const placed = tracks.map((track) =>
          track.location === "remote" && Math.random() < 0.1
            ? { ...track, errorCode: "not_found_track_error", errorDescription: "Track not found on remote peer" }
            : { ...track, mid: track.mid ?? String(session.mids++) },
        );
        const offer = remote && placed.some((track) => !("errorCode" in track));
        if (offer) session.offerOut = true;
        return Response.json({
          requiresImmediateRenegotiation: offer,
          sessionDescription: { type: remote ? "offer" : "answer", sdp: remote ? "sfu-offer" : "sfu-answer" },
          tracks: placed,
        });
      }
      if (action === "tracks/update") {
        // A layer change sometimes needs the connection renegotiated.
        const offer = Math.random() < 0.3;
        if (offer) session.offerOut = true;
        return Response.json({ requiresImmediateRenegotiation: offer, ...(offer ? { sessionDescription: { type: "offer", sdp: "sfu-offer" } } : {}), tracks });
      }
      return Response.json({ requiresImmediateRenegotiation: false, tracks: [] });
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("never sends the SFU a request while someone's answer is still out", async () => {
    const room = uniqueRoom();
    const people: Person[] = [];
    for (let i = 0; i < 12; i++) {
      const person = await Person.open(room, `P${i}`);
      people.push(person);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    // Ten seconds of a meeting: layers changed, people talking, one leaving and coming back.
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      const someone = people[Math.floor(Math.random() * people.length)];
      const roll = Math.random();
      if (roll < 0.5) someone.changeLayer();
      else if (roll < 0.75) someone.talk();
      else if (roll < 0.95) someone.letGoOfACamera();
      else await someone.rejoin();
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));

    // Someone who left with an offer unanswered: their own tracks are closed on a session nobody answers for
    // any more. The SFU refusing that is harmless; anything else refused is a session broken for someone still here.
    const left = (one: Refusal) => one.action === "tracks/close" && (lastAsked.get(one.id) ?? 0) < one.at;
    expect(refused.filter((one) => !left(one))).toEqual([]);
    expect(requests).toBeGreaterThan(200);
    for (const person of people) {
      expect(person.errors.filter((code) => code === "invalid_session_description" || code === "session_error")).toEqual([]);
      // Every reply to a request names it.
      expect(person.unmatched).toBe(0);
    }
    // Everyone ends up hearing everyone else.
    for (const person of people) {
      const others = people.filter((other) => other !== person).map((other) => other.id);
      await vi.waitFor(() => expect(others.filter((id) => !person.heard.has(id))).toEqual([]), { timeout: 8000, interval: 200 });
    }
  }, 90_000);
});

/** Someone in the meeting, doing what the browser's SfuMeeting does, answering late. */
class Person {
  id = "";
  readonly errors: string[] = [];
  /** Whose voice is received. */
  readonly heard = new Set<string>();
  unmatched = 0;
  private client!: Client;
  private readonly mids = new Map<string, { userId: string; kind: string }>();
  private readonly published = new Map<string, Set<string>>();
  private ref = 1;
  private readonly pending = new Map<number, (reply: Record<string, unknown> | null) => void>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly room: string,
    private readonly name: string,
  ) {}

  static async open(room: string, name: string): Promise<Person> {
    const person = new Person(room, name);
    await person.connect();
    return person;
  }

  private async connect() {
    this.client = await Client.open(this.room, { name: this.name });
    this.id = (await this.client.next("welcome")).self.id;
    this.client.socket.addEventListener("message", (event) => {
      if (event.data === "pong") return;
      const message = JSON.parse(event.data as string);
      if (message.t === "sfu") this.onSfu(message);
      if (message.t === "meeting_member_left") this.forget(message.id);
    });
    this.client.send({ t: "meeting_join", meeting: "main" });
    await this.client.next("meeting_joined", 5000);
    this.step(async () => void (await this.request({ op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] })));
  }

  async rejoin() {
    this.client.socket.close();
    this.mids.clear();
    this.heard.clear();
    this.published.clear();
    this.pending.clear();
    this.queue = Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await this.connect();
  }

  changeLayer() {
    const cameras = [...this.mids].filter(([, owner]) => owner.kind === "camera");
    if (!cameras.length) return;
    const [mid, owner] = cameras[Math.floor(Math.random() * cameras.length)];
    const quality = (["high", "medium", "low"] as const)[Math.floor(Math.random() * 3)];
    // Sent outside the queue, as the browser does.
    this.send({ op: "quality", ref: this.ref++, userId: owner.userId, kind: "camera", mid, quality });
  }

  talk() {
    this.client.send({ t: "speaking", on: Math.random() < 0.5 });
  }

  letGoOfACamera() {
    const camera = [...this.mids].find(([, owner]) => owner.kind === "camera");
    if (!camera) return;
    this.mids.delete(camera[0]);
    this.send({ op: "unsubscribe", mids: [camera[0]] });
    // And takes it again a moment later.
    setTimeout(() => this.step(() => this.subscribe([{ userId: camera[1].userId, kind: "camera", quality: "low" }])), 300);
  }

  private onSfu(message: Record<string, unknown>) {
    const ref = message.ref as number | undefined;
    if (message.op === "error") this.errors.push(message.code as string);
    if (message.op === "offer" && message.renegotiate) {
      this.answerLater();
      return;
    }
    // Errors of requests without a ref (an answer, an unsubscribe) come without one.
    if ((message.op === "published" || message.op === "offer") && ref === undefined) this.unmatched++;
    if (message.op === "published" || message.op === "offer" || message.op === "error") {
      // A room without refs: the reply is to the oldest request still waiting.
      const key = ref ?? (message.op === "error" ? undefined : this.pending.keys().next().value);
      if (key !== undefined) {
        this.pending.get(key)?.(message);
        this.pending.delete(key);
      }
    }
    if (message.op === "offer") {
      for (const track of message.tracks as { userId: string; kind: string; mid: string }[]) {
        this.mids.set(track.mid, track);
        if (track.kind === "mic") this.heard.add(track.userId);
      }
      // Asked for again, as the browser does, when the SFU couldn't give them yet.
      const failed = (message.failed ?? []) as { userId: string; kind: string }[];
      if (failed.length) setTimeout(() => this.step(() => this.subscribe(failed.map((one) => ({ ...one, quality: "low" })))), 400);
      if (message.sdp) {
        // A quality change sent before the answer: what used to break sessions.
        if (Math.random() < 0.5) this.changeLayer();
        this.answerLater();
      }
    }
    if (message.op === "tracks") {
      const kinds = message.kinds as string[];
      this.published.set(message.userId as string, new Set(kinds));
      const wanted = kinds.filter((kind) => kind === "mic" || (kind === "camera" && Math.random() < 0.6));
      this.step(() => this.subscribe(wanted.map((kind) => ({ userId: message.userId as string, kind, quality: "low" }))));
    }
    if (message.op === "gone") this.forget(message.userId as string);
  }

  private forget(id: string) {
    this.heard.delete(id);
    for (const [mid, owner] of this.mids) if (owner.userId === id) this.mids.delete(mid);
  }

  private answerLater() {
    const client = this.client;
    setTimeout(() => client === this.client && this.send({ op: "answer", sdp: "client-answer" }), Math.random() * 600);
  }

  private async subscribe(tracks: { userId: string; kind: string; quality: string }[]) {
    const still = tracks.filter((track) => this.published.get(track.userId)?.has(track.kind));
    if (!still.length) return;
    const reply = await this.request({ op: "subscribe", tracks: still.map(({ userId, kind, quality }) => ({ userId, kind, ...(kind === "mic" ? {} : { quality }) })) });
    // Refused as a whole (nothing live yet): asked for again, as the browser does.
    if (reply?.op === "error" && !["too_much_video", "no_tracks", "bad_request"].includes(reply.code as string)) {
      setTimeout(() => this.step(() => this.subscribe(still)), 400);
    }
  }

  /** One request at a time, each waiting for its reply, as SfuMeeting's queue does. */
  private step(work: () => Promise<void>) {
    this.queue = this.queue.then(work).catch(() => {});
  }

  private request(message: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const ref = this.ref++;
    return new Promise((resolve) => {
      this.pending.set(ref, resolve);
      setTimeout(() => this.pending.delete(ref) && resolve(null), 15_000);
      this.send({ ...message, ref });
    });
  }

  private send(message: Record<string, unknown>) {
    if (this.client.socket.readyState === WebSocket.OPEN) this.client.send({ t: "sfu", ...message } as never);
  }
}
