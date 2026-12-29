import { cleanDisplayName } from "shared-protocol";
import { cleanName, realtime } from "./access";
import { extendTrial, givePlan, HOLDS_PLAN, liveSubscription, MOST_TRIAL_DAYS, thisMonth } from "./billing";
import { HttpError, json, readJson } from "./http";
import { letter, sendEmail } from "./email";
import { closeOffice } from "./offices";
import type { Router } from "./router";
import type { PresentPerson } from "shared-protocol";
import { requireAccount } from "./session";

/**
 * The admin view: who has signed up and when they were last around, where
 * they come from, every office with its members and plan, and a count of
 * paying offices and meeting hours; and a few things the team can do by hand:
 * rename or delete an account, rename or close an office, give an office a
 * plan without payment, and change or take down any message in the lobby's
 * chat. Help and feedback has its own routes (help.ts). Plans themselves aren't configurable here: they live in code
 * (billing.ts) and in Creem. Open to the accounts named in ADMIN_EMAILS, and
 * only once the address is shown to be theirs (by Google, or a code sent to
 * it). Anyone else is told there is nothing here.
 */

const PAGE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Today, the 90 days before it, and the 90 before those to compare with. */
const USAGE_DAYS = 181;
/** Each office's own days: today and the 90 before it, the longest the analytics shows. */
const OFFICE_DAYS = 91;
const LIVE = [...HOLDS_PLAN].map((status) => `'${status}'`).join(", ");

/**
 * How an office (`o`) has its plan, which the admin view sorts offices by:
 * paying through Creem; on the trial every new office starts with (its end
 * still set, docs/pricing.md; one just past it until it's swept to Free);
 * given a plan by hand, which clears the trial (billing.ts, givePlan); or free.
 */
const STANDINGS = ["paying", "trial", "given", "free"] as const;
const STANDING = `CASE
    WHEN EXISTS (SELECT 1 FROM subscriptions p WHERE p.office_id = o.id AND p.provider_subscription_id IS NOT NULL AND p.status IN (${LIVE})) THEN 'paying'
    WHEN o.plan = 'free' THEN 'free'
    WHEN o.trial_ends_at > 0 THEN 'trial'
    ELSE 'given' END`;

