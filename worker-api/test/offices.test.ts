import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { verifyTicket } from "shared-protocol";
import { call, fakeRealtime, makeUser, onFree, type TestUser } from "./helpers";

async function officeOf(admin: TestUser, name = "Studio") {
  const { status, body } = await call<{ office: { id: string } }>(admin, "POST", "/v1/offices", { name });
  expect(status).toBe(201);
  return body.office.id;
}

/** The office's one invite link, as anyone in it gets it. */
async function inviteCode(by: TestUser, officeId: string) {
  const { status, body } = await call<{ code: string }>(by, "GET", `/v1/offices/${officeId}/invite`);
  return { status, code: body.code };
}

async function join(user: TestUser, token: string) {
  return call(user, "POST", `/v1/invites/${token}/accept`);
}

describe("offices", () => {
  it("makes an office on the Pro trial, with the creator as its admin and owner", async () => {
    const olive = await makeUser("Olive");
    const { status, body } = await call<{ office: Record<string, unknown> }>(olive, "POST", "/v1/offices", {
      name: "  Design   Team ",
    });
    expect(status).toBe(201);
    // The whole team can move in before anyone decides (docs/pricing.md).
    expect(body.office).toMatchObject({
      name: "Design Team",
      plan: "pro",
      seats: 30,
      members: 1,
      role: "admin",
      owner: olive.id,
      graceEndsAt: null,
    });
    expect((body.office.trialEndsAt as number) - Date.now()).toBeGreaterThan(13.9 * 86_400_000);

    const me = await call<{ offices: unknown[] }>(olive, "GET", "/v1/me");
    expect(me.body.offices).toEqual([expect.objectContaining({ name: "Design Team", role: "admin", seats: 30 })]);
  });

  it("tells the team's Discord about a new office", async () => {
    const ines = await makeUser("Ines");
    await officeOf(ines, "Harbour");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await fakeRealtime().calls()).toContainEqual(["officeCreated", "Harbour", "Ines"]);
  });

  it("gives the dashboard each office's team, and who is on each floor as they look", async () => {
    const olive = await makeUser("Olive");
    const officeId = await officeOf(olive, "Faces");
    await fakeRealtime().setPeople(officeId, 1);

    const me = await call<{ offices: Array<{ id: string; team: { id: string; displayName: string; role: string }[]; here: number }> }>(
      olive,
      "GET",
      "/v1/me",
    );
    expect(me.body.offices.find((office) => office.id === officeId)).toMatchObject({
      team: [{ id: olive.id, displayName: "Olive", role: "admin" }],
      here: 1,
      inNow: [{ id: "here-0", name: "Here 0", character: "Bob", status: "available" }],
    });
  });

  it("hands the People view the office and its members at once", async () => {
    const olive = await makeUser("Olive");
    const officeId = await officeOf(olive, "Overview");
    await fakeRealtime().setPeople(officeId, 2);
    const stranger = await makeUser("Sam");

    const { status, body } = await call<{
      office: { name: string; members: number; role: string; seats: number };
      members: { displayName: string }[];
      people: number;
    }>(olive, "GET", `/v1/offices/${officeId}/overview`);

    expect(status).toBe(200);
    expect(body.office).toMatchObject({ name: "Overview", members: 1, role: "admin", seats: 30 });
    expect(body.members.map((member) => member.displayName)).toEqual(["Olive"]);
    expect(body.people).toBe(2);

    expect((await call(stranger, "GET", `/v1/offices/${officeId}/overview`)).status).toBe(404);
  });

  it("is for accounts, not guests", async () => {
    const guest = await makeUser("Gus", { guest: true });
    expect((await call(guest, "POST", "/v1/offices", { name: "Nope" })).status).toBe(403);
  });

  it("hides offices from outsiders", async () => {
    const olive = await makeUser("Olive");
    const outsider = await makeUser("Otto");
    const id = await officeOf(olive);
    expect((await call(outsider, "GET", `/v1/offices/${id}`)).status).toBe(404);
    expect((await call(outsider, "GET", `/v1/offices/${id}/overview`)).status).toBe(404);
  });

  it("renames, and closes the floor when the owner closes the office", async () => {
    const olive = await makeUser("Olive");
    const id = await officeOf(olive);
    const renamed = await call<{ office: { name: string } }>(olive, "PATCH", `/v1/offices/${id}`, { name: "Second" });
    expect(renamed.body.office.name).toBe("Second");

    expect((await call(olive, "DELETE", `/v1/offices/${id}`)).status).toBe(200);
    expect(await fakeRealtime().calls()).toContainEqual(["forgetOffice", id]);
    expect((await call(olive, "GET", `/v1/offices/${id}`)).status).toBe(404);
  });
});

