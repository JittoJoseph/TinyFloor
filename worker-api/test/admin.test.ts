import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { call, fakeRealtime, makeUser, SITE } from "./helpers";

/** An account with the admin address, verified the way Google verifies it, or not. */
async function admin(verified = true) {
  const boss = await makeUser("Boss", { email: "boss@example.com" });
  await env.DB.prepare("UPDATE users SET email_verified = ? WHERE id = ?").bind(verified ? 1 : 0, boss.id).run();
  return boss;
}

describe("admin email test", () => {
  it("sends the admin a test email, and isn't there for anyone else", async () => {
    expect((await call(null, "POST", "/v1/admin/email-test", {})).status).toBe(401);
    const boss = await admin();
    const response = await call(boss, "POST", "/v1/admin/email-test", { to: "inbox@example.com" });
    expect(response.status).toBe(200);
    // No RESEND_API_KEY in tests: what would have gone out is logged, not sent.
    expect(response.body).toEqual({ sent: false, to: "inbox@example.com" });
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });
});

describe("admin", () => {
  it("is not there for anyone who isn't an admin, or whose address isn't verified", async () => {
    const someone = await makeUser("Someone");
    expect((await call(someone, "GET", "/v1/admin/summary")).status).toBe(404);
    expect((await call(null, "GET", "/v1/admin/users")).status).toBe(401);
    const unverified = await admin(false);
    expect((await call(unverified, "GET", "/v1/admin/offices")).status).toBe(404);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("adds up each day's time on the floors, offices apart from the lobby", async () => {
    const boss = await admin();
    const day = new Date().toISOString().slice(0, 10);
    const add = (room: string, on: string, peak: number, here: number, meeting: number, call: number) =>
      env.DB.prepare("INSERT INTO usage_daily (day, office_id, peak_people, person_minutes, sfu_minutes, call_minutes, people) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(on, room, peak, here, meeting, call, peak + 1);
    await env.DB.batch([add("usage-a", day, 3, 100, 20, 5), add("usage-b", day, 5, 50, 0, 10), add("lobby-1", day, 2, 80, 0, 60), add("lobby-2", day, 1, 7, 0, 0), add("usage-a", "2020-01-01", 9, 999, 9, 9)]);
    type Days = { here: number[]; talking: number[]; peak: number[]; people: number[]; open: number[] };
    const all = await call<{ days: string[]; offices: Days; lobby: Days }>(boss, "GET", "/v1/admin/usage");
    expect(all.body.days).toHaveLength(181);
    expect(all.body.days.at(-1)).toBe(day);
    const today = (one: Days) => [one.here.at(-1), one.talking.at(-1), one.peak.at(-1), one.people.at(-1), one.open.at(-1)];
    expect(today(all.body.offices)).toEqual([150, 35, 5, 10, 2]);
    expect(today(all.body.lobby)).toEqual([87, 60, 2, 5, 2]);
    expect(all.body.offices.here.reduce((sum, one) => sum + one)).toBe(150);
    const one = await call<{ offices: Days; lobby: Days }>(boss, "GET", "/v1/admin/usage?office=usage-a");
    expect(today(one.body.offices)).toEqual([100, 25, 3, 4, 1]);
    expect(today(one.body.lobby)).toEqual([0, 0, 0, 0, 0]);
    expect((await call(await makeUser("Nosy"), "GET", "/v1/admin/usage")).status).toBe(404);
    await env.DB.prepare("DELETE FROM usage_daily WHERE office_id LIKE 'usage-%' OR office_id LIKE 'lobby-%'").run();
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("gives the analytics page each office's own days, and leaves out the lobby and offices since closed", async () => {
    const boss = await admin();
    const now = Date.now();
    const on = (ago: number) => new Date(now - ago * 86_400_000).toISOString().slice(0, 10);
    const office = (id: string, ago: number) => env.DB.prepare("INSERT INTO offices (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)").bind(id, id, boss.id, now - ago * 86_400_000);
    const use = (room: string, ago: number, here: number, people: number | null) =>
      env.DB.prepare("INSERT INTO usage_daily (day, office_id, peak_people, person_minutes, sfu_minutes, call_minutes, people) VALUES (?, ?, 2, ?, 10, 5, ?)").bind(on(ago), room, here, people);
    await env.DB.batch([office("an-new", 3), office("an-old-used", 150), office("an-old-quiet", 150)]);
    await env.DB.batch([use("an-new", 1, 60, 2), use("an-old-used", 90, 30, null), use("an-old-quiet", 91, 45, null), use("an-new", 0, 0, 0), use("an-closed", 1, 20, 1), use("lobby-1", 1, 99, 4)]);
    type Row = [number, number, number, number, number, number];
    const { status, body } = await call<{ days: string[]; teams: Array<{ id: string; standing: string; members: number }>; used: Row[]; accounts: number[]; offices: { here: number[] }; lobby: { here: number[] } }>(boss, "GET", "/v1/admin/analytics");
    expect(status).toBe(200);
    expect(body.days).toHaveLength(181);
    // Made lately, or used lately; one from before that nobody has been in since isn't there.
    const teams = body.teams.map((team) => team.id);
    expect(teams).toEqual(expect.arrayContaining(["an-new", "an-old-used"]));
    expect(teams).not.toContain("an-old-quiet");
    // A day with nobody on the floor isn't a day it was used.
    const used = body.used.map(([team, day, ...numbers]) => [teams[team], body.days[day], ...numbers]);
    expect(used).toEqual(expect.arrayContaining([["an-new", on(1), 60, 15, 2, 2], ["an-old-used", on(90), 30, 15, 2, 0]]));
    expect(used).toHaveLength(2);
    // Every day still adds up in full, the closed office's time included.
    expect([body.offices.here.at(-2), body.lobby.here.at(-2)]).toEqual([80, 99]);
    expect(body.accounts.at(-1)).toBeGreaterThanOrEqual(1);
    expect((await call(await makeUser("Nosy"), "GET", "/v1/admin/analytics")).status).toBe(404);
    await env.DB.prepare("DELETE FROM usage_daily WHERE office_id LIKE 'an-%' OR office_id LIKE 'lobby-%'").run();
    await env.DB.prepare("DELETE FROM offices WHERE id LIKE 'an-%'").run();
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("counts people, lists them newest first, and finds them by name or email", async () => {
    const boss = await admin();
    await makeUser("Priya Search", { email: "priya.search@example.com" });
    const summary = await call<{ counts: Record<string, number>; signups: number[] }>(boss, "GET", "/v1/admin/summary");
    expect(summary.status).toBe(200);
    expect(summary.body.counts.accounts).toBeGreaterThanOrEqual(2);
    expect(summary.body.signups).toHaveLength(30);

    // Sign-ups land on the viewer's own calendar days, and today's are counted today.
    type Days = { signups: number[]; signupDays: string[] };
    const zone = "Pacific/Kiritimati";
    const local = await call<Days>(boss, "GET", `/v1/admin/summary?tz=${encodeURIComponent(zone)}`);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());
    expect(local.body.signupDays).toHaveLength(30);
    expect(local.body.signupDays.at(-1)).toBe(today);
    expect(local.body.signups.at(-1)).toBeGreaterThanOrEqual(2);
    // A zone the runtime doesn't know counts in UTC.
    const unknown = await call<Days>(boss, "GET", "/v1/admin/summary?tz=Nowhere%2FAtAll");
    expect(unknown.body.signupDays.at(-1)).toBe(new Date().toISOString().slice(0, 10));

    const found = await call<{ users: Array<{ displayName: string; email: string }> }>(boss, "GET", "/v1/admin/users?q=priya.search");
    expect(found.body.users.map((one) => one.email)).toEqual(["priya.search@example.com"]);
    // LIKE's wildcards are taken literally.
    const literal = await call<{ users: unknown[] }>(boss, "GET", "/v1/admin/users?q=%25");
    expect(literal.body.users).toHaveLength(0);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("lists offices a page at a time, most recently active first, and their people when opened", async () => {
    const boss = await admin();
    const owner = await makeUser("Owner");
    const quiet = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Paging Quiet" })).body.office.id;
    const busy = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Paging Busy" })).body.office.id;
    const later = await makeUser("Later");
    const { code } = (await call<{ code: string }>(owner, "GET", `/v1/offices/${busy}/invite`)).body;
    await call(later, "POST", `/v1/invites/${code}/accept`);
    await env.DB.prepare("UPDATE users SET last_active_at = ?, country = 'NL' WHERE id = ?").bind(Date.now() + 60_000, later.id).run();

    type Page = { offices: Array<{ id: string; members: number }>; total: number; page: number; pageSize: number };
    const found = await call<Page>(boss, "GET", "/v1/admin/offices?q=paging");
    expect(found.body.total).toBe(2);
    expect(found.body.offices.map((one) => [one.id, one.members])).toEqual([
      [busy, 2],
      [quiet, 1],
    ]);
    expect((await call<Page>(boss, "GET", "/v1/admin/offices?q=paging&page=1")).body.offices).toEqual([]);

    const people = await call<{ members: Array<{ id: string; owner: number; country: string | null }> }>(boss, "GET", `/v1/admin/offices/${busy}`);
    // Whoever was around most recently first, owner or not.
    expect(people.body.members.map((one) => [one.id, one.owner])).toEqual([
      [later.id, 0],
      [owner.id, 1],
    ]);
    expect((await call(owner, "GET", `/v1/admin/offices/${busy}`)).status).toBe(404);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("says who is on a floor right now, office by office, and keeps agents out of the people", async () => {
    const boss = await admin();
    const owner = await makeUser("Live Owner", { email: "live.owner@example.com" });
    const office = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Live Now" })).body.office.id;
    const quiet = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Live Quiet" })).body.office.id;
    await env.DB.prepare("UPDATE offices SET active_at = ? WHERE id IN (?, ?)").bind(Date.now(), office, quiet).run();
    await fakeRealtime().setPeople(office, 2);

    type Live = { offices: Array<{ id: string; name: string; here: number; people: Array<{ id: string }> }>; lobby: { here: number }; agentsWorking: number };
    const live = await call<Live>(boss, "GET", "/v1/admin/live");
    expect(live.status).toBe(200);
    const here = live.body.offices.find((one) => one.id === office)!;
    expect([here.name, here.here, here.people.length]).toEqual(["Live Now", 2, 2]);
    // Nobody on its floor: not listed.
    expect(live.body.offices.some((one) => one.id === quiet)).toBe(false);
    expect((await call(owner, "GET", "/v1/admin/live")).status).toBe(404);

    // An agent is listed with agents, never with accounts.
    const before = (await call<{ counts: Record<string, number> }>(boss, "GET", "/v1/admin/summary")).body.counts;
    const agent = (await call<{ agent: { id: string } }>(owner, "POST", `/v1/offices/${office}/agents`, { name: "Live Bot", client: "claudeCode" })).body.agent;
    const after = (await call<{ counts: Record<string, number> }>(boss, "GET", "/v1/admin/summary")).body.counts;
    expect([after.accounts, after.agents]).toEqual([before.accounts, before.agents + 1]);
    type People = { users: Array<{ id: string; agent: string | null }> };
    expect((await call<People>(boss, "GET", "/v1/admin/users?q=live%20bot")).body.users).toEqual([]);
    const agents = (await call<People>(boss, "GET", "/v1/admin/users?kind=agents&q=live%20bot")).body.users;
    expect(agents.map((one) => [one.id, one.agent])).toEqual([[agent.id, "claudeCode"]]);
    const opened = await call<{ agent: { officeName: string; ownerName: string } }>(boss, "GET", `/v1/admin/users/${agent.id}`);
    expect([opened.body.agent.officeName, opened.body.agent.ownerName]).toEqual(["Live Now", "Live Owner"]);
    const inOffice = await call<{ agents: Array<{ id: string }> }>(boss, "GET", `/v1/admin/offices/${office}`);
    expect(inOffice.body.agents.map((one) => one.id)).toEqual([agent.id]);

    await fakeRealtime().setPeople(office, 0);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("notes the country someone walks onto a floor from, a guest's from the door that walks them in", async () => {
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
      String(input instanceof Request ? input.url : input).startsWith("https://challenges.cloudflare.com/")
        ? Response.json({ success: true })
        : realFetch(input, init),
    );
    const response = await exports.default.fetch("https://api.tinyfloor.com/v1/auth/guest", {
      method: "POST",
      headers: { Origin: SITE, "Content-Type": "application/json", "CF-Connecting-IP": "10.8.0.1" },
      body: JSON.stringify({ name: "Kai", character: "Bob", turnstileToken: "t" }),
      cf: { country: "DE" },
    } as RequestInit);
    vi.restoreAllMocks();
    const { user } = (await response.json()) as { user: { id: string } };
    const cookie = response.headers.get("Set-Cookie")!.split(";")[0];
    const countryNow = async () =>
      (await env.DB.prepare("SELECT country FROM users WHERE id = ?").bind(user.id).first<{ country: string | null }>())?.country;
    // The demo door hands the guest their ticket, so they're on the floor from there.
    expect(await countryNow()).toBe("DE");

    const walkIn = (country: string) =>
      exports.default.fetch("https://api.tinyfloor.com/v1/lobby/ticket", {
        method: "POST",
        headers: { Origin: SITE, "Content-Type": "application/json", Cookie: cookie },
        body: "{}",
        cf: { country },
      } as RequestInit);
    expect((await walkIn("IN")).status).toBe(200);
    expect(await countryNow()).toBe("IN");
    // Unknown and Tor leave the last one where it was.
    await walkIn("T1");
    expect(await countryNow()).toBe("IN");
  });

  it("reads the lobby's chat, and changes or takes down messages in it, for the admin only", async () => {
    const boss = await admin();
    const someone = await makeUser("Someone Else");
    expect((await call(someone, "DELETE", "/v1/admin/lobby-chat/5")).status).toBe(404);

    const page = await call<{ channel: string }>(boss, "GET", "/v1/admin/lobby-chat?channel=general&before=10");
    expect(page.status).toBe(200);
    expect(page.body.channel).toBe("general");
    expect((await call(boss, "PATCH", "/v1/admin/lobby-chat/5", { body: "kinder words" })).status).toBe(200);
    expect((await call(boss, "PATCH", "/v1/admin/lobby-chat/5", { body: "  " })).status).toBe(400);
    expect((await call(boss, "DELETE", "/v1/admin/lobby-chat/5")).status).toBe(200);
    expect((await call(boss, "DELETE", "/v1/admin/lobby-chat/404")).status).toBe(404);
    expect((await call(boss, "DELETE", "/v1/admin/lobby-chat/nope")).status).toBe(400);
    const calls = await fakeRealtime().calls();
    expect(calls).toContainEqual(["lobbyChat", "general", 10]);
    expect(calls).toContainEqual(["moderateLobbyChat", 5, { body: "kinder words" }]);
    expect(calls).toContainEqual(["moderateLobbyChat", 5, { remove: true }]);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("tells paying offices from trials, plans given by hand and free ones", async () => {
    const boss = await admin();
    const owner = await makeUser("Money Owner");
    const paid = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Paying Co" })).body.office.id;
    const given = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Given Co" })).body.office.id;
    const trial = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Trying Co" })).body.office.id;
    await env.DB.batch([
      env.DB.prepare("UPDATE offices SET plan = 'pro', seats = 25 WHERE id = ?").bind(paid),
      env.DB.prepare(
        `INSERT INTO subscriptions (office_id, provider, provider_customer_id, provider_subscription_id, plan, status, changed_at, updated_at)
         VALUES (?, 'creem', 'ctm_money', ?, 'pro', 'past_due', 0, 0)`,
      ).bind(paid, `sub_money_${paid}`),
      // Given by hand, which clears the trial (billing.ts, givePlan).
      env.DB.prepare("UPDATE offices SET plan = 'pro', seats = 25, trial_ends_at = 0 WHERE id = ?").bind(given),
      env.DB.prepare("UPDATE offices SET plan = 'pro', seats = 15, trial_ends_at = ? WHERE id = ?").bind(Date.now() + 5 * 86_400_000, trial),
    ]);
    const summary = await call<{ plans: { pastDue: number }; standings: Record<string, number> }>(boss, "GET", "/v1/admin/summary");
    expect(summary.body.plans.pastDue).toBeGreaterThanOrEqual(1);
    for (const standing of ["paying", "trial", "given"]) expect(summary.body.standings[standing]).toBeGreaterThanOrEqual(1);

    type Listed = { id: string; billing: string | null; standing: string; ownerEmail: string | null };
    const offices = await call<{ offices: Listed[] }>(boss, "GET", "/v1/admin/offices?q=co");
    const listed = (id: string) => offices.body.offices.find((one) => one.id === id);
    expect(listed(paid)).toMatchObject({ billing: "past_due", standing: "paying" });
    expect(listed(given)).toMatchObject({ billing: null, standing: "given" });
    expect(listed(trial)?.standing).toBe("trial");
    expect(listed(trial)?.ownerEmail).toBeTruthy();

    const trials = await call<{ offices: Listed[] }>(boss, "GET", "/v1/admin/offices?standing=trial&q=co");
    expect(trials.body.offices.map((one) => one.id)).toContain(trial);
    expect(trials.body.offices.every((one) => one.standing === "trial")).toBe(true);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("lengthens a running trial, starts an ended one again, and leaves paid and given plans alone", async () => {
    const boss = await admin();
    const owner = await makeUser("Trial Owner");
    const make = async (name: string) => (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name })).body.office.id;
    const [running, ended, given, paying] = await Promise.all(["Running Co", "Ended Co", "Given Co 2", "Paying Co 2"].map(make));
    const day = 86_400_000;
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("UPDATE offices SET plan = 'pro', seats = 15, trial_ends_at = ? WHERE id = ?").bind(now + 2 * day, running),
      env.DB.prepare("UPDATE offices SET plan = 'free', seats = 3, trial_ends_at = ? WHERE id = ?").bind(now - 3 * day, ended),
      env.DB.prepare("UPDATE offices SET plan = 'pro', seats = 15, trial_ends_at = 0 WHERE id = ?").bind(given),
      env.DB.prepare(
        `INSERT INTO subscriptions (office_id, provider, provider_customer_id, provider_subscription_id, plan, status, changed_at, updated_at)
         VALUES (?, 'creem', 'ctm_trial', ?, 'pro', 'active', 0, 0)`,
      ).bind(paying, `sub_trial_${paying}`),
    ]);
    const extend = (id: string, days: unknown, who = boss) => call<{ trialEndsAt: number }>(who, "POST", `/v1/admin/offices/${id}/trial`, { days });
    const row = (id: string) => env.DB.prepare("SELECT plan, seats, trial_ends_at FROM offices WHERE id = ?").bind(id).first<{ plan: string; seats: number; trial_ends_at: number }>();

    expect((await extend(running, 5, owner)).status).toBe(404);
    expect((await extend(running, 0)).status).toBe(400);
    expect((await extend(running, 2.5)).status).toBe(400);

    const later = await extend(running, 5);
    expect(later.status).toBe(200);
    expect(later.body.trialEndsAt).toBe(now + 7 * day);
    expect((await row(running))?.trial_ends_at).toBe(now + 7 * day);

    // An ended one starts again, from now, on the trial's plan.
    const again = (await extend(ended, 10)).body.trialEndsAt;
    expect(again).toBeGreaterThanOrEqual(now + 10 * day);
    expect(again).toBeLessThan(now + 10 * day + 60_000);
    expect(await row(ended)).toMatchObject({ plan: "pro", seats: 30, trial_ends_at: again });

    expect((await extend(given, 7)).status).toBe(409);
    expect((await extend(paying, 7)).status).toBe(409);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("gives an office a plan without payment, but never one that pays through Creem", async () => {
    const boss = await admin();
    const owner = await makeUser("Gift Owner");
    const id = (await call<{ office: { id: string } }>(owner, "POST", "/v1/offices", { name: "Gift Co" })).body.office.id;
    expect((await call(owner, "PATCH", `/v1/admin/offices/${id}`, { plan: "pro" })).status).toBe(404);

    expect((await call(boss, "PATCH", `/v1/admin/offices/${id}`, { plan: "pro", name: "Gift Studio" })).status).toBe(200);
    const row = await env.DB.prepare("SELECT name, plan, seats FROM offices WHERE id = ?").bind(id).first();
    expect(row).toEqual({ name: "Gift Studio", plan: "pro", seats: 15 });
    expect(await fakeRealtime().calls()).toContainEqual(["setMeetingAllowance", id, 80]);
    expect((await call(boss, "PATCH", `/v1/admin/offices/${id}`, { plan: "gold" })).status).toBe(400);
    // Pro at a size, for a team bigger than 15; only Pro's sizes.
    expect((await call(boss, "PATCH", `/v1/admin/offices/${id}`, { plan: "pro", seats: 25 })).status).toBe(200);
    expect(await env.DB.prepare("SELECT plan, seats FROM offices WHERE id = ?").bind(id).first()).toEqual({ plan: "pro", seats: 25 });
    expect((await call(boss, "PATCH", `/v1/admin/offices/${id}`, { plan: "pro", seats: 22 })).status).toBe(400);
    expect((await call(boss, "PATCH", `/v1/admin/offices/${id}`, { plan: "pro", seats: 35 })).status).toBe(400);
    expect(await env.DB.prepare("SELECT seats FROM offices WHERE id = ?").bind(id).first()).toEqual({ seats: 25 });

    await env.DB.prepare(
      `INSERT INTO subscriptions (office_id, provider, provider_subscription_id, plan, status, changed_at, updated_at)
       VALUES (?, 'creem', ?, 'pro', 'active', 0, 0)`,
    )
      .bind(id, `sub_gift_${id}`)
      .run();
    const refused = await call<{ error: { code: string } }>(boss, "PATCH", `/v1/admin/offices/${id}`, { plan: "free" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("has_subscription");
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("renames and deletes accounts, handing their offices on or closing empty ones", async () => {
    const boss = await admin();
    const leaving = await makeUser("Leaving");
    const stays = await makeUser("Stays");
    const shared = (await call<{ office: { id: string } }>(leaving, "POST", "/v1/offices", { name: "Shared" })).body.office.id;
    const alone = (await call<{ office: { id: string } }>(leaving, "POST", "/v1/offices", { name: "Alone" })).body.office.id;
    const { code } = (await call<{ code: string }>(leaving, "GET", `/v1/offices/${shared}/invite`)).body;
    await call(stays, "POST", `/v1/invites/${code}/accept`);

    expect((await call(boss, "PATCH", `/v1/admin/users/${stays.id}`, { displayName: "  Stays Here " })).status).toBe(200);
    expect((await env.DB.prepare("SELECT display_name FROM users WHERE id = ?").bind(stays.id).first())?.display_name).toBe("Stays Here");
    expect((await call(boss, "DELETE", `/v1/admin/users/${boss.id}`)).status).toBe(400);
    expect((await call(stays, "DELETE", `/v1/admin/users/${leaving.id}`)).status).toBe(404);

    const gone = await call<{ handedOver: string[]; closed: string[] }>(boss, "DELETE", `/v1/admin/users/${leaving.id}`);
    expect(gone.status).toBe(200);
    expect(gone.body).toMatchObject({ handedOver: [shared], closed: [alone] });
    expect(await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(leaving.id).first()).toBeNull();
    expect(await env.DB.prepare("SELECT owner_id FROM offices WHERE id = ?").bind(shared).first()).toEqual({ owner_id: stays.id });
    expect(await env.DB.prepare("SELECT role FROM memberships WHERE office_id = ? AND user_id = ?").bind(shared, stays.id).first()).toEqual({ role: "admin" });
    expect(await env.DB.prepare("SELECT id FROM offices WHERE id = ?").bind(alone).first()).toBeNull();
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });

  it("won't delete someone who owns an office whose plan still renews", async () => {
    const boss = await admin();
    const payer = await makeUser("Payer");
    const id = (await call<{ office: { id: string } }>(payer, "POST", "/v1/offices", { name: "Paid Up" })).body.office.id;
    await env.DB.prepare(
      `INSERT INTO subscriptions (office_id, provider, provider_subscription_id, plan, status, changed_at, updated_at)
       VALUES (?, 'creem', ?, 'pro', 'active', 0, 0)`,
    )
      .bind(id, `sub_payer_${id}`)
      .run();
    const refused = await call<{ error: { code: string } }>(boss, "DELETE", `/v1/admin/users/${payer.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("owns_paid_office");
    expect((await call(boss, "DELETE", `/v1/admin/offices/${id}`)).status).toBe(409);
    expect(await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(payer.id).first()).not.toBeNull();

    const free = (await call<{ office: { id: string } }>(payer, "POST", "/v1/offices", { name: "Free One" })).body.office.id;
    expect((await call(boss, "DELETE", `/v1/admin/offices/${free}`)).status).toBe(200);
    expect(await fakeRealtime().calls()).toContainEqual(["forgetOffice", free]);
    await env.DB.prepare("DELETE FROM users WHERE email = 'boss@example.com'").run();
  });
});
