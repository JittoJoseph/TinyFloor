import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env, runInDurableObject } from "cloudflare:test";
import { Client, settle, uniqueRoom } from "./client";

async function pair(room = uniqueRoom()) {
  const ava = await Client.open(room, { name: "Ava" }, "&x=10&y=10");
  const avaId = (await ava.next("welcome")).self.id;
  const ben = await Client.open(room, { name: "Ben" }, "&x=12&y=10");
  const benId = (await ben.next("welcome")).self.id;
  await ava.next("player_joined");
  return { room, ava, avaId, ben, benId };
}

describe("peer-to-peer call signalling", () => {
  it("relays to one person with the sender added", async () => {
    const { ava, avaId, ben, benId } = await pair();
    ava.send({ t: "call", kind: "signal", to: benId, data: { sdp: "offer" } });
    expect(await ben.next("call")).toEqual({ t: "call", kind: "signal", from: avaId, fromName: "Ava", data: { sdp: "offer" } });
  });

  it("ends the call when the other person isn't here", async () => {
    const { ava } = await pair();
    ava.send({ t: "call", kind: "invite", to: "nobody" });
    expect(await ava.next("call")).toEqual({ t: "call", kind: "end", from: "nobody", fromName: "" });
  });

  it("drops a signal for someone away rather than ending the call", async () => {
    const { ava, ben, benId } = await pair();
    ben.socket.close();
    await ava.next("player_left");
    ava.send({ t: "call", kind: "signal", to: benId, data: { signal: { media: { mic: false } } } });
    await settle();
    expect(ava.messages.filter((message) => message.t === "call")).toEqual([]);
    // A ring for them still ends at once.
    ava.send({ t: "call", kind: "invite", to: benId });
    expect(await ava.next("call")).toEqual({ t: "call", kind: "end", from: benId, fromName: "" });
  });
});