describe("seats", () => {
  // These offices are on Free, past their trial (test/billing.test.ts), so they hold Free's 3.

  it("counts members, and has the one that would overfill the office wait for a seat", async () => {
    const olive = await makeUser("Olive");
    const id = await officeOf(olive);
    await onFree(id);
    const { code } = await inviteCode(olive, id);

    expect((await join(await makeUser("A"), code)).body).toEqual({ officeId: id });
    expect((await join(await makeUser("B"), code)).status).toBe(200);
    const cy = await makeUser("C");
    const waiting = await join(cy, code);
    expect(waiting.status).toBe(200);
    expect(waiting.body).toEqual({ officeId: id, waiting: true });
    // Not in: the office still holds its 3, and its admins hear that someone is waiting.
    expect((await call(cy, "GET", `/v1/offices/${id}`)).status).toBe(404);
    expect(await fakeRealtime().calls()).toContainEqual(["seatWaitChanged", id, cy.id]);
    const overview = await call<{ members: unknown[]; waiting: Array<{ id: string; displayName: string }> }>(olive, "GET", `/v1/offices/${id}/overview`);
    expect(overview.body.members).toHaveLength(3);
    expect(overview.body.waiting).toMatchObject([{ id: cy.id, displayName: "C" }]);
  });

  it("frees the seat when someone leaves, and not when they merely go offline", async () => {
    const olive = await makeUser("Olive");
    const ada = await makeUser("Ada");
    const bo = await makeUser("Bo");
    const cy = await makeUser("Cy");
    const id = await officeOf(olive);
    await onFree(id);
    const { code } = await inviteCode(olive, id);
    await join(ada, code);
    await join(bo, code);

    // Full at 3/3: Cy waits.
    expect((await join(cy, code)).body).toMatchObject({ waiting: true });

    // Bo leaving gives Cy the seat, without Cy doing anything.
    expect((await call(bo, "DELETE", `/v1/offices/${id}/members/${bo.id}`)).status).toBe(200);
    expect(await fakeRealtime().calls()).toContainEqual(["removeMember", id, bo.id]);
    expect((await call(cy, "GET", `/v1/offices/${id}/wait`)).body).toEqual({ joined: true });
    expect((await call(cy, "GET", `/v1/offices/${id}`)).status).toBe(200);
  });

  it("tells the link's preview when the office is full", async () => {
    const olive = await makeUser("Olive");
    const id = await officeOf(olive, "Snug");
    await onFree(id);
    const { code } = await inviteCode(olive, id);
    expect(
      (await call<{ invite: { full: boolean; officeName: string } }>(null, "GET", `/v1/invites/${code}`)).body.invite,
    ).toMatchObject({ officeId: id, officeName: "Snug", members: 1, role: "member", full: false });

    await join(await makeUser("A"), code);
    await join(await makeUser("B"), code);
    expect((await call<{ invite: { full: boolean } }>(null, "GET", `/v1/invites/${code}`)).body.invite.full).toBe(true);
  });
});

