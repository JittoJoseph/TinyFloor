import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CAMPUS_LAYOUT, type OfficeLayout } from "shared-protocol/layout";
import { call, fakeRealtime, makeUser, SITE, type TestUser } from "./helpers";

async function officeWithMember() {
  const admin = await makeUser("Olive");
  const { body } = await call<{ office: { id: string } }>(admin, "POST", "/v1/offices", { name: "Studio" });
  const id = body.office.id;
  const code = (await call<{ code: string }>(admin, "GET", `/v1/offices/${id}/invite`)).body.code;
  const member = await makeUser("Ada");
  await call(member, "POST", `/v1/invites/${code}/accept`);
  return { admin, member, id };
}

const copy = (layout: OfficeLayout): OfficeLayout => JSON.parse(JSON.stringify(layout));

/** Campus with its first desk two tiles to the right. */
function deskMoved(): OfficeLayout {
  const layout = copy(CAMPUS_LAYOUT);
  const desk = layout.items.find((entry) => entry.item.startsWith("desk-single"))!;
  desk.x -= 64;
  return layout;
}

async function floorOf(user: TestUser, id: string, etag?: string) {
  const response = await exports.default.fetch(`https://api.tinyfloor.com/v1/offices/${id}/floor`, {
    headers: { Origin: SITE, Cookie: user.cookie, ...(etag ? { "If-None-Match": etag } : {}) },
  });
  return { status: response.status, etag: response.headers.get("ETag"), body: response.status === 200 ? ((await response.json()) as { version: number; floor?: { version: number; desks: Record<string, { seat: number }> } }) : null };
}

