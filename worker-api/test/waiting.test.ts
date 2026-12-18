import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { givePlan } from "../src/billing";
import { fillSeats, WAIT_DAYS } from "../src/waiting";
import { call, fakeRealtime, makeUser, onFree, type TestUser } from "./helpers";

async function officeOf(admin: TestUser, name = "Studio") {
  const { body } = await call<{ office: { id: string } }>(admin, "POST", "/v1/offices", { name });
  return body.office.id;
}

async function linkOf(admin: TestUser, officeId: string) {
  return (await call<{ code: string }>(admin, "GET", `/v1/offices/${officeId}/invite`)).body.code;
}

const join = (user: TestUser, code: string) => call<{ officeId: string; waiting?: boolean }>(user, "POST", `/v1/invites/${code}/accept`);
const standing = (user: TestUser, officeId: string) =>
  call<{ joined?: boolean; waiting?: { officeId: string; officeName: string; since: number; ahead: number } }>(user, "GET", `/v1/offices/${officeId}/wait`);
const waitingIn = async (admin: TestUser, officeId: string) =>
  (await call<{ waiting: Array<{ id: string }> }>(admin, "GET", `/v1/offices/${officeId}/overview`)).body.waiting.map((one) => one.id);

/** A Free office at its 3, its link, and its admin. */
async function fullOffice() {
  const olive = await makeUser("Olive");
  const id = await officeOf(olive, "Acme");
  await onFree(id);
  const code = await linkOf(olive, id);
  const ada = await makeUser("Ada");
  await join(ada, code);
  await join(await makeUser("Bo"), code);
  return { olive, ada, id, code };
}

describe("waiting for a seat", () => {
  it("keeps a line, oldest first, and says where each one stands", async () => {
    const { olive, id, code } = await fullOffice();
    const [cy, dee, eli] = [await makeUser("Cy"), await makeUser("Dee"), await makeUser("Eli")];
    for (const one of [cy, dee, eli]) expect((await join(one, code)).body).toEqual({ officeId: id, waiting: true });
    // Joining again changes nothing: still the same place.
    expect((await join(cy, code)).body).toEqual({ officeId: id, waiting: true });

    expect((await standing(cy, id)).body.waiting).toMatchObject({ officeId: id, officeName: "Acme", ahead: 0 });
    expect((await standing(eli, id)).body.waiting).toMatchObject({ ahead: 2 });
    expect(await waitingIn(olive, id)).toEqual([cy.id, dee.id, eli.id]);

    // Cy gives up: everyone behind moves up.
    expect((await call(cy, "DELETE", `/v1/offices/${id}/wait`)).status).toBe(200);
    expect((await standing(cy, id)).status).toBe(404);
    expect((await standing(eli, id)).body.waiting).toMatchObject({ ahead: 1 });
  });

  it("emails each admin once when someone starts waiting", async () => {
    const { olive, code } = await fullOffice();
    const log = vi.spyOn(console, "log");
    const cy = await makeUser("Cy");
    await join(cy, code);
    await join(cy, code);
    const sent = log.mock.calls.filter(([, email]) => (email as { subject?: string } | undefined)?.subject === "Cy is waiting for a seat in Acme");
    log.mockRestore();
    expect(sent.map(([, email]) => (email as { to: string }).to)).toEqual([`${olive.id}@example.com`]);
  });

  it("is for admins: they see it and can take people off it; members can't", async () => {
    const { olive, ada, id, code } = await fullOffice();
    const cy = await makeUser("Cy");
    await join(cy, code);

    expect((await call<{ waiting: unknown[] }>(ada, "GET", `/v1/offices/${id}/overview`)).body.waiting).toEqual([]);
    expect((await call(ada, "DELETE", `/v1/offices/${id}/waiting/${cy.id}`)).status).toBe(403);

    const removed = await call<{ waiting: unknown[] }>(olive, "DELETE", `/v1/offices/${id}/waiting/${cy.id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.waiting).toEqual([]);
    expect((await standing(cy, id)).status).toBe(404);
    expect(await fakeRealtime().calls()).toContainEqual(["seatWaitChanged", id]);
  });

  it("lets people in by themselves, oldest first, as seats come free", async () => {
    const { olive, id, code } = await fullOffice();
    const [cy, dee, eli] = [await makeUser("Cy"), await makeUser("Dee"), await makeUser("Eli")];
    for (const one of [cy, dee, eli]) await join(one, code);

    // One more seat: the one who waited longest takes it.
    await env.DB.prepare("UPDATE offices SET seats = 4 WHERE id = ?").bind(id).run();
    expect(await fillSeats(env, id)).toBe(1);
    expect((await standing(cy, id)).body).toEqual({ joined: true });
    expect((await standing(dee, id)).body.waiting).toMatchObject({ ahead: 0 });

    // Pro, at 15: everyone left comes in, and the list is empty.
    await givePlan(env, id, "pro");
    expect((await standing(dee, id)).body).toEqual({ joined: true });
    expect((await standing(eli, id)).body).toEqual({ joined: true });
    expect(await waitingIn(olive, id)).toEqual([]);
    expect((await call<{ members: unknown[] }>(olive, "GET", `/v1/offices/${id}/overview`)).body.members).toHaveLength(6);
  });

  it("forgets a wait after its days run out", async () => {
    const { olive, id } = await fullOffice();
    const cy = await makeUser("Cy");
    const old = Date.now() - (WAIT_DAYS + 1) * 24 * 60 * 60 * 1000;
    await env.DB.prepare("INSERT INTO seat_waits (office_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)").bind(id, cy.id, old).run();

    expect((await standing(cy, id)).status).toBe(404);
    expect(await waitingIn(olive, id)).toEqual([]);
    await givePlan(env, id, "pro");
    expect((await call(cy, "GET", `/v1/offices/${id}`)).status).toBe(404);
  });

  it("has a colleague who walks in by work email wait too", async () => {
    const domain = `co-${crypto.randomUUID().slice(0, 8)}.com`;
    const arv = await makeUser("Arv", { email: `arv@${domain}` });
    const id = await officeOf(arv);
    await onFree(id);
    for (const name of ["Bea", "Paul"]) {
      const one = await makeUser(name, { email: `${name.toLowerCase()}@${domain}` });
      expect((await call<{ joined: boolean }>(one, "POST", `/v1/offices/${id}/join`)).body.joined).toBe(true);
    }
    const jez = await makeUser("Jez", { email: `jez@${domain}` });
    const joined = await call(jez, "POST", `/v1/offices/${id}/join`);
    expect(joined.body).toEqual({ officeId: id, joined: false, waiting: true });
    expect(await waitingIn(arv, id)).toEqual([jez.id]);
  });

  it("doesn't let someone wait for an office they're already in", async () => {
    const { ada, id, code } = await fullOffice();
    expect((await join(ada, code)).body).toEqual({ officeId: id });
    expect((await standing(ada, id)).body).toEqual({ joined: true });
  });
});
