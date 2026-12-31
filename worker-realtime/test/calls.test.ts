import { describe, expect, it, vi } from "vitest";
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { signSfu } from "../src/sfu-token";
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

describe("meetings", () => {
  async function seated(room = uniqueRoom()) {
    const { ava, avaId, ben, benId } = await pair(room);
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ben.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_joined");
    return { room, ava, avaId, ben, benId };
  }

  /** A session token, as the route hands one out for a session it made. */
  const session = (sid: string, sub: string, room: string) => signSfu({ k: "s", sid, sub, room, exp: Date.now() + 60_000 }, env.TICKET_SECRET);

  const sfuOf = (client: Client, op: string) =>
    client.messages.filter((message) => message.t === "sfu" && message.op === op) as unknown as Record<string, unknown>[];

  const layersOf = (client: Client) => (sfuOf(client, "layers").at(-1)?.rids as string[] | undefined)?.join("");

  it("tells the meeting what someone publishes, and a newcomer what's already published", async () => {
    const { room, ava, avaId, ben } = await seated();
    ava.send({ t: "sfu", op: "tracks", session: await session("s1", avaId, room), kinds: ["mic", "camera"] });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "tracks", userId: avaId, kinds: ["mic", "camera"], s: "s1" });

    const cara = await Client.open(room, { name: "Cara" });
    await cara.next("welcome");
    cara.send({ t: "meeting_join", meeting: "main" });
    await vi.waitFor(() => expect(sfuOf(cara, "tracks")).toContainEqual({ t: "sfu", op: "tracks", userId: avaId, kinds: ["mic", "camera"], s: "s1" }));

    // A screen stopped: just that goes.
    ben.messages.length = 0;
    ava.send({ t: "sfu", op: "tracks", session: await session("s1", avaId, room), kinds: ["mic"] });
    expect(await ben.next("sfu")).toEqual({ t: "sfu", op: "untracks", userId: avaId, kinds: ["camera"] });
  });

  it("tells a meeting of a connection made before joining, and forgets one closed", async () => {
    const room = uniqueRoom();
    const { ava, avaId, ben } = await pair(room);
    ben.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_joined");
    ava.send({ t: "sfu", op: "tracks", session: await session("ready", avaId, room), kinds: ["mic", "camera"] });
    await settle();
    expect(sfuOf(ben, "tracks")).toEqual([]);
    ava.send({ t: "meeting_join", meeting: "main" });
    await vi.waitFor(() => expect(sfuOf(ben, "tracks")).toEqual([{ t: "sfu", op: "tracks", userId: avaId, kinds: ["mic", "camera"], s: "ready" }]));

    // Out, the connection closed (it says it publishes nothing), and back in: nothing to tell.
    ava.send({ t: "meeting_leave" });
    ava.send({ t: "sfu", op: "tracks", session: await session("ready", avaId, room), kinds: [] });
    await settle();
    ben.messages.length = 0;
    ava.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_member_joined");
    await settle();
    expect(sfuOf(ben, "tracks")).toEqual([]);
  });

  it("shares who has their mic, camera and screen on, including with newcomers", async () => {
    const { room, ava, avaId, ben } = await seated();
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

  it("refuses media messages past the limit out loud, and never a letting go", async () => {
    const { ava } = await seated();
    for (let ref = 1; ref <= 17; ref++) ava.send({ t: "sfu", op: "grant", ref });
    ava.send({ t: "sfu", op: "unpull" });
    await vi.waitFor(() => expect(sfuOf(ava, "grant").length + sfuOf(ava, "error").length).toBe(17));
    expect(sfuOf(ava, "error")).toEqual([{ t: "sfu", op: "error", code: "too_many", ref: 17 }]);
  });

  it("tells a camera which of its layers anyone watches, and keeps them for someone talking", async () => {
    const { room, ava, avaId, ben, benId } = await seated();
    ava.send({ t: "sfu", op: "tracks", session: await session("s1", avaId, room), kinds: ["camera"] });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("c"));

    const mine = await session("r1", benId, room);
    ben.send({ t: "sfu", op: "pulled", session: mine, items: [{ userId: avaId, kind: "camera", mid: "4", quality: "medium" }] });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("bc"));
    // A layer back on: the viewers ask for it again themselves, once the SFU has it.
    expect(sfuOf(ben, "layers_back")).toEqual([{ t: "sfu", op: "layers_back", userId: avaId, rids: ["b"] }]);
    ben.send({ t: "sfu", op: "watch", userId: avaId, kind: "camera", quality: "high" });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("ac"));
    ben.send({ t: "sfu", op: "unpull", items: [{ userId: avaId, kind: "camera" }] });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("c"));

    // In a meeting the grid holds, a speaker is never shown above 360p: their 720p layer stays off.
    ava.send({ t: "speaking", on: true });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("bc"));
    // Stopped talking, they keep it a while: a phone or a board is about to show them at 360p.
    ava.send({ t: "speaking", on: false });
    await settle();
    expect(layersOf(ava)).toBe("bc");
  });

  it("lets a camera's layers go a minute after its person stopped talking, by the alarm, and nothing else with it", async () => {
    const { room, ava, avaId } = await seated();
    const stub = env.ROOM.getByName(room);
    const alarm = () => runInDurableObject(stub, (_, state) => state.storage.getAlarm());
    const regular = (await alarm())!;
    // Voices only: talk leaves nothing to come back to.
    ava.send({ t: "speaking", on: true });
    ava.send({ t: "speaking", on: false });
    await settle();
    expect(await alarm()).toBe(regular);

    ava.send({ t: "sfu", op: "tracks", session: await session("s1", avaId, room), kinds: ["camera"] });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("bc"));
    ava.send({ t: "speaking", on: true });
    ava.send({ t: "speaking", on: false });
    await settle();
    expect(layersOf(ava)).toBe("bc");
    const soon = (await alarm())!;
    expect(soon - Date.now()).toBeGreaterThan(50_000);
    expect(soon - Date.now()).toBeLessThanOrEqual(60_000);

    // A minute on, as if the room had slept through it.
    const live = await runInDurableObject(stub, (instance, state) => {
      const room = instance as unknown as { attachments: WeakMap<WebSocket, unknown> };
      for (const socket of state.getWebSockets()) {
        const kept = socket.deserializeAttachment() as { spokeAt?: number; trimAt?: number };
        if (kept.spokeAt) socket.serializeAttachment({ ...kept, spokeAt: kept.spokeAt - 61_000, trimAt: kept.trimAt! - 61_000 });
        room.attachments.delete(socket);
      }
      return state.storage.sql.exec("SELECT meeting, since FROM meeting_live").toArray();
    });
    await runDurableObjectAlarm(stub);
    await vi.waitFor(() => expect(layersOf(ava)).toBe("c"));
    // The meeting's clock wasn't settled for it, and has its own turn next.
    expect(await runInDurableObject(stub, (_, state) => state.storage.sql.exec("SELECT meeting, since FROM meeting_live").toArray())).toEqual(live);
    await vi.waitFor(async () => expect(await alarm()).toBeGreaterThan(soon));
  });

  it("keeps every layer for someone talking in a meeting past the grid", async () => {
    const { room, ava, avaId } = await seated();
    ava.send({ t: "sfu", op: "tracks", session: await session("s1", avaId, room), kinds: ["camera"] });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("c"));
    for (let i = 0; i < 8; i++) {
      const other = await Client.open(room, { name: `P${i}` });
      await other.next("welcome");
      other.send({ t: "meeting_join", meeting: "main" });
      await other.next("meeting_joined");
    }
    ava.send({ t: "speaking", on: true });
    await vi.waitFor(() => expect(layersOf(ava)).toBe("abc"));
  });
});
