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

  it("times a request from when it goes, not from when it was asked for", async () => {
    // Each takes 2.5 s: the last three wait a turn first, 5 s from being asked for, past a layer change's 4 s.
    slowSfu(2500);
    const sfu = new SfuApi("app", "secret");
    await expect(Promise.all(Array.from({ length: 8 }, () => sfu.updateTracks("s", [])))).resolves.toHaveLength(8);
  }, 20_000);

  it("tries a close once more when the SFU failed itself, and not when it refused", async () => {
    const answers = [500, 200, 400];
    const seen: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      const status = answers.shift()!;
      seen.push(status);
      return Response.json(status === 200 ? {} : { errorCode: status === 400 ? "bad" : undefined }, { status });
    });
    const sfu = new SfuApi("app", "secret");
    await sfu.closeTracks("s", ["0"]);
    expect(seen).toEqual([500, 200]);
    await expect(sfu.closeTracks("s", ["1"])).rejects.toMatchObject({ code: "bad" });
    expect(seen).toEqual([500, 200, 400]);
  });
});
