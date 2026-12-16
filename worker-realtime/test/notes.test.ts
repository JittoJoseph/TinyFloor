import { describe, expect, it } from "vitest";
import { Client, settle, uniqueRoom } from "./client";

describe("status notes", () => {
  it("walks in with the note the ticket carries, and everyone sees it", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");

    const note = { icon: "lunch" as const, text: "Lunch", until: null };
    const ben = await Client.open(room, { sub: "ben", note });
    const welcome = await ben.next("welcome");
    expect(welcome.self.note).toEqual(note);
    expect((await ava.next("player_joined")).player.note).toEqual(note);
  });

  it("passes a changed note on, cleaned, and a cleared one", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    ava.send({ t: "note", note: { icon: "focus", text: "  Heads   down ", until: null } });
    expect(await ben.next("note")).toEqual({ t: "note", id: "ava", note: { icon: "focus", text: "Heads down", until: null } });

    ben.messages.length = 0;
    ava.send({ t: "note", note: null });
    expect(await ben.next("note")).toEqual({ t: "note", id: "ava", note: null });
  });

  it("carries names and notes in any script through to the room", async () => {
    const room = uniqueRoom();
    const li = await Client.open(room, { sub: "li", name: "李小龙", note: { icon: "code", text: "Café, à bientôt", until: null } });
    const welcome = await li.next("welcome");
    expect(welcome.self.name).toBe("李小龙");
    expect(welcome.self.note).toEqual({ icon: "code", text: "Café, à bientôt", until: null });
  });

  it("leaves out a note that has already ended", async () => {
    const room = uniqueRoom();
    const ben = await Client.open(room, { sub: "ben", note: { icon: "away", text: "Back soon", until: Date.now() - 1000 } });
    const welcome = await ben.next("welcome");
    expect(welcome.self.note).toBeNull();
  });

  it("takes no note from a guest", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const gil = await Client.open(room, { sub: "gil", role: "guest" });
    await gil.next("welcome");

    gil.send({ t: "note", note: { icon: "lunch", text: "Lunch", until: null } });
    await settle();
    expect(ava.messages.some((message) => message.t === "note")).toBe(false);
  });
});

describe("a new name, without walking in again", () => {
  let copy = 9000;

  it("passes on the name someone took signing up from the demo office's floor, cleaned", async () => {
    const room = `lobby-${copy++}`;
    const ava = await Client.open(room, { sub: "ava", role: "guest" });
    await ava.next("welcome");
    const gil = await Client.open(room, { sub: "gil", name: "Mason", role: "guest" });
    await gil.next("welcome");

    gil.send({ t: "rename", name: "  Gil   Smith " });
    expect(await ava.next("renamed")).toEqual({ t: "renamed", id: "gil", name: "Gil Smith" });

    // Whoever walks in next sees the new name.
    const cy = await Client.open(room, { sub: "cy", role: "guest" });
    const welcome = await cy.next("welcome");
    expect(welcome.players.find((player) => player.id === "gil")?.name).toBe("Gil Smith");
  });

  it("passes on a member's new name in an office, and keeps it for whoever walks in next", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben", name: "Ben" });
    await ben.next("welcome");

    ben.send({ t: "rename", name: "Benjamin" });
    expect(await ava.next("renamed")).toEqual({ t: "renamed", id: "ben", name: "Benjamin" });

    const cy = await Client.open(room, { sub: "cy" });
    const welcome = await cy.next("welcome");
    expect(welcome.players.find((player) => player.id === "ben")?.name).toBe("Benjamin");
  });

  it("takes no new name from a guest in an office, who has no account to rename", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const gil = await Client.open(room, { sub: "gil", role: "guest" });
    await gil.next("welcome");

    gil.send({ t: "rename", name: "Someone Else" });
    await settle();
    expect(ava.messages.some((message) => message.t === "renamed")).toBe(false);
  });
});

describe("music on the name tag", () => {
  it("says who started playing, keeps it for whoever arrives, and says when they stop", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    ava.send({ t: "listening", on: true });
    expect(await ben.next("listening")).toEqual({ t: "listening", id: "ava", on: true });

    const cy = await Client.open(room, { sub: "cy" });
    const welcome = await cy.next("welcome");
    expect(welcome.players.find((player: { id: string }) => player.id === "ava")?.listening).toBe(true);

    ava.send({ t: "listening", on: false });
    expect(await cy.next("listening")).toEqual({ t: "listening", id: "ava", on: false });
  });
});

describe("a new look", () => {
  const LOOK = "body.1/eyes.1/outfit.1-2/hair.4-3/glasses.15-1";

  it("shows everyone how someone looks now, and whoever arrives later", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    ben.send({ t: "look", character: LOOK });
    expect(await ava.next("look")).toEqual({ t: "look", id: "ben", character: LOOK, face: "" });

    const cy = await Client.open(room, { sub: "cy" });
    const welcome = await cy.next("welcome");
    expect(welcome.players.find((player) => player.id === "ben")?.character).toBe(LOOK);
  });

  it("takes no look that isn't one we offer", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    for (const character of ["body.12/eyes.1/outfit.1-2", "body.1/eyes.1", "body.1/eyes.1/outfit.1-2/hair.99-1", "hair.4-3/body.1/eyes.1/outfit.1-2", "Nobody"]) {
      ben.send({ t: "look", character });
    }
    await settle();
    expect(ava.messages.some((message) => message.t === "look")).toBe(false);
  });
});

describe("a meeting on someone's calendar", () => {
  it("is passed on as they say, cleaned, and shown to whoever walks in after", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    const until = Date.now() + 30 * 60 * 1000;
    ava.send({ t: "calendar", busy: { until, title: "  Design\nreview ", call: true } });
    expect(await ben.next("calendar")).toEqual({ t: "calendar", id: "ava", busy: { until, title: "Design review", call: true } });

    const cy = await Client.open(room, { sub: "cy" });
    const welcome = await cy.next("welcome");
    expect(welcome.players.find((one: { id: string }) => one.id === "ava")?.calendar).toEqual({ until, title: "Design review", call: true });

    ben.messages.length = 0;
    ava.send({ t: "calendar", busy: null });
    expect(await ben.next("calendar")).toEqual({ t: "calendar", id: "ava", busy: null });
  });

  it("takes nothing already over, a day long, or from a guest", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    ava.send({ t: "calendar", busy: { until: Date.now() - 1000 } });
    expect(await ben.next("calendar")).toEqual({ t: "calendar", id: "ava", busy: null });
    ben.messages.length = 0;
    ava.send({ t: "calendar", busy: { until: Date.now() + 2 * 24 * 60 * 60 * 1000 } });
    expect(await ben.next("calendar")).toEqual({ t: "calendar", id: "ava", busy: null });

    const gil = await Client.open(room, { sub: "gil", role: "guest" });
    await gil.next("welcome");
    ben.messages.length = 0;
    gil.send({ t: "calendar", busy: { until: Date.now() + 60_000 } });
    await settle();
    expect(ben.messages.some((message) => message.t === "calendar")).toBe(false);
  });
});
