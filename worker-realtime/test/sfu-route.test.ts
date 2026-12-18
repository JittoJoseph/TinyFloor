import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signTicket } from "shared-protocol";
import { Client, ORIGIN, uniqueRoom } from "./client";

type Sfu = Record<string, unknown> & { op: string };

/** The first `sfu` message of that op since `after` messages. */
async function sfuOp(client: Client, op: string, after = 0, timeout = 2000): Promise<Sfu> {
  const start = Date.now();
  for (;;) {
    const found = client.messages.slice(after).find((message) => message.t === "sfu" && (message as unknown as Sfu).op === op);
    if (found) return found as unknown as Sfu;
    if (Date.now() - start > timeout) throw new Error(`No sfu ${op} within ${timeout}ms`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function route(op: string, body: unknown, origin = ORIGIN) {
  const response = await exports.default.fetch(`https://realtime.tinyfloor.com/sfu/${op}`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "text/plain" },
    body: JSON.stringify(body),
  });
  return { status: response.status, cors: response.headers.get("Access-Control-Allow-Origin"), body: (await response.json()) as Record<string, any> };
}

async function inMeeting(room = uniqueRoom()) {
  const ava = await Client.open(room, { name: "Ava" }, "&x=10&y=10");
  const avaId = (await ava.next("welcome")).self.id;
  const ben = await Client.open(room, { name: "Ben" }, "&x=12&y=10");
  const benId = (await ben.next("welcome")).self.id;
  for (const client of [ava, ben]) {
    client.send({ t: "meeting_join", meeting: "main" });
    await client.next("meeting_joined");
  }
  return { room, ava, avaId, ben, benId };
}

/** A grant from the room, asked for as a client does. */
async function grant(client: Client, ref: number, pull?: { userId: string; kind: string; quality?: string }[]) {
  const mark = client.messages.length;
  client.send({ t: "sfu", op: "grant", ref, ...(pull ? { pull } : {}) } as never);
  return sfuOp(client, "grant", mark).catch(() => sfuOp(client, "error", mark));
}

/** Publishes mic and camera through the route and tells the room, as a client does; returns the session token. */
async function publish(client: Client, ref: number) {
  const { grant: token } = await grant(client, ref);
  const published = await route("publish", { grant: token, sdp: "client-offer", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });
  expect(published.status).toBe(200);
  client.send({ t: "sfu", op: "tracks", session: published.body.session, kinds: ["mic", "camera"] } as never);
  return published.body.session as string;
}

describe("the SFU route", () => {
  let asked: { path: string; body: Record<string, any> | null }[];

  beforeEach(() => {
    asked = [];
    let sessions = 0;
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://rtc.live.cloudflare.com/")) return realFetch(input, init);
      const path = new URL(request.url).pathname.replace("/v1/apps/test-app", "");
      const body = request.method === "GET" ? null : ((await request.json().catch(() => null)) as Record<string, any> | null);
      asked.push({ path, body });
      if (path === "/sessions/new") return Response.json({ sessionId: `session-${++sessions}` }, { status: 201 });
      if (path.endsWith("/tracks/new")) {
        const tracks = (body?.tracks as { location: string }[]).map((track, index) => ({ ...track, mid: String(10 + index) }));
        const remote = tracks.some((track) => track.location === "remote");
        return Response.json({
          requiresImmediateRenegotiation: remote,
          sessionDescription: { type: remote ? "offer" : "answer", sdp: remote ? "sfu-offer" : "sfu-answer" },
          tracks,
        });
      }
      return Response.json({ requiresImmediateRenegotiation: false, tracks: [] });
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("refuses other sites, and requests without a grant or with a room ticket for one", async () => {
    const room = uniqueRoom();
    expect((await route("publish", {}, "https://elsewhere.test")).status).toBe(403);
    const none = await route("publish", { sdp: "x", tracks: [{ mid: "0", kind: "mic" }] });
    expect(none).toMatchObject({ status: 401, cors: ORIGIN });
    const ticket = await signTicket({ v: 1, room, sub: "someone", name: "A", character: "Adam", role: "member", cap: 20, exp: Date.now() + 60_000 }, env.TICKET_SECRET);
    expect((await route("publish", { grant: ticket, sdp: "x", tracks: [{ mid: "0", kind: "mic" }] })).status).toBe(401);
    expect((await route("answer", { session: ticket, sdp: "x" })).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("publishes, tells the meeting, and lets someone in it receive it, answering through the route", async () => {
    const { ava, avaId, ben } = await inMeeting();
    const benMark = ben.messages.length;
    await publish(ava, 1);
    expect(asked.map(({ path }) => path)).toEqual(["/sessions/new", "/sessions/session-1/tracks/new"]);
    expect(asked[1].body).toMatchObject({ sessionDescription: { type: "offer", sdp: "client-offer" }, tracks: [{ location: "local", mid: "0", trackName: "mic" }, { location: "local", mid: "1", trackName: "camera" }] });
    expect(await sfuOp(ben, "tracks", benMark)).toMatchObject({ userId: avaId, kinds: ["mic", "camera"], s: "session-1" });

    const given = await grant(ben, 2, [
      { userId: avaId, kind: "mic" },
      { userId: avaId, kind: "camera", quality: "low" },
    ]);
    expect(given).toMatchObject({ op: "grant", ref: 2, pull: [{ userId: avaId, kind: "mic", s: "session-1" }, { userId: avaId, kind: "camera", s: "session-1" }] });
    const pulled = await route("pull", { grant: given.grant });
    expect(pulled.status).toBe(200);
    expect(pulled.body).toMatchObject({ session: expect.any(String), sdp: "sfu-offer", failed: [] });
    expect(pulled.body.tracks.map((track: { kind: string; mid: string }) => `${track.kind}:${track.mid}`)).toEqual(["mic:10", "camera:11"]);
    expect(asked.at(-1)!.body!.tracks).toEqual([
      { location: "remote", sessionId: "session-1", trackName: "mic" },
      { location: "remote", sessionId: "session-1", trackName: "camera", simulcast: { preferredRid: "c", priorityOrdering: "none", ridNotAvailable: "asciibetical" } },
    ]);
    expect((await route("answer", { session: pulled.body.session, sdp: "client-answer" })).status).toBe(200);
    expect(asked.at(-1)).toEqual({ path: "/sessions/session-2/renegotiate", body: { sessionDescription: { type: "answer", sdp: "client-answer" } } });

    // A layer change goes only to the track the grant gave.
    const camera = pulled.body.tracks[1];
    const layer = await route("layer", { session: pulled.body.session, changes: [{ pull: camera.pull, quality: "high" }] });
    expect(layer.status).toBe(200);
    expect(asked.at(-1)!.body!.tracks).toEqual([
      { location: "remote", sessionId: "session-1", trackName: "camera", mid: "11", simulcast: { preferredRid: "a", priorityOrdering: "none", ridNotAvailable: "asciibetical" } },
    ]);
    const avaSession = (await route("publish", { grant: (await grant(ava, 3)).grant, sdp: "o", tracks: [{ mid: "0", kind: "mic" }] })).body.session;
    expect((await route("layer", { session: avaSession, changes: [{ pull: camera.pull, quality: "high" }] })).status).toBe(403);
  });

  it("grants only what's published in your meeting, and no more video than the cap", async () => {
    const { room, ava, avaId, ben, benId } = await inMeeting();
    expect(await grant(ben, 1, [{ userId: avaId, kind: "mic" }])).toMatchObject({ op: "error", code: "no_track", ref: 1 });
    await publish(ava, 1);
    await sfuOp(ben, "tracks");
    // Out of the meeting: nothing to receive.
    const outsider = await Client.open(room, { name: "Cal" });
    await outsider.next("welcome");
    expect(await grant(outsider, 1, [{ userId: avaId, kind: "mic" }])).toMatchObject({ op: "error", code: "not_in_meeting" });

    await runInDurableObject(env.ROOM.getByName(room), async (instance, state) => {
      const room = instance as unknown as { attachmentOf(socket: WebSocket): { userId: string; pulls?: unknown } };
      for (const socket of state.getWebSockets()) {
        const attachment = room.attachmentOf(socket);
        if (attachment.userId !== benId) continue;
        attachment.pulls = { sid: "x", subs: Array.from({ length: 9 }, (_, index) => ({ userId: `p${index}`, kind: "camera", mid: String(index), quality: "low", at: Date.now() })) };
      }
    });
    const capped = await grant(ben, 2, [
      { userId: avaId, kind: "mic" },
      { userId: avaId, kind: "camera" },
    ]);
    expect(capped).toMatchObject({ op: "grant", pull: [{ userId: avaId, kind: "mic" }], refused: [{ userId: avaId, kind: "camera", code: "too_much_video" }] });
  });

  it("won't take someone else's session as yours", async () => {
    const { ava, ben, benId } = await inMeeting();
    const avaSession = await publish(ava, 1);
    const mark = ben.messages.length;
    ben.send({ t: "sfu", op: "tracks", session: avaSession, kinds: ["mic"] } as never);
    expect(await sfuOp(ben, "error", mark)).toMatchObject({ code: "bad_request" });
    expect(ava.messages.some((message) => message.t === "sfu" && (message as unknown as Sfu).op === "tracks" && (message as unknown as Sfu).userId === benId)).toBe(false);
  });

  it("a new session: the meeting hears the old tracks went and the new ones came", async () => {
    const { ava, avaId, ben } = await inMeeting();
    await publish(ava, 1);
    await sfuOp(ben, "tracks");
    const mark = ben.messages.length;
    await publish(ava, 2);
    expect(await sfuOp(ben, "untracks", mark)).toMatchObject({ userId: avaId, kinds: ["mic", "camera"] });
    expect(await sfuOp(ben, "tracks", mark)).toMatchObject({ userId: avaId, kinds: ["mic", "camera"], s: "session-2" });
  });

  it("closes the video someone left with only after a grace, and not if they come back to it", async () => {
    const { room, ava, avaId, ben } = await inMeeting();
    await publish(ava, 1);
    await sfuOp(ben, "tracks");
    const given = await grant(ben, 2, [{ userId: avaId, kind: "camera" }]);
    const pulled = await route("pull", { grant: given.grant });
    ben.send({ t: "sfu", op: "pulled", session: pulled.body.session, items: [{ userId: avaId, kind: "camera", mid: "10", quality: "low" }] } as never);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = asked.length;
    ben.send({ t: "meeting_leave" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked.length).toBe(before);
    await runInDurableObject(env.ROOM.getByName(room), async (instance) => {
      expect((instance as unknown as { revoking: Map<string, unknown> }).revoking.has("session-2")).toBe(true);
    });
    // Back in, with the same receiving session: it isn't closed.
    ben.send({ t: "meeting_join", meeting: "main" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    ben.send({ t: "sfu", op: "pulled", session: pulled.body.session, items: [{ userId: avaId, kind: "camera", mid: "10", quality: "low" }] } as never);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await runInDurableObject(env.ROOM.getByName(room), async (instance) => {
      expect((instance as unknown as { revoking: Map<string, unknown> }).revoking.has("session-2")).toBe(false);
    });
  });
});
