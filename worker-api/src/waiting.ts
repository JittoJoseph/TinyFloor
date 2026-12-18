import { realtime, requireOffice } from "./access";
import { letter, sendEmail } from "./email";
import { HttpError, json } from "./http";
import type { Router } from "./router";
import { requireAccount, requireUser } from "./session";

/**
 * Waiting for a seat (docs/pricing.md). Someone who comes to a full office, by
 * its link, an old invitation or their work email, isn't turned away: they
 * wait, and the office's admins hear about it then and there: in the office
 * (a bar, a nudge, a notification and a sound), as a push on their other
 * devices, and by email for the ones who aren't on the floor. They come in by themselves, oldest
 * first, the moment there's a seat: more seats bought, or someone leaving.
 * Waiting costs nothing and holds no seat, and it ends after WAIT_DAYS.
 */

export const WAIT_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** The oldest a wait can be and still count. */
function freshSince(now = Date.now()) {
  return now - WAIT_DAYS * DAY;
}

/** Puts them on the office's list, unless they're on it already; a new name on it is news for its admins. */
export async function waitForSeat(env: Env, officeId: string, user: { id: string; displayName: string }, role = "member"): Promise<void> {
  const now = Date.now();
  // A wait that ran out is gone, so coming back starts a new one.
  await env.DB.prepare("DELETE FROM seat_waits WHERE office_id = ? AND user_id = ? AND created_at < ?").bind(officeId, user.id, freshSince(now)).run();
  const { meta } = await env.DB.prepare("INSERT OR IGNORE INTO seat_waits (office_id, user_id, role, created_at) VALUES (?, ?, ?, ?)")
    .bind(officeId, user.id, role, now)
    .run();
  if (meta.changes) {
    await realtime(env)
      .seatWaitChanged(officeId, { id: user.id, name: user.displayName })
      .catch((error) => console.error("waiting: couldn't tell the office", officeId, error));
    await tellAdmins(env, officeId, user);
  }
  // A seat may have come free since they were turned away (or the counts raced): it's theirs now.
  await fillSeats(env, officeId);
}

export interface Waiting {
  id: string;
  displayName: string;
  email: string | null;
  since: number;
}

/** Who's waiting for a seat, longest first: for the office's admins. */
export async function waitingList(env: Env, officeId: string): Promise<Waiting[]> {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.email, w.created_at FROM seat_waits w JOIN users u ON u.id = w.user_id
     WHERE w.office_id = ? AND w.created_at >= ? ORDER BY w.created_at`,
  )
    .bind(officeId, freshSince())
    .all<{ id: string; display_name: string; email: string | null; created_at: number }>();
  return results.map((row) => ({ id: row.id, displayName: row.display_name, email: row.email, since: row.created_at }));
}

/**
 * Lets in whoever is waiting, oldest first, for as many seats as are free.
 * Called wherever seats can come free: a plan bought or grown, a plan given,
 * a trial, someone leaving. Each is told by email, since they may well have
 * closed the page; the office's open tabs read People again.
 */
export async function fillSeats(env: Env, officeId: string): Promise<number> {
  const now = Date.now();
  await env.DB.prepare("DELETE FROM seat_waits WHERE office_id = ? AND created_at < ?").bind(officeId, freshSince(now)).run();
  const office = await env.DB.prepare(
    "SELECT name, seats, (SELECT COUNT(*) FROM memberships WHERE office_id = offices.id) AS used FROM offices WHERE id = ?",
  )
    .bind(officeId)
    .first<{ name: string; seats: number; used: number }>();
  if (!office || office.used >= office.seats) return 0;
  const { results: next } = await env.DB.prepare(
    `SELECT w.user_id, w.role, u.email FROM seat_waits w JOIN users u ON u.id = w.user_id
     WHERE w.office_id = ? ORDER BY w.created_at LIMIT ?`,
  )
    .bind(officeId, office.seats - office.used)
    .all<{ user_id: string; role: string; email: string | null }>();
  const admitted: typeof next = [];
  for (const one of next) {
    // The seat is taken in the statement that counts them, so a join racing this one can't take it twice.
    const [joined, cleared] = await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO memberships (office_id, user_id, role, joined_at)
         SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM memberships WHERE office_id = ?) < ?`,
      ).bind(officeId, one.user_id, one.role === "admin" ? "admin" : "member", now, officeId, office.seats),
      env.DB.prepare(
        "DELETE FROM seat_waits WHERE office_id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM memberships WHERE office_id = ? AND user_id = ?)",
      ).bind(officeId, one.user_id, officeId, one.user_id),
    ]);
    if (joined.meta.changes) admitted.push(one);
    // Already a member (in by another way meanwhile): their place on the list just goes. Otherwise the seats are gone.
    else if (!cleared.meta.changes) break;
  }
  if (!admitted.length) return 0;
  await realtime(env)
    .seatWaitChanged(officeId)
    .catch((error) => console.error("waiting: couldn't tell the office", officeId, error));
  await Promise.all(admitted.map((one) => (one.email ? tellIn(env, one.email, officeId, office.name, one.user_id) : null)));
  return admitted.length;
}

