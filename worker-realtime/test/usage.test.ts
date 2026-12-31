import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { dayOf, HOUR_MS } from "../src/usage";
import { Client, settle, uniqueRoom } from "./client";

interface UsageRow {
  peak_people: number;
  person_minutes: number;
  sfu_minutes: number;
}

const usageOf = (room: string) =>
  env.DB.prepare("SELECT peak_people, person_minutes, sfu_minutes FROM usage_daily WHERE day = ? AND office_id = ?")
    .bind(dayOf(Date.now()), room)
    .first<UsageRow>();

interface RoomWithAttachments {
  attachmentOf(socket: WebSocket): { joinedAt: number; meeting: string | null; meetingSince: number | null };
}

/** Pretends everyone arrived, and sat down, some minutes ago, in the room's own copy. */
const backdate = (room: string, joinedMinutesAgo: number, satMinutesAgo: number) =>
  runInDurableObject(env.ROOM.getByName(room), (instance, state) => {
    for (const socket of state.getWebSockets()) {
      const attachment = (instance as unknown as RoomWithAttachments).attachmentOf(socket);
      attachment.joinedAt = Date.now() - joinedMinutesAgo * 60_000;
      if (attachment.meeting) attachment.meetingSince = Date.now() - satMinutesAgo * 60_000;
    }
  });

describe("usage totals", () => {
  it("writes the day's peak, person minutes and meeting minutes when the room empties", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room);
    await ava.next("welcome");
    const ben = await Client.open(room);
    await ben.next("welcome");
    ben.send({ t: "meeting_join", meeting: "main" });
    await ben.next("meeting_joined");
    await backdate(room, 10, 4);

    ben.socket.close(1000, "bye");
    await ava.next("player_left");
    await settle();
    expect(await usageOf(room)).toBeNull(); // Ava is still there.

    ava.socket.close(1000, "bye");
    await vi.waitFor(async () => expect(await usageOf(room)).toEqual({ peak_people: 2, person_minutes: 20, sfu_minutes: 4 }), {
      timeout: 5000,
    });

    // Coming back later the same day adds to the row.
    const cara = await Client.open(room);
    await cara.next("welcome");
    await backdate(room, 3, 0);
    cara.socket.close(1000, "bye");
    await vi.waitFor(async () => expect(await usageOf(room)).toEqual({ peak_people: 2, person_minutes: 23, sfu_minutes: 4 }), {
      timeout: 5000,
    });
  }, 20_000);

  it("counts calls on the floor and the part with video, as people report them", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room);
    await ava.next("welcome");
    ava.send({ t: "call_usage", call: true, video: true });
    await settle();
    await runInDurableObject(env.ROOM.getByName(room), (instance, state) => {
      for (const socket of state.getWebSockets()) {
        const attachment = (
          instance as unknown as { attachmentOf(socket: WebSocket): { callSince?: number | null; videoSince?: number | null } }
        ).attachmentOf(socket);
        attachment.callSince = Date.now() - 30 * 60_000;
        attachment.videoSince = Date.now() - 10 * 60_000;
      }
    });
    // The video stops, the call goes on: only the video so far is counted as video.
    ava.send({ t: "call_usage", call: true, video: false });
    await settle();
    ava.socket.close(1000, "bye");
    await vi.waitFor(
      async () =>
        expect(
          await env.DB.prepare("SELECT call_minutes, call_video_minutes FROM usage_daily WHERE day = ? AND office_id = ?")
            .bind(dayOf(Date.now()), room)
            .first(),
        ).toEqual({ call_minutes: 30, call_video_minutes: 10 }),
      { timeout: 5000 },
    );
  }, 20_000);

  it("counts everyone's time on the hour, and only the rest of it when they leave", async () => {
    const room = uniqueRoom();
    const stub = env.ROOM.getByName(room);
    const ava = await Client.open(room);
    await ava.next("welcome");
    ava.send({ t: "call_usage", call: true, video: false });
    await settle();
    // An alarm is waiting for the next hour.
    const hour = Date.now() - (Date.now() % HOUR_MS);
    expect(await runInDurableObject(stub, (_, state) => state.storage.getAlarm())).toBe(hour + HOUR_MS);
    // Here since ninety minutes before this hour, in a call for the last thirty of them.
    await runInDurableObject(stub, (instance, state) => {
      for (const socket of state.getWebSockets()) {
        const attachment = (instance as unknown as { attachmentOf(socket: WebSocket): { joinedAt: number; callSince?: number | null } }).attachmentOf(socket);
        attachment.joinedAt = hour - 90 * 60_000;
        attachment.callSince = hour - 30 * 60_000;
      }
    });
    const written = () =>
      env.DB.prepare("SELECT day, person_minutes, call_minutes, people FROM usage_daily WHERE office_id = ? ORDER BY day").bind(room).all<{ day: string; person_minutes: number; call_minutes: number; people: number }>();
    // As if the hour had come.
    const onTheHour = async () => {
      await runInDurableObject(stub, (_, state) => void state.storage.sql.exec("DELETE FROM room_state WHERE key = 'wake_at'"));
      await runDurableObjectAlarm(stub);
    };
    await onTheHour();
    await vi.waitFor(async () => expect((await written()).results).toEqual([{ day: dayOf(hour - 1), person_minutes: 90, call_minutes: 30, people: 1 }]), { timeout: 5000 });

    // Woken again in the same hour, nothing is counted twice.
    await onTheHour();
    await settle();
    expect((await written()).results).toHaveLength(1);
    ava.socket.close(1000, "bye");
    const since = Math.floor((Date.now() - hour) / 60_000);
    await vi.waitFor(
      async () => {
        const rows = (await written()).results;
        const minutes = rows.reduce((sum, row) => sum + row.person_minutes, 0);
        expect(minutes).toBeGreaterThanOrEqual(90 + since);
        expect(minutes).toBeLessThanOrEqual(91 + since);
      },
      { timeout: 5000 },
    );
  }, 20_000);

  it("counts each person once a day, however often they come and go", async () => {
    const room = uniqueRoom();
    const people = async () => (await env.DB.prepare("SELECT people FROM usage_daily WHERE office_id = ?").bind(room).first<{ people: number }>())?.people;
    const ava = await Client.open(room, { sub: "ava-once" });
    const ben = await Client.open(room, { sub: "ben-once" });
    await ben.next("welcome");
    ben.socket.close(1000, "bye");
    ava.socket.close(1000, "bye");
    await vi.waitFor(async () => expect(await people()).toBe(2), { timeout: 5000 });
    const again = await Client.open(room, { sub: "ava-once" });
    await again.next("welcome");
    again.socket.close(1000, "bye");
    await settle();
    expect(await people()).toBe(2);
  }, 20_000);

  it("counts people removed by the room, in the lobby copy's own row", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room);
    await ava.next("welcome");
    await backdate(room, 6, 0);

    await exports.RealtimeAdmin.forgetOffice(room);
    await ava.closed();
    await vi.waitFor(async () => expect(await usageOf(room)).toEqual({ peak_people: 1, person_minutes: 6, sfu_minutes: 0 }), {
      timeout: 5000,
    });
  }, 20_000);
});
