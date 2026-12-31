import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, uniqueRoom } from "./client";
import { signSfu } from "../src/sfu-token";

async function pair(room = uniqueRoom(), hours?: number) {
  const claims = hours === undefined ? {} : { hours };
  const ava = await Client.open(room, { name: "Ava", ...claims }, "&x=10&y=10");
  const welcome = await ava.next("welcome");
  const ben = await Client.open(room, { name: "Ben", ...claims }, "&x=12&y=10");
  const benId = (await ben.next("welcome")).self.id;
  await ava.next("player_joined");
  return { room, ava, avaId: welcome.self.id, ben, benId, welcome };
}

describe("meeting hours", () => {
  beforeEach(() => {
    let sessions = 0;
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://rtc.live.cloudflare.com/")) return realFetch(input, init);
      const path = new URL(request.url).pathname.replace("/v1/apps/test-app", "");
      const body = request.method === "GET" ? null : ((await request.json().catch(() => null)) as Record<string, unknown> | null);
      if (path === "/sessions/new") return Response.json({ sessionId: `session-${++sessions}` }, { status: 201 });
      if (path.endsWith("/tracks/new")) {
        const tracks = (body?.tracks as { location: string }[]).map((track, index) => ({ ...track, mid: String(index) }));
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

  it("tells everyone the office's hours when they walk in", async () => {
    const { welcome } = await pair(uniqueRoom(), 30);
    const now = new Date();
    expect(welcome.usage).toMatchObject({
      used: 0,
      allowance: 30 * 3600,
      live: 0,
      period: "month",
      paused: false,
      resetsAt: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
    });
  });

  it("stops counting a meeting whose people went without leaving it, as a restart lets them go", async () => {
    const { room } = await pair(uniqueRoom(), 30);
    await runInDurableObject(env.ROOM.getByName(room), async (instance, state) => {
      state.storage.sql.exec("INSERT INTO meeting_live (meeting, since) VALUES ('left-behind', ?)", Date.now() - 60_000);
      // As if its next turn had come: before it, the alarm only sees to cameras.
      state.storage.sql.exec("DELETE FROM room_state WHERE key = 'wake_at'");
      await (instance as unknown as { alarm(): Promise<void> }).alarm();
      expect(state.storage.sql.exec("SELECT meeting FROM meeting_live").toArray()).toEqual([]);
    });
  });

  it("counts a meeting only while two or more are in it", async () => {
    const { ava, ben } = await pair(uniqueRoom(), 30);
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ben.send({ t: "meeting_join", meeting: "main" });
    expect((await ava.next("meeting_usage")).usage).toMatchObject({ live: 1, paused: false });

    await new Promise((resolve) => setTimeout(resolve, 1100));
    ava.messages.length = 0;
    ben.send({ t: "meeting_leave" });
    const after = (await ava.next("meeting_usage")).usage;
    expect(after.live).toBe(0);
    expect(after.used).toBeGreaterThanOrEqual(1);
  });

  it("pauses video once the hours are used, and keeps the voices", async () => {
    // A plan of about two seconds, so the test doesn't wait a month.
    const { room, ava, avaId, ben } = await pair(uniqueRoom(), 0.0005);
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ben.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_joined");
    const session = await signSfu({ k: "s", sid: "s1", sub: avaId, room, exp: Date.now() + 60_000 }, env.TICKET_SECRET);
    ava.send({ t: "sfu", op: "tracks", session, kinds: ["mic", "camera"] });
    await ben.next("sfu"); // her tracks

    await new Promise((resolve) => setTimeout(resolve, 2200));
    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "grant", ref: 1, pull: [{ userId: avaId, kind: "camera", quality: "low" }] });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "error", code: "video_paused", ref: 1 });

    ben.messages.length = 0;
    ben.send({ t: "sfu", op: "grant", ref: 2, pull: [{ userId: avaId, kind: "mic" }] });
    expect(await ben.next("sfu")).toMatchObject({ op: "grant", ref: 2, pull: [{ userId: avaId, kind: "mic", s: "s1" }] });
  });

  it("gives each lobby copy eight video hours a day", async () => {
    const lobby = await Client.open(`lobby-${1000 + Math.floor(Math.random() * 9000)}`, { name: "Visitor", role: "guest" });
    const { usage } = await lobby.next("welcome");
    expect(usage).toMatchObject({ allowance: 8 * 3600, period: "day", paused: false });
  });
});