/** The team's addresses (ADMIN_EMAILS), lower case. */
const adminEmails = (env: Env) =>
  (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

export async function requireAdmin(env: Env, request: Request, ctx: ExecutionContext) {
  const user = await requireAccount(env, request, ctx);
  const row = await env.DB.prepare("SELECT email_verified FROM users WHERE id = ?").bind(user.id).first<{ email_verified: number }>();
  if (!user.email || !adminEmails(env).includes(user.email) || row?.email_verified !== 1) {
    throw new HttpError(404, "not_found", "No such endpoint");
  }
  return user;
}

/** The team's accounts (their addresses shown to be theirs): who hears when someone writes to the team. */
export async function adminIds(env: Env): Promise<string[]> {
  const emails = adminEmails(env);
  if (!emails.length) return [];
  const { results } = await env.DB.prepare(`SELECT id FROM users WHERE email_verified = 1 AND LOWER(email) IN (${emails.map(() => "?").join(", ")})`)
    .bind(...emails)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** The viewer's time zone, if it's one the runtime knows; otherwise UTC. */
function zoneOf(value: string | null): string {
  if (!value) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

/** A moment's calendar day in a time zone, as YYYY-MM-DD. */
function dayFormat(timeZone: string): (at: number) => string {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (at) => format.format(at);
}

/** The last `count` calendar days in a time zone, ending today, oldest first. */
function lastDays(now: number, timeZone: string, count: number): string[] {
  const today = Date.parse(`${dayFormat(timeZone)(now)}T00:00:00Z`);
  return Array.from({ length: count }, (_, at) => new Date(today - (count - 1 - at) * DAY_MS).toISOString().slice(0, 10));
}

type UsageRow = { day: string; lobby: number; here: number; talking: number; peak: number; people: number | null; open: number };

/** Time on the floors since a day, as the rooms count it (worker-realtime usage.ts), whose days are UTC: offices apart from the lobby, or one office. */
const usageFrom = (env: Env, since: string, office = "") =>
  env.DB.prepare(
    `SELECT day, office_id LIKE 'lobby-%' AS lobby, SUM(person_minutes) AS here,
            SUM(sfu_minutes + call_minutes) AS talking, MAX(peak_people) AS peak,
            SUM(people) AS people, SUM(person_minutes > 0) AS open
       FROM usage_daily WHERE day >= ?1 AND (?2 = '' OR office_id = ?2) GROUP BY day, lobby`,
  ).bind(since, office);

/** Those rows as a number for each day, zeros included. */
function usageOn(days: string[], rows: UsageRow[]) {
  const each = (lobby: boolean) => {
    const found = new Map(rows.filter((row) => !!row.lobby === lobby).map((row) => [row.day, row]));
    const of = (key: "here" | "talking" | "peak" | "people" | "open") => days.map((day) => found.get(day)?.[key] ?? 0);
    return { here: of("here"), talking: of("talking"), peak: of("peak"), people: of("people"), open: of("open") };
  };
  return { offices: each(false), lobby: each(true) };
}

/**
 * People, not agents. An agent has a row in users too (agents.ts), kept
 * after it's removed so what it said keeps its name; it's never a guest and
 * never has an address, while every account signs in by its address. So an
 * account without one is an agent, present or past: left out of every count
 * of people, and listed on its own.
 */
const HUMAN = "u.is_guest = 0 AND u.email IS NOT NULL";
const AGENT = "u.is_guest = 0 AND u.email IS NULL";

/** An account as the admin view lists it; an agent with the tool it runs in (`agent`), or "removed" once it's gone. */
const PERSON = `u.id, u.display_name AS displayName, u.email, u.character, u.face, u.country,
  u.created_at AS createdAt, u.last_active_at AS lastActiveAt, u.google_sub IS NOT NULL AS google, u.is_guest AS guest,
  CASE WHEN ${AGENT} THEN COALESCE((SELECT ag.client FROM agents ag WHERE ag.id = u.id), 'removed') END AS agent`;

/** Who the admin lists are of: accounts, agents, or guests (kept for a week). */
const KINDS = {
  accounts: HUMAN,
  agents: AGENT,
  guests: "u.is_guest = 1",
} as const;

/** Faces by id, for people known only by id and name (the lobby's door, the lobby's chat). */
async function facesOf(env: Env, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].slice(0, 100);
  if (!unique.length) return new Map();
  const { results } = await env.DB.prepare(`SELECT id, face FROM users WHERE id IN (${unique.map(() => "?").join(", ")}) AND face IS NOT NULL AND face != ''`)
    .bind(...unique)
    .all<{ id: string; face: string }>();
  return new Map(results.map((row) => [row.id, row.face]));
}

/** An office as the admin view lists it, with its owner's address and country; this month's usage joined as `um` (bound as ?period). */
const OFFICE = `o.id, o.name, o.plan, o.seats, o.created_at AS createdAt,
  ${STANDING} AS standing, o.trial_ends_at AS trialEndsAt, ow.email AS ownerEmail, ow.country AS ownerCountry,
  (SELECT COUNT(*) FROM memberships m WHERE m.office_id = o.id) AS members,
  o.active_at AS lastActiveAt,
  CASE WHEN s.status IN (${LIVE}) AND s.provider_subscription_id IS NOT NULL THEN s.status END AS billing,
  s.cancel_at AS cancelAt, COALESCE(um.meeting_seconds, 0) AS meetingSeconds`;
const OFFICE_FROM = `offices o
  LEFT JOIN users ow ON ow.id = o.owner_id
  LEFT JOIN subscriptions s ON s.office_id = o.id
  LEFT JOIN usage_monthly um ON um.office_id = o.id AND um.period = ?period`;

/** How many are on each office's floor now, from the rooms; nobody, if they can't be asked. */
const hereIn = (env: Env, ids: string[]): Promise<Record<string, number>> =>
  ids.length ? realtime(env).presenceCounts(ids).catch(() => ({})) : Promise.resolve({});

/** Which page of a list, from 0; anything odd is the first. */
const pageOf = (url: URL) => {
  const page = Number(url.searchParams.get("page"));
  return Number.isSafeInteger(page) && page > 0 ? page : 0;
};

/** A search typed into the list: lower case, and LIKE's wildcards taken literally. */
function searchOf(url: URL) {
  const search = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  return { search, like: `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%` };
}

export function adminRoutes(router: Router): void {
  router
    .add("GET", "/v1/admin/summary", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const now = Date.now();
      const [counts, standings, plans, countries, days, newest] = await env.DB.batch([
        env.DB.prepare(
          `SELECT
             (SELECT COUNT(*) FROM users u WHERE ${HUMAN}) AS accounts,
             (SELECT COUNT(*) FROM users WHERE is_guest = 1) AS guests,
             (SELECT COUNT(*) FROM users u WHERE ${AGENT}) AS agents,
             (SELECT COUNT(*) FROM offices) AS offices,
             (SELECT COUNT(*) FROM users u WHERE ${HUMAN} AND u.last_active_at > ?1) AS activeDay,
             (SELECT COUNT(*) FROM users u WHERE ${HUMAN} AND u.last_active_at > ?2) AS activeWeek,
             (SELECT COUNT(*) FROM users u WHERE ${HUMAN} AND u.created_at > ?2) AS newWeek,
             (SELECT COUNT(*) FROM users u WHERE ${HUMAN} AND u.created_at > ?3) AS newMonth,
             (SELECT COUNT(*) FROM users u WHERE ${HUMAN} AND u.google_sub IS NOT NULL) AS withGoogle,
             (SELECT COUNT(*) FROM help_messages m JOIN help_tickets t ON t.id = m.ticket_id
               WHERE m.from_team = 0 AND m.id > t.team_seen_id) AS helpUnread`,
        ).bind(now - DAY_MS, now - 7 * DAY_MS, now - 30 * DAY_MS),
        env.DB.prepare(`SELECT ${STANDING} AS standing, COUNT(*) AS offices FROM offices o GROUP BY standing`),
        // The little said here about plans (the rest is in Creem's own dashboard): paying offices whose card
        // payment failed, and those ending; and this month's meeting hours across every office.
        env.DB.prepare(
          `SELECT
             (SELECT COUNT(*) FROM subscriptions WHERE provider_subscription_id IS NOT NULL AND status = 'past_due') AS pastDue,
             (SELECT COUNT(*) FROM subscriptions WHERE provider_subscription_id IS NOT NULL AND status IN (${LIVE}) AND cancel_at IS NOT NULL) AS ending`,
        ),
        env.DB.prepare(
          `SELECT country, COUNT(*) AS people FROM users
            WHERE country IS NOT NULL GROUP BY country ORDER BY people DESC LIMIT 20`,
        ),
        // A day's margin either side, so every calendar day in any time zone is whole.
        env.DB.prepare(`SELECT u.created_at AS at FROM users u WHERE ${HUMAN} AND u.created_at > ?1`).bind(now - 32 * DAY_MS),
        // The newest accounts: a way in.
        env.DB.prepare(
          `SELECT u.id, u.display_name AS displayName, u.email, u.face, u.country, u.created_at AS createdAt
             FROM users u WHERE ${HUMAN} ORDER BY u.created_at DESC LIMIT 6`,
        ),
      ]);
      // Sign-ups on each of the last 30 calendar days where the viewer is, oldest
      // first, zeros included; the days come back too, so labels match the bars.
      const zone = zoneOf(new URL(request.url).searchParams.get("tz"));
      const signupDays = lastDays(now, zone, 30);
      const index = new Map(signupDays.map((day, at) => [day, at]));
      const signups = signupDays.map(() => 0);
      const dayIn = dayFormat(zone);
      for (const row of days.results as Array<{ at: number }>) {
        const at = index.get(dayIn(row.at));
        if (at !== undefined) signups[at]++;
      }
      const byStanding = new Map((standings.results as Array<{ standing: string; offices: number }>).map((row) => [row.standing, row.offices]));
      return json({
        counts: counts.results[0],
        standings: Object.fromEntries(STANDINGS.map((standing) => [standing, byStanding.get(standing) ?? 0])),
        countries: countries.results,
        signups,
        signupDays,
        // Nothing reads it since the analytics page; an admin tab left open from before then still expects a list.
        busiest: [],
        newest: newest.results,
        plans: plans.results[0],
      });
    })

    // People, a page at a time, whoever was around most recently first.
    .add("GET", "/v1/admin/users", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const url = new URL(request.url);
      const asked = url.searchParams.get("kind");
      const kind = asked === "agents" || asked === "guests" ? asked : "accounts";
      const { search, like } = searchOf(url);
      const page = pageOf(url);
      const where = `${KINDS[kind]} AND (?1 = '' OR LOWER(u.display_name) LIKE ?2 ESCAPE '\\' OR LOWER(COALESCE(u.email, '')) LIKE ?2 ESCAPE '\\')`;
      const [rows, total] = await env.DB.batch([
        env.DB.prepare(`SELECT ${PERSON} FROM users u WHERE ${where} ORDER BY u.last_active_at DESC, u.id LIMIT ?3 OFFSET ?4`).bind(
          search,
          like,
          PAGE,
          page * PAGE,
        ),
        env.DB.prepare(`SELECT COUNT(*) AS total FROM users u WHERE ${where}`).bind(search, like),
      ]);
      return json({ users: rows.results, page, pageSize: PAGE, total: (total.results[0] as { total: number }).total });
    })

    // One account: everything the list says, and the offices it's in.
    .add("GET", "/v1/admin/users/:id", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const [person, offices, agent] = await env.DB.batch([
        env.DB.prepare(`SELECT ${PERSON} FROM users u WHERE u.id = ?`).bind(params.id),
        env.DB.prepare(
          `SELECT o.id, o.name, o.plan, ${STANDING} AS standing, o.trial_ends_at AS trialEndsAt, m.role, o.owner_id = m.user_id AS owner, m.joined_at AS joinedAt
             FROM memberships m JOIN offices o ON o.id = m.office_id
            WHERE m.user_id = ? ORDER BY o.active_at DESC, m.joined_at`,
        ).bind(params.id),
        // An agent: the office it works in, who added it, and how it connects.
        env.DB.prepare(
          `SELECT a.office_id AS officeId, o.name AS officeName, a.owner_id AS ownerId, ow.display_name AS ownerName, ow.face AS ownerFace,
                  a.oauth_client IS NOT NULL AS signIn, a.created_at AS createdAt
             FROM agents a JOIN offices o ON o.id = a.office_id LEFT JOIN users ow ON ow.id = a.owner_id WHERE a.id = ?`,
        ).bind(params.id),
      ]);
      if (!person.results[0]) throw new HttpError(404, "no_user", "No such account");
      return json({ person: person.results[0], offices: offices.results, agent: agent.results[0] ?? null });
    })

    // Offices, a page at a time, the one with someone around most recently first: all of them, or those of one standing; found by name or owner's address.
    .add("GET", "/v1/admin/offices", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const url = new URL(request.url);
      const { search, like } = searchOf(url);
      const page = pageOf(url);
      const standing = STANDINGS.find((one) => one === url.searchParams.get("standing"));
      const where = `(?1 = '' OR LOWER(o.name) LIKE ?2 ESCAPE '\\' OR LOWER(COALESCE(ow.email, '')) LIKE ?2 ESCAPE '\\')${standing ? ` AND ${STANDING} = '${standing}'` : ""}`;
      const [rows, total] = await env.DB.batch([
        env.DB.prepare(
          `SELECT ${OFFICE} FROM ${OFFICE_FROM.replace("?period", "?3")} WHERE ${where}
            ORDER BY lastActiveAt DESC, o.created_at DESC LIMIT ?4 OFFSET ?5`,
        ).bind(search, like, thisMonth().key, PAGE, page * PAGE),
        env.DB.prepare(`SELECT COUNT(*) AS total FROM offices o LEFT JOIN users ow ON ow.id = o.owner_id WHERE ${where}`).bind(search, like),
      ]);
      const offices = rows.results as Array<{ id: string } & Record<string, unknown>>;
      const here = await hereIn(env, offices.map((office) => office.id));
      // Someone on the floor right now is as recent as it gets: those offices come first.
      const listed = offices.map((office) => ({ ...office, here: here[office.id] ?? 0 }));
      return json({
        offices: [...listed.filter((office) => office.here > 0), ...listed.filter((office) => office.here === 0)],
        page,
        pageSize: PAGE,
        total: (total.results[0] as { total: number }).total,
      });
    })

    // One office: everything the list says, its people (with which of them are on its floor now), and its conversation with the team.
    .add("GET", "/v1/admin/offices/:id", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const [office, members, ticket, agents] = await env.DB.batch([
        env.DB.prepare(`SELECT ${OFFICE} FROM ${OFFICE_FROM.replace("?period", "?2")} WHERE o.id = ?1`).bind(params.id, thisMonth().key),
        env.DB.prepare(
          `SELECT u.id, u.display_name AS displayName, u.email, u.face, m.role, m.joined_at AS joinedAt,
                  u.last_active_at AS lastActiveAt, u.country, u.id = o.owner_id AS owner
             FROM memberships m JOIN users u ON u.id = m.user_id JOIN offices o ON o.id = m.office_id
            WHERE m.office_id = ?1 ORDER BY u.last_active_at DESC, owner DESC`,
        ).bind(params.id),
        // The open one, or the latest.
        env.DB.prepare(
          "SELECT id, status FROM help_tickets WHERE office_id = ? AND lobby = 0 ORDER BY status = 'open' DESC, updated_at DESC LIMIT 1",
        ).bind(params.id),
        // Its agents, with who added each.
        env.DB.prepare(
          `SELECT a.id, u.display_name AS displayName, u.face, a.client, ow.display_name AS ownerName, u.last_active_at AS lastActiveAt
             FROM agents a JOIN users u ON u.id = a.id LEFT JOIN users ow ON ow.id = a.owner_id
            WHERE a.office_id = ? ORDER BY u.last_active_at DESC`,
        ).bind(params.id),
      ]);
      const found = office.results[0];
      if (!found) throw new HttpError(404, "no_office", "No such office");
      // Who is on its floor, by name from the room itself, and how many.
      const [here, people] = await Promise.all([
        hereIn(env, [params.id]),
        realtime(env)
          .officePresence([params.id])
          .catch(() => ({}) as Record<string, Array<{ id: string }>>),
      ]);
      const present = new Set((people[params.id] ?? []).map((one) => one.id));
      return json({
        office: { ...found, here: here[params.id] ?? present.size },
        // Whoever is on the floor now first, then whoever was around most recently.
        members: (members.results as Array<{ id: string } & Record<string, unknown>>)
          .map((member) => ({ ...member, here: present.has(member.id) }))
          .sort((a, b) => Number(b.here) - Number(a.here)),
        ticket: ticket.results[0] ?? null,
        agents: agents.results,
      });
    })

    // Time on the floors day by day, every office together (or the one asked for) and the lobby.
    .add("GET", "/v1/admin/usage", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const days = lastDays(Date.now(), "UTC", USAGE_DAYS);
      const { results } = await usageFrom(env, days[0], new URL(request.url).searchParams.get("office") ?? "").all<UsageRow>();
      return json({ days, ...usageOn(days, results) });
    })

    // The analytics page: the same days for every office and the lobby, accounts made on each, and every office made or
    // used in the last three months with its own days, from which the page works out who comes back and who has gone quiet.
    .add("GET", "/v1/admin/analytics", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const days = lastDays(Date.now(), "UTC", USAGE_DAYS);
      const since = days[USAGE_DAYS - OFFICE_DAYS];
      const [usage, accounts, offices, used] = await env.DB.batch([
        usageFrom(env, days[0]),
        env.DB.prepare(
          `SELECT date(u.created_at / 1000, 'unixepoch') AS day, COUNT(*) AS accounts
             FROM users u WHERE ${HUMAN} AND u.created_at >= ?1 GROUP BY 1`,
        ).bind(Date.parse(`${days[0]}T00:00:00Z`)),
        env.DB.prepare(
          `SELECT o.id, o.name, o.plan, ${STANDING} AS standing, o.trial_ends_at AS trialEndsAt, o.created_at AS createdAt,
                  (SELECT COUNT(*) FROM memberships m WHERE m.office_id = o.id) AS members
             FROM offices o
            WHERE o.created_at >= ?1 OR o.id IN (SELECT office_id FROM usage_daily WHERE day >= ?2 AND person_minutes > 0)
            ORDER BY o.created_at DESC`,
        ).bind(Date.parse(`${since}T00:00:00Z`), since),
        env.DB.prepare(
          `SELECT office_id AS id, day, person_minutes AS here, sfu_minutes + call_minutes AS talking, peak_people AS peak, COALESCE(people, 0) AS people
             FROM usage_daily WHERE day >= ?1 AND person_minutes > 0 AND office_id NOT LIKE 'lobby-%'`,
        ).bind(since),
      ]);
      const dayAt = new Map(days.map((day, at) => [day, at]));
      const officeAt = new Map((offices.results as Array<{ id: string }>).map((office, at) => [office.id, at]));
      const made = new Map((accounts.results as Array<{ day: string; accounts: number }>).map((row) => [row.day, row.accounts]));
      return json({
        days,
        ...usageOn(days, usage.results as unknown as UsageRow[]),
        accounts: days.map((day) => made.get(day) ?? 0),
        teams: offices.results,
        // Small rows, as there are many: which office, which day, then its numbers. An office since closed is left out.
        used: (used.results as unknown as Array<{ id: string; day: string } & Record<"here" | "talking" | "peak" | "people", number>>)
          .filter((row) => officeAt.has(row.id))
          .map((row) => [officeAt.get(row.id), dayAt.get(row.day), row.here, row.talking, row.peak, row.people]),
      });
    })

    // Who is around right now: each office with someone on its floor, with who (from the rooms themselves), and
    // the lobby. An office's active_at is set as people come and go and every hour while they stay (worker-realtime
    // usage.ts), so the offices used in the last two hours are the only ones that can have anyone on the floor.
    .add("GET", "/v1/admin/live", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const now = Date.now();
      const [candidates, working] = await env.DB.batch([
        env.DB.prepare(
          `SELECT o.id, o.name, o.plan, ${STANDING} AS standing, o.trial_ends_at AS trialEndsAt,
                  (SELECT COUNT(*) FROM memberships m WHERE m.office_id = o.id) AS members
             FROM offices o WHERE o.active_at > ? ORDER BY o.active_at DESC LIMIT 60`,
        ).bind(now - 2 * 60 * 60 * 1000),
        // Agents that called in the last quarter of an hour: the ones at work now.
        env.DB.prepare("SELECT COUNT(*) AS agents FROM agents a JOIN users u ON u.id = a.id WHERE u.last_active_at > ?").bind(now - 15 * 60 * 1000),
      ]);
      const offices = candidates.results as Array<{ id: string } & Record<string, unknown>>;
      const ids = offices.map((office) => office.id);
      const rooms = realtime(env);
      const [present, counts, lobby] = await Promise.all([
        ids.length ? rooms.officePresence(ids).catch(() => ({}) as Record<string, PresentPerson[]>) : ({} as Record<string, PresentPerson[]>),
        hereIn(env, ids),
        rooms.lobbyPeople().catch(() => ({ here: 0, faces: [] })),
      ]);
      const faces = await facesOf(env, lobby.faces.map((one) => one.id));
      const live = offices
        .map((office) => {
          const people = present[office.id] ?? [];
          return { ...office, here: Math.max(counts[office.id] ?? 0, people.length), people };
        })
        .filter((office) => office.here > 0)
        .sort((a, b) => b.here - a.here);
      return json(
        {
          offices: live,
          lobby: { here: lobby.here, people: lobby.faces.map((one) => ({ ...one, face: faces.get(one.id) ?? null })) },
          agentsWorking: (working.results[0] as { agents: number }).agents,
          at: now,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    })

    // An account's name, put right by hand.
    .add("PATCH", "/v1/admin/users/:id", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const displayName = cleanDisplayName((await readJson(request)).displayName);
      if (!displayName) throw new HttpError(400, "name_required", "A name is needed");
      const done = await env.DB.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(displayName, params.id).run();
      if (!done.meta.changes) throw new HttpError(404, "no_user", "No such account");
      return json({ ok: true });
    })

    .add("DELETE", "/v1/admin/users/:id", async ({ request, env, ctx, params }) => {
      const admin = await requireAdmin(env, request, ctx);
      if (params.id === admin.id) throw new HttpError(400, "not_yourself", "An admin can't delete their own account here");
      return json(await deleteAccount(env, params.id));
    })

    // More days of an office's trial: a running one ends later, or an ended one starts again.
    .add("POST", "/v1/admin/offices/:id/trial", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const days = Number((await readJson(request)).days);
      if (!Number.isInteger(days) || days < 1 || days > MOST_TRIAL_DAYS) {
        throw new HttpError(400, "bad_days", `Between 1 and ${MOST_TRIAL_DAYS} days`);
      }
      return json({ trialEndsAt: await extendTrial(env, params.id, days) });
    })

    // An office renamed, or given a plan without payment (Pro at a size: `seats`).
    .add("PATCH", "/v1/admin/offices/:id", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const body = await readJson(request);
      const office = await env.DB.prepare("SELECT id FROM offices WHERE id = ?").bind(params.id).first();
      if (!office) throw new HttpError(404, "no_office", "No such office");
      if (body.name !== undefined) {
        const name = cleanName(body.name);
        if (!name) throw new HttpError(400, "name_required", "Name the office");
        await env.DB.prepare("UPDATE offices SET name = ? WHERE id = ?").bind(name, params.id).run();
      }
      if (body.plan !== undefined) await givePlan(env, params.id, String(body.plan), body.seats);
      return json({ ok: true });
    })

    .add("DELETE", "/v1/admin/offices/:id", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const office = await env.DB.prepare("SELECT id FROM offices WHERE id = ?").bind(params.id).first();
      if (!office) throw new HttpError(404, "no_office", "No such office");
      await closeOffice(env, params.id);
      return json({ ok: true });
    })

    // What the app's email looks like in a real inbox, sent to the admin (or an address they give).
    .add("POST", "/v1/admin/email-test", async ({ request, env, ctx }) => {
      const admin = await requireAdmin(env, request, ctx);
      const { to } = await readJson(request);
      const address = typeof to === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim()) ? to.trim() : admin.email!;
      const { html, text } = letter({
        preview: "A test of how TinyFloor's email looks and arrives.",
        heading: "This is a test email",
        paragraphs: ["It shows how email from TinyFloor looks, and checks that it arrives in the inbox, not in spam.", "Replies go to support@tinyfloor.com."],
        button: { label: "Open TinyFloor", url: "https://app.tinyfloor.com" },
        footnote: "Sent from the admin page to test email.",
      });
      const sent = await sendEmail(env, { to: address, subject: "TinyFloor test email", html, text, kind: "test" });
      return json({ sent, to: address });
    })

    .add("GET", "/v1/admin/lobby-chat", async ({ request, env, ctx }) => {
      await requireAdmin(env, request, ctx);
      const url = new URL(request.url);
      const before = Number(url.searchParams.get("before"));
      const page = await realtime(env).lobbyChat(url.searchParams.get("channel") ?? "", before > 0 ? before : undefined);
      // The chat keeps names, not faces: theirs as they are now, from their accounts.
      const faces = await facesOf(env, page.messages.map((message) => message.author));
      const messages = page.messages.map((message) => ({ ...message, authorFace: faces.get(message.author) ?? null }));
      return json({ ...page, messages }, { headers: { "Cache-Control": "no-store" } });
    })

    .add("PATCH", "/v1/admin/lobby-chat/:seq", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      const { body } = await readJson(request);
      if (typeof body !== "string" || !body.trim()) throw new HttpError(400, "empty_message", "A message needs some text");
      if (!(await realtime(env).moderateLobbyChat(messageSeq(params.seq), { body }))) {
        throw new HttpError(404, "message_gone", "That message is gone");
      }
      return json({ ok: true });
    })

    .add("DELETE", "/v1/admin/lobby-chat/:seq", async ({ request, env, ctx, params }) => {
      await requireAdmin(env, request, ctx);
      if (!(await realtime(env).moderateLobbyChat(messageSeq(params.seq), { remove: true }))) {
        throw new HttpError(404, "message_gone", "That message is gone");
      }
      return json({ ok: true });
    });
}