describe("an office's own layout", () => {
  it("opens on Campus, for admins only", async () => {
    const { admin, member, id } = await officeWithMember();
    const opened = await call<{ layout: OfficeLayout; version: number; limits: { items: number } }>(admin, "GET", `/v1/offices/${id}/layout`);
    expect(opened.status).toBe(200);
    expect(opened.body.version).toBe(0);
    expect(opened.body.layout.items.length).toBe(CAMPUS_LAYOUT.items.length);
    expect(opened.body.limits.items).toBeGreaterThan(CAMPUS_LAYOUT.items.length);
    expect((await call(member, "GET", `/v1/offices/${id}/layout`)).status).toBe(403);
    expect((await call(member, "PUT", `/v1/offices/${id}/layout`, { layout: CAMPUS_LAYOUT, base: 0 })).status).toBe(403);
    // Everyone in it is on Campus.
    expect((await floorOf(member, id)).body).toEqual({ version: 0 });
  });

  it("publishes onto the version it was made from, and everyone gets the floor it makes", async () => {
    const { admin, member, id } = await officeWithMember();
    const published = await call<{ version: number }>(admin, "PUT", `/v1/offices/${id}/layout`, { layout: deskMoved(), base: 0 });
    expect(published.status).toBe(200);
    expect(published.body.version).toBe(1);
    expect(await fakeRealtime().calls()).toContainEqual(["publishOfficeLayout", id, 1]);
    const overview = await call<{ office: { layoutVersion: number } }>(member, "GET", `/v1/offices/${id}/overview`);
    expect(overview.body.office.layoutVersion).toBe(1);

    const floor = await floorOf(member, id);
    expect(floor.status).toBe(200);
    expect(floor.body?.version).toBe(1);
    expect(floor.body?.floor?.version).toBe(1);
    // The moved desk sits two tiles further left: its seat is its tile.
    const desk = CAMPUS_LAYOUT.items.find((entry) => entry.item.startsWith("desk-single"))!;
    const seat = floor.body!.floor!.desks[`${desk.id}/front-0`].seat;
    expect(seat % 82).toBeLessThan(desk.x / 32 + 2);
    // Asked again with what it has, nothing comes back.
    expect((await floorOf(member, id, floor.etag!)).status).toBe(304);

    // Someone still editing the version before is told it moved on, not let overwrite it.
    const stale = await call<{ version: number }>(admin, "PUT", `/v1/offices/${id}/layout`, { layout: CAMPUS_LAYOUT, base: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.version).toBe(1);
    // Opened again, it's the office's own.
    const reopened = await call<{ layout: OfficeLayout; version: number }>(admin, "GET", `/v1/offices/${id}/layout`);
    expect(reopened.body.version).toBe(1);
    expect(reopened.body.layout.items.find((entry) => entry.id === desk.id)!.x).toBe(desk.x - 64);
  });

  it("says what stops a layout being an office, and turns away what isn't one", async () => {
    const { admin, id } = await officeWithMember();
    const detached = copy(CAMPUS_LAYOUT);
    detached.plan.rooms.find((room) => room.id === "booth")!.rect = [50, 2, 58, 10];
    const problems = await call<{ problems: Array<{ code: string; room?: string }> }>(admin, "PUT", `/v1/offices/${id}/layout`, { layout: detached, base: 0 });
    expect(problems.status).toBe(422);
    expect(problems.body.problems).toContainEqual({ code: "roomNoWayIn", room: "booth" });

    const onADesk = copy(CAMPUS_LAYOUT);
    onADesk.items.push({ id: "laptop", item: "ours-laptop-silver", x: 0, y: 0 });
    expect((await call(admin, "PUT", `/v1/offices/${id}/layout`, { layout: onADesk, base: 0 })).status).toBe(400);
    const offGrid = copy(CAMPUS_LAYOUT);
    offGrid.items[0].x += 5;
    expect((await call(admin, "PUT", `/v1/offices/${id}/layout`, { layout: offGrid, base: 0 })).status).toBe(400);
    expect((await call(admin, "PUT", `/v1/offices/${id}/layout`, { layout: "campus", base: 0 })).status).toBe(400);
    expect((await call(admin, "PUT", `/v1/offices/${id}/layout`, { layout: CAMPUS_LAYOUT })).status).toBe(400);
  });

  it("says where two seats are on one tile, as a problem to fix, and publishes nothing", async () => {
    const { admin, id } = await officeWithMember();
    const stacked = copy(CAMPUS_LAYOUT);
    const chair = stacked.items.find((entry) => entry.item === "chair-black-mesh")!;
    stacked.items.push({ id: "armchair-1", item: "armchair", x: chair.x, y: chair.y });
    const refused = await call<{ problems: Array<{ code: string; tile?: [number, number] }> }>(admin, "PUT", `/v1/offices/${id}/layout`, { layout: stacked, base: 0 });
    expect(refused.status).toBe(422);
    expect(refused.body.problems).toEqual([{ code: "seatOverlap", tile: expect.any(Array) }]);
    expect((await call<{ version: number }>(admin, "GET", `/v1/offices/${id}/layout`)).body.version).toBe(0);
  });
});

describe("an office's layout, arranged by the team from the admin panel", () => {
  async function boss() {
    const user = await makeUser("Boss", { email: "boss@example.com" });
    await env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(user.id).run();
    return user;
  }

  it("opens and publishes any office's layout for the team, as its admins would, and isn't there for anyone else", async () => {
    const { admin, member, id } = await officeWithMember();
    const staff = await boss();
    const opened = await call<{ layout: OfficeLayout; version: number }>(staff, "GET", `/v1/admin/offices/${id}/layout`);
    expect(opened.status).toBe(200);
    expect(opened.body.version).toBe(0);

    const published = await call<{ version: number }>(staff, "PUT", `/v1/admin/offices/${id}/layout`, { layout: deskMoved(), base: 0 });
    expect(published.status).toBe(200);
    expect(published.body.version).toBe(1);
    expect((await floorOf(member, id)).body?.version).toBe(1);
    // The office's own admin carries on from it; a stale copy on either side is told it moved on.
    expect((await call<{ version: number }>(admin, "GET", `/v1/offices/${id}/layout`)).body.version).toBe(1);
    expect((await call(staff, "PUT", `/v1/admin/offices/${id}/layout`, { layout: CAMPUS_LAYOUT, base: 0 })).status).toBe(409);

    // Not for the office's own admin, nor anyone else, and nothing for an office that isn't there.
    expect((await call(admin, "GET", `/v1/admin/offices/${id}/layout`)).status).toBe(404);
    expect((await call(member, "PUT", `/v1/admin/offices/${id}/layout`, { layout: CAMPUS_LAYOUT, base: 1 })).status).toBe(404);
    expect((await call(staff, "GET", `/v1/admin/offices/${crypto.randomUUID()}/layout`)).status).toBe(404);
  });
});