describe("the invite link and members", () => {
  it("is one link per office, the same for everyone in it, and good for many people", async () => {
    const olive = await makeUser("Olive");
    const mia = await makeUser("Mia");
    const max = await makeUser("Max");
    const outsider = await makeUser("Otto");
    const id = await officeOf(olive);

    const first = await inviteCode(olive, id);
    expect(first.status).toBe(200);
    expect(first.code).toMatch(/^[\w-]{22}$/);
    expect((await inviteCode(olive, id)).code).toBe(first.code);
    expect((await inviteCode(outsider, id)).status).toBe(404);

    expect((await join(mia, first.code)).status).toBe(200);
    // A member shares the very same link.
    expect((await inviteCode(mia, id)).code).toBe(first.code);
    expect((await join(max, first.code)).status).toBe(200);
    // Opening it again changes nothing.
    expect((await join(mia, first.code)).status).toBe(200);

    const overview = await call<{ members: { displayName: string; role: string }[] }>(mia, "GET", `/v1/offices/${id}/overview`);
    expect(overview.body.members.map((m) => [m.displayName, m.role])).toEqual([
      ["Olive", "admin"],
      ["Mia", "member"],
      ["Max", "member"],
    ]);
  });

  it("is for accounts: a guest can't join an office with it", async () => {
    const olive = await makeUser("Olive");
    const guest = await makeUser("Gus", { guest: true });
    const id = await officeOf(olive);
    const { code } = await inviteCode(olive, id);
    expect((await join(guest, code)).status).toBe(403);
  });

  it("can be reset by an admin, and the old link stops working", async () => {
    const olive = await makeUser("Olive");
    const mia = await makeUser("Mia");
    const id = await officeOf(olive);
    const old = (await inviteCode(olive, id)).code;
    await join(mia, old);

    expect((await call(mia, "POST", `/v1/offices/${id}/invite/reset`)).status).toBe(403);
    const reset = await call<{ code: string }>(olive, "POST", `/v1/offices/${id}/invite/reset`);
    expect(reset.status).toBe(200);
    expect(reset.body.code).not.toBe(old);
    expect((await call(null, "GET", `/v1/invites/${old}`)).status).toBe(404);
    expect((await join(await makeUser("Late"), old)).status).toBe(404);
    expect((await inviteCode(mia, id)).code).toBe(reset.body.code);
  });

  it("keeps role changes to admins", async () => {
    const olive = await makeUser("Olive");
    const mia = await makeUser("Mia");
    const id = await officeOf(olive);
    await join(mia, (await inviteCode(olive, id)).code);

    expect((await call(mia, "PATCH", `/v1/offices/${id}/members/${mia.id}`, { role: "admin" })).status).toBe(403);
    expect((await call(olive, "PATCH", `/v1/offices/${id}/members/${mia.id}`, { role: "admin" })).status).toBe(200);
  });

  it("lets members leave, admins remove members, and keeps the owner in place", async () => {
    const olive = await makeUser("Olive");
    const ada = await makeUser("Ada");
    const mo = await makeUser("Mo");
    const id = await officeOf(olive);
    const { code } = await inviteCode(olive, id);
    await join(ada, code);
    await join(mo, code);
    await call(olive, "PATCH", `/v1/offices/${id}/members/${ada.id}`, { role: "admin" });

    expect((await call(mo, "DELETE", `/v1/offices/${id}/members/${ada.id}`)).status).toBe(403);
    expect((await call(ada, "DELETE", `/v1/offices/${id}/members/${olive.id}`)).status).toBe(400);
    expect((await call(ada, "DELETE", `/v1/offices/${id}/members/${mo.id}`)).status).toBe(200);
    expect((await call(ada, "DELETE", `/v1/offices/${id}/members/${ada.id}`)).status).toBe(200);
    expect((await call(ada, "GET", `/v1/offices/${id}`)).status).toBe(404);
  });

  it("hands the office over", async () => {
    const olive = await makeUser("Olive");
    const mia = await makeUser("Mia");
    const id = await officeOf(olive);
    await join(mia, (await inviteCode(olive, id)).code);

    expect((await call(mia, "POST", `/v1/offices/${id}/transfer`, { userId: olive.id })).status).toBe(403);
    expect((await call(olive, "POST", `/v1/offices/${id}/transfer`, { userId: mia.id })).status).toBe(200);

    const after = await call<{ office: { owner: string; role: string } }>(mia, "GET", `/v1/offices/${id}`);
    expect(after.body.office).toMatchObject({ owner: mia.id, role: "admin" });
    // The old owner stays an admin, and can no longer close the office.
    expect((await call(olive, "DELETE", `/v1/offices/${id}`)).status).toBe(403);
  });
});

describe("walking in", () => {
  it("gives a member a ticket for the floor, which is the office", async () => {
    const olive = await makeUser("Olive");
    const id = await officeOf(olive);

    const { body } = await call<{ ticket: string; url: string }>(olive, "POST", `/v1/offices/${id}/ticket`);
    expect(body.url).toBe(`ws://localhost:8788/rooms/${id}`);
    expect(await verifyTicket(body.ticket, env.TICKET_SECRET)).toMatchObject({
      room: id,
      sub: olive.id,
      role: "admin",
      cap: 30,
    });
    expect((await call(await makeUser("Otto"), "POST", `/v1/offices/${id}/ticket`)).status).toBe(404);
  });

  it("gives a member a separate ticket for the office's chat", async () => {
    const olive = await makeUser("Olive");
    const id = await officeOf(olive);

    const { body } = await call<{ ticket: string; url: string }>(olive, "POST", `/v1/offices/${id}/chat-ticket`);
    expect(body.url).toBe(`ws://localhost:8788/offices/${id}/chat`);
    expect(await verifyTicket(body.ticket, env.TICKET_SECRET)).toMatchObject({ room: `chat:${id}`, sub: olive.id });
    expect((await call(await makeUser("Otto"), "POST", `/v1/offices/${id}/chat-ticket`)).status).toBe(404);
  });
});

describe("office floors", () => {
  it("let in members only: a guest, or anyone else, is turned away", async () => {
    const olive = await makeUser("Olive");
    const id = await officeOf(olive, "Agency");
    expect((await call(await makeUser("Gus", { guest: true }), "POST", `/v1/offices/${id}/ticket`)).status).toBe(404);
    expect((await call(await makeUser("Otto"), "POST", `/v1/offices/${id}/ticket`)).status).toBe(404);
    const { body } = await call<{ ticket: string }>(olive, "POST", `/v1/offices/${id}/ticket`);
    expect(await verifyTicket(body.ticket, env.TICKET_SECRET)).toMatchObject({ room: id, role: "admin", cap: 30 });
  });
});