/**
 * An account deleted by hand. The offices it owns don't go with it while
 * anyone else is in them: each passes to the longest-standing admin, or
 * else the longest-standing member, who becomes one. An office with nobody
 * else in it closes. An office whose plan still renews stops everything: the
 * plan has to be cancelled first, the same as when its owner closes it.
 */
async function deleteAccount(env: Env, userId: string) {
  const user = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(userId).first();
  if (!user) throw new HttpError(404, "no_user", "No such account");

  const { results: owned } = await env.DB.prepare("SELECT id, name FROM offices WHERE owner_id = ?")
    .bind(userId)
    .all<{ id: string; name: string }>();
  for (const office of owned) {
    const live = await liveSubscription(env, office.id);
    if (live && !live.cancel_at) {
      throw new HttpError(409, "owns_paid_office", `${office.name} is on a paid plan that still renews; cancel it first`);
    }
  }

  const handedOver: string[] = [];
  const closed: string[] = [];
  for (const office of owned) {
    const next = await env.DB.prepare(
      `SELECT user_id FROM memberships WHERE office_id = ? AND user_id != ?
        ORDER BY role = 'admin' DESC, joined_at LIMIT 1`,
    )
      .bind(office.id, userId)
      .first<{ user_id: string }>();
    if (next) {
      await env.DB.batch([
        env.DB.prepare("UPDATE offices SET owner_id = ? WHERE id = ?").bind(next.user_id, office.id),
        env.DB.prepare("UPDATE memberships SET role = 'admin' WHERE office_id = ? AND user_id = ?").bind(office.id, next.user_id),
      ]);
      handedOver.push(office.id);
    } else {
      await closeOffice(env, office.id);
      closed.push(office.id);
    }
  }

  const { results: memberOf } = await env.DB.prepare("SELECT office_id FROM memberships WHERE user_id = ?")
    .bind(userId)
    .all<{ office_id: string }>();
  // Sessions and memberships go with the account (ON DELETE CASCADE); invitations it made go too.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM invites WHERE created_by = ?").bind(userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  // Anyone still on a floor is let go of there too.
  await Promise.all(memberOf.map(({ office_id }) => realtime(env).removeMember(office_id, userId).catch(() => undefined)));
  return { ok: true, handedOver, closed };
}

function messageSeq(value: string): number {
  const seq = Number(value);
  if (!Number.isSafeInteger(seq) || seq <= 0) throw new HttpError(400, "bad_message", "No such message");
  return seq;
}