describe("meetings through the SFU", () => {
  let sfuRequests: { method: string; path: string; body: Record<string, unknown> | null }[];
  /** How long the SFU takes over an answer, and when each one was done. */
  let renegotiateMs = 0;
  let answered: number[];
  /** A track the SFU says isn't live yet, when asked for. */
  let missing: string | null = null;
  /** Requests to these paths time out. */
  let hang: string[] = [];

  beforeEach(() => {
    sfuRequests = [];
    renegotiateMs = 0;
    answered = [];
    missing = null;
    hang = [];
    let sessions = 0;
    // Sessions are named for this test, so a room's timer left from an earlier test isn't taken for this one's.
    const tag = `~${crypto.randomUUID().slice(0, 8)}`;
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://rtc.live.cloudflare.com/")) return realFetch(input, init);
      const raw = new URL(request.url).pathname.replace("/v1/apps/test-app", "");
      const text = request.method === "GET" ? "" : await request.text();
      if ((raw + text).replaceAll(tag, "").includes("~")) return Response.json({ requiresImmediateRenegotiation: false, tracks: [] });
      const path = raw.replaceAll(tag, "");
      const body = text ? ((JSON.parse(text.replaceAll(tag, "")) as Record<string, unknown> | null) ?? null) : null;
      sfuRequests.push({ method: request.method, path, body });
      if (hang.includes(path)) throw new DOMException("The operation timed out.", "TimeoutError");
      if (path.endsWith("/renegotiate")) {
        await new Promise((resolve) => setTimeout(resolve, renegotiateMs));
        answered.push(sfuRequests.length);
      }

      if (path === "/sessions/new") return Response.json({ sessionId: `session-${++sessions}${tag}` }, { status: 201 });
      if (path.endsWith("/tracks/new")) {
        const tracks = (body?.tracks as { location: string; trackName: string }[]).map((track, index) =>
          track.location === "remote" && track.trackName === missing
            ? { ...track, errorCode: "not_found_track_error", errorDescription: "Track not found on remote peer" }
            : { ...track, mid: String(index) },
        );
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

  async function seated(room = uniqueRoom()) {
    const { ava, avaId, ben, benId } = await pair(room);
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ben.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_joined");
    return { ava, avaId, ben, benId };
  }

  it("publishes tracks and tells the others at the table", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "client-offer", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });

    expect(await ava.next("sfu")).toEqual({ t: "sfu", op: "published", sdp: "sfu-answer" });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "tracks", userId: avaId, kinds: ["mic", "camera"] });
    expect(sfuRequests[0].path).toBe("/sessions/new");
    expect(sfuRequests[1]).toMatchObject({
      path: "/sessions/session-1/tracks/new",
      body: {
        sessionDescription: { type: "offer", sdp: "client-offer" },
        tracks: [
          { location: "local", mid: "0", trackName: "mic" },
          { location: "local", mid: "1", trackName: "camera" },
        ],
      },
    });
  });

  it("subscribes to another member's camera at the chosen quality, then renegotiates", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "client-offer", tracks: [{ mid: "0", kind: "camera" }] });
    await ben.next("sfu");
    ben.messages.length = 0;

    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "low" }] });
    expect(await ben.next("sfu")).toEqual({
      t: "sfu",
      op: "offer",
      sdp: "sfu-offer",
      tracks: [{ userId: avaId, kind: "camera", mid: "0" }],
    });
    const subscribe = sfuRequests.find((request) => request.path === "/sessions/session-2/tracks/new");
    expect(subscribe?.body?.tracks).toEqual([
      {
        location: "remote",
        sessionId: "session-1",
        trackName: "camera",
        simulcast: { preferredRid: "c", priorityOrdering: "none", ridNotAvailable: "asciibetical" },
      },
    ]);

    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    ben.send({ t: "sfu", op: "quality", userId: avaId, kind: "camera", mid: "0", quality: "high" });
    await vi.waitFor(() => {
      expect(sfuRequests).toContainEqual({
        method: "PUT",
        path: "/sessions/session-2/renegotiate",
        body: { sessionDescription: { type: "answer", sdp: "client-answer" } },
      });
      expect(sfuRequests.find((request) => request.path.endsWith("/tracks/update"))?.body?.tracks).toEqual([
        expect.objectContaining({ sessionId: "session-1", mid: "0", simulcast: expect.objectContaining({ preferredRid: "a" }) }),
      ]);
    }, { timeout: 5000 });
  });

  it("won't let someone watch a meeting they aren't in", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { name: "Ava" });
    const avaId = (await ava.next("welcome")).self.id;
    const eve = await Client.open(room, { name: "Eve" });
    await eve.next("welcome");
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await ava.next("sfu");

    eve.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera" }] });
    expect(await eve.next("sfu")).toEqual({ t: "sfu", op: "error", code: "not_in_meeting" });

    eve.send({ t: "meeting_start", name: "Other" });
    await eve.next("meeting_joined");
    eve.messages.length = 0;
    eve.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera" }] });
    expect(await eve.next("sfu")).toEqual({ t: "sfu", op: "error", code: "no_tracks" });
  });

  it("tells a newcomer what is already published in the meeting", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { name: "Ava" });
    const avaId = (await ava.next("welcome")).self.id;
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }] });
    await ava.next("sfu");

    const ben = await Client.open(room, { name: "Ben" });
    await ben.next("welcome");
    ben.send({ t: "meeting_join", meeting: "main" });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "tracks", userId: avaId, kinds: ["mic"] });
  });

  it("sets up the connection before joining, and tells the meeting of it on joining", async () => {
    const room = uniqueRoom();
    const { ava, avaId, ben } = await seated(room);
    const cara = await Client.open(room, { name: "Cara" });
    const caraId = (await cara.next("welcome")).self.id;
    cara.send({ t: "sfu", op: "publish", sdp: "client-offer", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });
    expect(await cara.next("sfu")).toEqual({ t: "sfu", op: "published", sdp: "sfu-answer" });
    // Nobody hears of it until Cara is in, and she can't watch anyone before then either.
    cara.messages.length = 0;
    cara.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "mic" }] });
    expect(await cara.next("sfu")).toEqual({ t: "sfu", op: "error", code: "not_in_meeting" });
    expect(ben.messages.some((message) => message.t === "sfu" && message.op === "tracks")).toBe(false);

    ava.messages.length = 0;
    cara.send({ t: "meeting_join", meeting: "main" });
    await cara.next("meeting_joined");
    expect(await ava.next("sfu")).toEqual({ t: "sfu", op: "tracks", userId: caraId, kinds: ["mic", "camera"] });
    // The same session, not a new one.
    expect(sfuRequests.filter((request) => request.path === "/sessions/new")).toHaveLength(1);
  });

  it("forgets a connection made ahead when it's dropped, and won't take a screen before joining", async () => {
    const room = uniqueRoom();
    const { ava } = await seated(room);
    const cara = await Client.open(room, { name: "Cara" });
    await cara.next("welcome");
    cara.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "2", kind: "screen" }] });
    expect(await cara.next("sfu")).toEqual({ t: "sfu", op: "error", code: "bad_request" });

    cara.messages.length = 0;
    cara.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }] });
    await cara.next("sfu");
    cara.send({ t: "sfu", op: "drop" });
    await vi.waitFor(() => expect(sfuRequests.some((request) => request.path.endsWith("/tracks/close"))).toBe(true));

    // Joining afterwards starts over: a new session, and nothing announced until it publishes.
    ava.messages.length = 0;
    cara.send({ t: "meeting_join", meeting: "main" });
    await cara.next("meeting_joined");
    expect(ava.messages.some((message) => message.t === "sfu" && message.op === "tracks")).toBe(false);
    cara.messages.length = 0;
    cara.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }] });
    await cara.next("sfu");
    expect(sfuRequests.filter((request) => request.path === "/sessions/new")).toHaveLength(2);
  });

  it("passes on what someone has on without waiting for the SFU to answer them", async () => {
    const { ava, benId, ben } = await seated();
    renegotiateMs = 3000;
    ben.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }] });
    await ben.next("sfu");
    ben.send({ t: "sfu", op: "answer", sdp: "slow" });
    const sent = Date.now();
    ben.send({ t: "sfu", op: "media", mic: true, camera: true, screen: false });
    await vi.waitFor(() => expect(ava.messages).toContainEqual({ t: "sfu", op: "media", userId: benId, mic: true, camera: true, screen: false }), {
      timeout: 2000,
    });
    expect(Date.now() - sent).toBeLessThan(renegotiateMs);
  });

  it("shares who has their mic, camera and screen on, including with newcomers", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { name: "Ava" });
    const avaId = (await ava.next("welcome")).self.id;
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    const ben = await Client.open(room, { name: "Ben" });
    await ben.next("welcome");
    ben.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_joined");

    ava.send({ t: "sfu", op: "media", mic: true, camera: false, screen: false });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "media", userId: avaId, mic: true, camera: false, screen: false });

    const cara = await Client.open(room, { name: "Cara" });
    await cara.next("welcome");
    cara.send({ t: "meeting_join", meeting: "main" });
    expect(await cara.next("sfu")).toEqual({ t: "sfu", op: "media", userId: avaId, mic: true, camera: false, screen: false });

    // Said again unchanged (the client does, now and then): nobody is told again.
    ben.messages.length = 0;
    ava.send({ t: "sfu", op: "media", mic: true, camera: false, screen: false });
    ava.send({ t: "sfu", op: "media", mic: false, camera: false, screen: false });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "media", userId: avaId, mic: false, camera: false, screen: false });
    expect(ben.messages.filter((message) => message.t === "sfu")).toHaveLength(1);
  });

  it("closes a member's tracks when they leave the meeting", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "screen" }] });
    await ben.next("sfu");
    ben.messages.length = 0;

    ava.send({ t: "sfu", op: "unpublish", kinds: ["screen"] });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "untracks", userId: avaId, kinds: ["screen"] });
    ben.messages.length = 0;

    ava.send({ t: "meeting_leave" });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "gone", userId: avaId });
    await settle();
    const closes = sfuRequests.filter((request) => request.path.endsWith("/tracks/close"));
    expect(closes.map((request) => request.body)).toEqual([
      { tracks: [{ mid: "1" }], force: true },
      { tracks: [{ mid: "0" }], force: true },
    ]);
  });

  it("lets someone leave a meeting however many actions they've just used", async () => {
    const { ava, avaId, ben } = await seated();
    // Past the room's per-second allowance of actions (and the extra a fresh connection gets).
    for (let i = 0; i < 20; i++) ava.send({ t: "meeting_react", emoji: "👍" });
    await settle();
    ben.messages.length = 0;
    ava.send({ t: "meeting_leave" });
    expect(await ben.next("meeting_member_left")).toEqual({ t: "meeting_member_left", id: avaId });
  });

  it("lets a stop in talking through however often they've just started and stopped", async () => {
    const { ava, avaId, ben } = await seated();
    for (const on of [true, false, true, true, false]) ava.send({ t: "speaking", on });
    await settle();
    const said = ben.messages.filter((message) => message.t === "speaking" && message.id === avaId);
    expect(said.at(-1)).toEqual({ t: "speaking", id: avaId, on: false });
  });

  it("refuses SFU requests past the limit out loud, and never an answer or a letting go", async () => {
    const { ava } = await seated();
    for (let ref = 1; ref <= 17; ref++) ava.send({ t: "sfu", op: "quality", ref } as never);
    ava.send({ t: "sfu", op: "unsubscribe", mids: ["9"] } as never);
    const errors = () => ava.messages.flatMap((message) => (message.t === "sfu" && message.op === "error" ? [[message.ref, message.code]] : []));
    await vi.waitFor(() => expect(errors()).toHaveLength(18), { timeout: 8000 });
    const codes = errors();
    expect(codes.filter(([, code]) => code === "too_many")).toEqual([[17, "too_many"]]);
    expect(codes.filter(([, code]) => code === "bad_request")).toHaveLength(17);
  });

  it("closes a connection made ready ahead of joining when its person connects again", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ready-ahead" });
    await ava.next("welcome");
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });
    await ava.next("sfu");
    const again = await Client.open(room, { sub: "ready-ahead" });
    await again.next("welcome");
    await settle();
    const closes = sfuRequests.filter((request) => request.path.endsWith("/tracks/close"));
    expect(closes.map((request) => request.body)).toEqual([{ tracks: [{ mid: "0" }, { mid: "1" }], force: true }]);
  });

  it("asks for layers by their names, a, b, c, so the SFU steps down through them in order", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "medium" }] });
    await ben.next("sfu");
    const subscribe = sfuRequests.find((request) => request.path === "/sessions/session-2/tracks/new");
    expect((subscribe?.body?.tracks as { simulcast: unknown }[])[0].simulcast).toEqual({ preferredRid: "b", priorityOrdering: "none", ridNotAvailable: "asciibetical" });

    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    ben.send({ t: "sfu", op: "quality", userId: avaId, kind: "camera", mid: "0", quality: "high" });
    await vi.waitFor(() => {
      expect(sfuRequests.find((request) => request.path.endsWith("/tracks/update"))?.body?.tracks).toEqual([
        expect.objectContaining({ simulcast: expect.objectContaining({ preferredRid: "a" }) }),
      ]);
    }, { timeout: 5000 });
  });

  it("tells a camera which of its layers anyone watches, and keeps them all for someone talking", async () => {
    const { ava, avaId, ben } = await seated();
    const layers = () =>
      ava.messages
        .filter((message) => message.t === "sfu" && message.op === "layers")
        .map((message) => (message as { rids: string[] }).rids.join(""))
        .at(-1);
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await vi.waitFor(() => expect(layers()).toBe("c"));

    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "medium" }] });
    await vi.waitFor(() => expect(layers()).toBe("bc"));
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    ben.send({ t: "sfu", op: "quality", userId: avaId, kind: "camera", mid: "0", quality: "high" });
    await vi.waitFor(() => expect(layers()).toBe("ac"));
    ben.send({ t: "sfu", op: "unsubscribe", mids: ["0"] });
    await vi.waitFor(() => expect(layers()).toBe("c"));

    // In a meeting the grid holds, a speaker is never shown above 360p: their 720p layer stays off.
    ava.send({ t: "speaking", on: true });
    await vi.waitFor(() => expect(layers()).toBe("bc"));
    // Stopped talking, they keep it a while: a phone or a board is about to show them at 360p.
    ava.send({ t: "speaking", on: false });
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "low" }] });
    await ben.next("sfu");
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    await vi.waitFor(() => expect(answered.length).toBeGreaterThan(1));
    expect(layers()).toBe("bc");
  });

  it("keeps every layer for someone talking in a meeting past the grid", async () => {
    const room = uniqueRoom();
    const { ava } = await seated(room);
    const layers = () =>
      ava.messages
        .filter((message) => message.t === "sfu" && message.op === "layers")
        .map((message) => (message as { rids: string[] }).rids.join(""))
        .at(-1);
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await vi.waitFor(() => expect(layers()).toBe("c"));
    for (let i = 0; i < 8; i++) {
      const other = await Client.open(room, { name: `P${i}` });
      await other.next("welcome");
      other.send({ t: "meeting_join", meeting: "main" });
      await other.next("meeting_joined");
    }
    ava.send({ t: "speaking", on: true });
    await vi.waitFor(() => expect(layers()).toBe("abc"));
  });

  it("asks the SFU again for a layer once it is back on, so a viewer doesn't stay on the one it fell back to", async () => {
    const { ava, avaId, ben } = await seated();
    const layers = () =>
      ava.messages
        .filter((message) => message.t === "sfu" && message.op === "layers")
        .map((message) => (message as { rids: string[] }).rids.join(""))
        .at(-1);
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await vi.waitFor(() => expect(layers()).toBe("c"));
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "medium" }] });
    await vi.waitFor(() => expect(layers()).toBe("bc"));
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    // Another test's timers can land here too: only this request is looked for.
    const askedAgain = () =>
      sfuRequests.filter(
        (request) =>
          request.path === "/sessions/session-2/tracks/update" &&
          (request.body?.tracks as { mid: string; simulcast?: { preferredRid: string } }[])?.some((track) => track.mid === "0" && track.simulcast?.preferredRid === "b"),
      );
    const asked = Date.now();
    await vi.waitFor(() => expect(askedAgain()).toHaveLength(1), { timeout: 15_000, interval: 200 });
    // Not at once: only once the layer has had time to reach the SFU.
    const first = Date.now();
    expect(first - asked).toBeGreaterThan(7000);
    // And once more a while later, in case the layer was slower or that request failed.
    await vi.waitFor(() => expect(askedAgain()).toHaveLength(2), { timeout: 20_000, interval: 200 });
    expect(Date.now() - first).toBeGreaterThan(12_000);
  }, 40_000);

  it("still asks again for a layer turned back on after the room hibernated", async () => {
    const room = uniqueRoom();
    const { ava, avaId, ben } = await seated(room);
    const layers = () =>
      ava.messages
        .filter((message) => message.t === "sfu" && message.op === "layers")
        .map((message) => (message as { rids: string[] }).rids.join(""))
        .at(-1);
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await vi.waitFor(() => expect(layers()).toBe("c"));
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "low" }] });
    await ben.next("sfu");
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    await settle();
    // What the room held in memory is gone, as after hibernating; the sockets keep what was saved on them.
    await runInDurableObject(env.ROOM.getByName(room), (instance) => {
      const memory = instance as unknown as { attachments: WeakMap<object, unknown> };
      memory.attachments = new WeakMap();
    });
    const asked = Date.now();
    ben.send({ t: "sfu", op: "quality", userId: avaId, kind: "camera", mid: "0", quality: "medium" });
    await vi.waitFor(() => expect(layers()).toBe("bc"));
    const askedAgain = () =>
      sfuRequests.filter(
        (request) =>
          request.path === "/sessions/session-2/tracks/update" &&
          (request.body?.tracks as { mid: string; simulcast?: { preferredRid: string } }[])?.some((track) => track.mid === "0" && track.simulcast?.preferredRid === "b"),
      );
    // The quality change itself, then the same request again once the layer has had time to come back.
    await vi.waitFor(() => expect(askedAgain()).toHaveLength(2), { timeout: 15_000, interval: 200 });
    expect(Date.now() - asked).toBeGreaterThan(7000);
  }, 20_000);

  it("keeps a shared screen on the layer asked for, whatever the SFU thinks of the bandwidth", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "screen" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "screen", quality: "high" }] });
    await ben.next("sfu");
    const subscribe = sfuRequests.find((request) => request.path === "/sessions/session-2/tracks/new");
    expect((subscribe?.body?.tracks as { simulcast: unknown }[])[0].simulcast).toEqual({ preferredRid: "a", priorityOrdering: "none", ridNotAvailable: "none" });
  });

  it("gives the SFU an answer before the next request from the same person", async () => {
    const { ava, avaId, ben } = await seated();
    const offerFor = (kind: string) =>
      vi.waitFor(() => {
        const offer = ben.messages.find((message) => message.t === "sfu" && message.op === "offer" && message.tracks[0]?.kind === kind);
        if (!offer) throw new Error(`no offer for the ${kind} yet`);
        return offer;
      }, { timeout: 3000 });
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "mic" }] });
    await offerFor("mic");
    renegotiateMs = 300;
    // Back to back, as the browser sends them.
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "high" }] });
    await offerFor("camera");
    const asked = sfuRequests.findLastIndex((request) => request.path === "/sessions/session-2/tracks/new");
    expect(answered).toHaveLength(1);
    // The answer was done (with nothing asked of the SFU since) before the camera was asked for.
    expect(answered[0]).toBeLessThanOrEqual(asked);
  });

  it("holds someone's next request while their answer to an offer is still out", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "low" }] });
    await ben.next("sfu");
    // A quality change sent before the answer, as the browser can: the SFU would refuse it while its offer is out.
    ben.send({ t: "sfu", op: "quality", userId: avaId, kind: "camera", mid: "0", quality: "high" });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const updates = () => sfuRequests.filter((request) => request.path === "/sessions/session-2/tracks/update");
    expect(updates()).toHaveLength(0);
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    await vi.waitFor(() => expect(updates()).toHaveLength(1), { timeout: 3000 });
    const renegotiated = sfuRequests.findIndex((request) => request.path === "/sessions/session-2/renegotiate");
    expect(renegotiated).toBeGreaterThan(-1);
    expect(renegotiated).toBeLessThan(sfuRequests.indexOf(updates()[0]));
  });

  it("sends each reply back with its request's ref", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", ref: 7, sdp: "o", tracks: [{ mid: "0", kind: "camera" }] } as never);
    expect(await ava.next("sfu")).toEqual({ t: "sfu", op: "published", ref: 7, sdp: "sfu-answer" });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", ref: 3, tracks: [{ userId: avaId, kind: "camera", quality: "low" }] } as never);
    expect(await ben.next("sfu")).toMatchObject({ op: "offer", ref: 3 });
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "quality", ref: 4, userId: "nobody", kind: "camera", mid: "0", quality: "high" } as never);
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "error", code: "bad_request", ref: 4 });
  });

  it("holds the next request until a slow answer is taken, past the time an unanswered offer is waited for", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "camera", quality: "low" }] });
    await ben.next("sfu");
    renegotiateMs = 5000;
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    ben.send({ t: "sfu", op: "quality", userId: avaId, kind: "camera", mid: "0", quality: "high" });
    const update = () => sfuRequests.findIndex((request) => request.path === "/sessions/session-2/tracks/update");
    await vi.waitFor(() => expect(update()).toBeGreaterThan(-1), { timeout: 8000, interval: 100 });
    expect(answered).toHaveLength(1);
    expect(answered[0]).toBeLessThanOrEqual(update());
  }, 12_000);

  it("closes what others received of someone who leaves", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "mic" }] });
    await ben.next("sfu");
    ben.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    await vi.waitFor(() => expect(answered).toHaveLength(1));
    ava.send({ t: "meeting_leave" });
    await vi.waitFor(() =>
      expect(sfuRequests.filter((request) => request.path === "/sessions/session-2/tracks/close").map((request) => request.body)).toEqual([
        { tracks: [{ mid: "0" }], force: true },
      ]),
    );
  });

  it("offers what the SFU could give and names the rest, when only some tracks are live", async () => {
    const { ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });
    await ben.next("sfu");
    ben.messages.length = 0;
    missing = "camera";
    ben.send({ t: "sfu", op: "subscribe", tracks: [{ userId: avaId, kind: "mic" }, { userId: avaId, kind: "camera", quality: "low" }] });
    expect(await ben.next("sfu")).toEqual({
      t: "sfu",
      op: "offer",
      sdp: "sfu-offer",
      tracks: [{ userId: avaId, kind: "mic", mid: "0" }],
      failed: [{ userId: avaId, kind: "camera", code: "not_found_track_error" }],
    });
  });

  it("caps how much video one person is sent at once", async () => {
    const room = uniqueRoom();
    const viewer = await Client.open(room, { name: "Viewer" });
    await viewer.next("welcome");
    viewer.send({ t: "meeting_join", meeting: "main" });
    await viewer.next("meeting_joined");

    const cameras: string[] = [];
    for (let index = 0; index < 11; index++) {
      const someone = await Client.open(room, { name: `Cam ${index}` });
      cameras.push((await someone.next("welcome")).self.id);
      someone.send({ t: "meeting_join", meeting: "main" });
      await someone.next("meeting_joined");
      someone.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "camera" }, { mid: "1", kind: "mic" }] });
      await someone.next("sfu");
    }
    await settle();
    viewer.messages.length = 0;

    viewer.send({
      t: "sfu",
      op: "subscribe",
      tracks: cameras.flatMap((userId) => [
        { userId, kind: "camera" as const, quality: "low" as const },
        { userId, kind: "mic" as const },
      ]),
    });
    const offer = await viewer.next("sfu");
    expect(offer).toMatchObject({ op: "offer" });
    const sent = (offer as { tracks: { kind: string }[] }).tracks;
    expect(sent.filter((track) => track.kind === "camera")).toHaveLength(9);
    expect(sent.filter((track) => track.kind === "mic")).toHaveLength(11);

    viewer.messages.length = 0;
    viewer.send({ t: "sfu", op: "answer", sdp: "client-answer" });
    viewer.send({ t: "sfu", op: "subscribe", tracks: [{ userId: cameras[10], kind: "camera", quality: "low" }] });
    expect(await viewer.next("sfu")).toEqual({ t: "sfu", op: "error", code: "too_much_video" });
  });

  describe("with a receiving connection apart", () => {
    /** Ava and Ben at the table, each publishing a voice and a camera: Ava on session-1, Ben on session-2. */
    async function publishing() {
      const room = uniqueRoom();
      const { ava, avaId, ben, benId } = await seated(room);
      for (const client of [ava, ben]) {
        client.send({ t: "sfu", op: "publish", sdp: "o", tracks: [{ mid: "0", kind: "mic" }, { mid: "1", kind: "camera" }] });
        await sfuReply(client, "published");
      }
      await settle();
      ava.messages.length = 0;
      ben.messages.length = 0;
      sfuRequests.length = 0;
      return { ava, avaId, ben, benId };
    }

    /** The next SFU message (of that op), taken off the list. */
    async function sfuReply(client: Client, op?: string) {
      const match = (message: (typeof client.messages)[number]) => message.t === "sfu" && (!op || message.op === op);
      await vi.waitFor(() => expect(client.messages.some(match)).toBe(true));
      return client.messages.splice(client.messages.findIndex(match), 1)[0];
    }

    it("says so on arrival", async () => {
      const ava = await Client.open(uniqueRoom(), { name: "Ava" });
      expect((await ava.next("welcome")).sfuRecv).toBe(true);
    });

    it("receives on a session of its own, numbered as the client numbers it", async () => {
      const { avaId, ben } = await publishing();
      ben.send({ t: "sfu", op: "subscribe", ref: 1, recv: 1, tracks: [{ userId: avaId, kind: "mic" }] });
      expect(await sfuReply(ben)).toEqual({ t: "sfu", op: "offer", sdp: "sfu-offer", ref: 1, recv: 1, tracks: [{ userId: avaId, kind: "mic", mid: "0" }] });
      ben.send({ t: "sfu", op: "answer", recv: 1, sdp: "client-answer" });
      await vi.waitFor(() => expect(sfuRequests.map((request) => request.path)).toContain("/sessions/session-3/renegotiate"));
      expect(sfuRequests.map((request) => request.path)).toEqual(["/sessions/new", "/sessions/session-3/tracks/new", "/sessions/session-3/renegotiate"]);
    });

    it("replaces only that session when the SFU loses its offer, and what Ben sends carries on", async () => {
      const { ava, avaId, ben } = await publishing();
      ben.send({ t: "sfu", op: "subscribe", ref: 1, recv: 1, tracks: [{ userId: avaId, kind: "mic" }] });
      await sfuReply(ben);
      ben.send({ t: "sfu", op: "answer", recv: 1, sdp: "client-answer" });
      hang = ["/sessions/session-3/tracks/new"];
      ben.send({ t: "sfu", op: "subscribe", ref: 2, recv: 1, tracks: [{ userId: avaId, kind: "camera" }] });
      expect(await sfuReply(ben)).toEqual({ t: "sfu", op: "error", code: "session_error", ref: 2, recv: 1 });

      // Whatever still comes for the broken one goes nowhere near the SFU.
      const before = sfuRequests.length;
      ben.send({ t: "sfu", op: "quality", ref: 3, recv: 1, userId: avaId, kind: "camera", mid: "0", quality: "high" });
      ben.send({ t: "sfu", op: "unsubscribe", recv: 1, mids: ["0"] });
      await settle();
      expect(sfuRequests.length).toBe(before);

      ben.send({ t: "sfu", op: "subscribe", ref: 4, recv: 2, tracks: [{ userId: avaId, kind: "mic" }, { userId: avaId, kind: "camera" }] });
      expect(await sfuReply(ben)).toMatchObject({ op: "offer", ref: 4, recv: 2, tracks: [{ kind: "mic" }, { kind: "camera" }] });
      const paths = sfuRequests.slice(before).map((request) => request.path);
      expect(paths).toEqual(["/sessions/new", "/sessions/session-4/tracks/new"]);
      // Nothing was closed, and Ava was told nothing: Ben's voice and camera never stopped.
      expect(sfuRequests.some((request) => request.path.endsWith("/tracks/close"))).toBe(false);
      expect(ava.messages.filter((message) => message.t === "sfu")).toEqual([]);
    });

    it("stops waiting for an answer to an offer sent to a connection since replaced", async () => {
      const { avaId, ben } = await publishing();
      ben.send({ t: "sfu", op: "subscribe", ref: 1, recv: 1, tracks: [{ userId: avaId, kind: "mic" }] });
      await sfuReply(ben);
      // No answer: the client closed that connection.
      const asked = Date.now();
      ben.send({ t: "sfu", op: "subscribe", ref: 2, recv: 2, tracks: [{ userId: avaId, kind: "mic" }] });
      expect(await sfuReply(ben)).toMatchObject({ op: "offer", ref: 2, recv: 2 });
      expect(Date.now() - asked).toBeLessThan(2000);
    });

    it("closes both sessions when its person leaves", async () => {
      const { avaId, ben } = await publishing();
      ben.send({ t: "sfu", op: "subscribe", ref: 1, recv: 1, tracks: [{ userId: avaId, kind: "mic" }] });
      await sfuReply(ben);
      ben.send({ t: "sfu", op: "answer", recv: 1, sdp: "a" });
      ben.send({ t: "meeting_leave" });
      await vi.waitFor(() => {
        const closes = sfuRequests.filter((request) => request.path.endsWith("/tracks/close"));
        expect(closes.map((request) => request.path).sort()).toEqual(["/sessions/session-2/tracks/close", "/sessions/session-3/tracks/close"]);
      });
    });
  });
});