/**
 * Someone is waiting: each admin who isn't on the floor right now (those who
 * are see it there) gets one email, since a person is waiting on them. Not a
 * reminder: it goes once, when it happens.
 */
async function tellAdmins(env: Env, officeId: string, user: { id: string; displayName: string }): Promise<void> {
  try {
    const [{ results: admins }, office, present] = await Promise.all([
      env.DB.prepare(
        "SELECT u.id, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.office_id = ? AND m.role = 'admin' AND u.email_verified = 1 AND u.email IS NOT NULL",
      )
        .bind(officeId)
        .all<{ id: string; email: string }>(),
      env.DB.prepare("SELECT name FROM offices WHERE id = ?").bind(officeId).first<{ name: string }>(),
      realtime(env)
        .officePresence([officeId])
        .then((found) => new Set((found[officeId] ?? []).map((one) => one.id)))
        .catch(() => new Set<string>()),
    ]);
    if (!office) return;
    const name = user.displayName || "Someone";
    const { html, text } = letter({
      preview: `${office.name} is full, so they can't come in yet.`,
      heading: `${name} is waiting for a seat`,
      paragraphs: [
        `${name} tried to join ${office.name}, but every seat is taken, so they're on its waiting list.`,
        "Add seats, or make room, and they come in on their own.",
      ],
      button: { label: "See who's waiting", url: `https://app.tinyfloor.com/office/${encodeURIComponent(officeId)}/people` },
      footnote: `You got this because you're an admin of ${office.name}.`,
    });
    await Promise.all(
      admins
        .filter((admin) => !present.has(admin.id))
        .map((admin) =>
          sendEmail(env, {
            to: admin.email,
            subject: `${name} is waiting for a seat in ${office.name}`,
            html,
            text,
            kind: "office",
            key: `seat-wait:${officeId}:${user.id}:${admin.id}`,
          }),
        ),
    );
  } catch (error) {
    console.error("waiting: couldn't email the admins", officeId, error);
  }
}

/** "You're in": they asked to join, so this is the answer, not a nudge. */
async function tellIn(env: Env, to: string, officeId: string, officeName: string, userId: string): Promise<void> {
  const { html, text } = letter({
    preview: `A seat came free in ${officeName}, and it's yours.`,
    heading: `You're in ${officeName}`,
    paragraphs: [`A seat came free in ${officeName}, so you're a member now. Your team is on the floor.`],
    button: { label: `Open ${officeName}`, url: `https://app.tinyfloor.com/office/${encodeURIComponent(officeId)}` },
    footnote: "You got this because you joined the office's waiting list.",
  });
  await sendEmail(env, { to, subject: `You're in ${officeName}`, html, text, kind: "office", key: `seat:${officeId}:${userId}` }).catch((error) =>
    console.error("waiting: couldn't send the email", error),
  );
}

export function waitingRoutes(router: Router): void {
  router
    // Where you stand: waiting, in (a seat came free), or neither.
    .add("GET", "/v1/offices/:id/wait", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      const member = await env.DB.prepare("SELECT 1 FROM memberships WHERE office_id = ? AND user_id = ?").bind(params.id, user.id).first();
      if (member) return json({ joined: true });
      const row = await env.DB.prepare(
        `SELECT o.name, w.created_at,
                (SELECT COUNT(*) FROM seat_waits e WHERE e.office_id = w.office_id AND e.created_at >= ? AND e.created_at < w.created_at) AS ahead
         FROM seat_waits w JOIN offices o ON o.id = w.office_id
         WHERE w.office_id = ? AND w.user_id = ? AND w.created_at >= ?`,
      )
        .bind(freshSince(), params.id, user.id, freshSince())
        .first<{ name: string; created_at: number; ahead: number }>();
      if (!row) throw new HttpError(404, "not_waiting", "Not waiting for this office");
      return json({ waiting: { officeId: params.id, officeName: row.name, since: row.created_at, ahead: row.ahead } });
    })

    // Not waiting any more.
    .add("DELETE", "/v1/offices/:id/wait", async ({ request, env, ctx, params }) => {
      const user = await requireAccount(env, request, ctx);
      const { meta } = await env.DB.prepare("DELETE FROM seat_waits WHERE office_id = ? AND user_id = ?").bind(params.id, user.id).run();
      if (meta.changes) await realtime(env).seatWaitChanged(params.id).catch(() => {});
      return json({ ok: true });
    })

    // An admin taking someone off the list.
    .add("DELETE", "/v1/offices/:id/waiting/:userId", async ({ request, env, ctx, params }) => {
      const user = await requireUser(env, request, ctx);
      await requireOffice(env, params.id, user.id, ["admin"]);
      const { meta } = await env.DB.prepare("DELETE FROM seat_waits WHERE office_id = ? AND user_id = ?").bind(params.id, params.userId).run();
      if (meta.changes) await realtime(env).seatWaitChanged(params.id).catch(() => {});
      return json({ waiting: await waitingList(env, params.id) });
    });
}
