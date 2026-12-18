import { afterEach, describe, expect, it, vi } from "vitest";
import { SfuApi } from "../src/sfu";

describe("SFU requests", () => {
  afterEach(() => vi.restoreAllMocks());

  /** An SFU that takes `ms` over each request, and records how many were out at once, in the order they went. */
  function slowSfu(ms: number) {
    const seen = { most: 0, out: 0, order: [] as string[] };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      seen.order.push(new URL(request.url).pathname.split("/").slice(-1)[0]);
      seen.most = Math.max(seen.most, ++seen.out);
      await new Promise((resolve) => setTimeout(resolve, ms));
      seen.out--;
      return Response.json({ sessionId: "s", tracks: [] });
    });
    return seen;
  }

  it("keeps at most five out at once, under the six Workers let wait for headers", async () => {
    const seen = slowSfu(50);
    const sfu = new SfuApi("app", "secret");
    await Promise.all(Array.from({ length: 14 }, () => sfu.newSession()));
    expect(seen.most).toBe(5);
    expect(seen.order).toHaveLength(14);
  });

  it("sends answers and closes ahead of subscriptions, and layer changes last", async () => {
    const seen = slowSfu(50);
    const sfu = new SfuApi("app", "secret");
    const all = [
      ...Array.from({ length: 5 }, () => sfu.newSession()),
      sfu.updateTracks("s", []),
      sfu.newTracks("s", [{ location: "remote", sessionId: "p", trackName: "mic" }]),
      sfu.renegotiate("s", "answer"),
      sfu.closeTracks("s", ["0"]),
    ];
    await Promise.all(all);
    expect(seen.order.slice(5)).toEqual(["renegotiate", "close", "new", "update"]);
  });

  it("times a request from when it goes, not from when it was asked for", async () => {
    // Each takes 2.5 s: the last three wait a turn first, 5 s from being asked for, past a layer change's 4 s.
    slowSfu(2500);
    const sfu = new SfuApi("app", "secret");
    await expect(Promise.all(Array.from({ length: 8 }, () => sfu.updateTracks("s", [])))).resolves.toHaveLength(8);
  }, 20_000);

  it("doesn't send a request that waited too long for its turn, and says so", async () => {
    const seen = slowSfu(2500);
    const sfu = new SfuApi("app", "secret");
    const all = await Promise.allSettled(Array.from({ length: 11 }, () => sfu.updateTracks("s", [])));
    // Five go at once, five more 2.5 s later; the eleventh would have gone at 5 s.
    expect(all.filter((one) => one.status === "rejected").map((one) => (one as PromiseRejectedResult).reason.code)).toEqual(["sfu_busy"]);
    expect(seen.order).toHaveLength(10);
  }, 20_000);

  it("tries a close that never went again, until it goes", async () => {
    const seen = slowSfu(2500);
    const sfu = new SfuApi("app", "secret");
    const busy = Array.from({ length: 10 }, () => sfu.closeTracks("s", ["0"]));
    const late = sfu.closeTracks("s", ["1"]);
    await Promise.all([...busy, late]);
    expect(seen.order.filter((path) => path === "close")).toHaveLength(11);
  }, 20_000);
});
