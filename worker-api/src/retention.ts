const DAY_MS = 24 * 60 * 60 * 1000;
/** Rows deleted per job per run, so one run stays small; the next day picks up the rest. */
const BATCH = 1000;

export interface RetentionReport {
  sessions: number;
  guests: number;
  invites: number;
  usage: number;
  help: number;
  emailCodes: number;
  desktopCodes: number;
  oauthCodes: number;
  oauthClients: number;
}

/** The daily clean-up. Each job is safe to run again. */
export async function runRetention(env: Env, now = Date.now()): Promise<RetentionReport> {
  const deleted = (result: D1Result) => result.meta.changes ?? 0;

  const sessions = await env.DB.prepare(
    `DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires_at < ?1 LIMIT ${BATCH})`,
  )
    .bind(now)
    .run();

  // Guests nobody can sign in as any more, idle for a week.
  const guests = await env.DB.prepare(
    `DELETE FROM users WHERE id IN (
       SELECT u.id FROM users u
        WHERE u.is_guest = 1 AND u.last_active_at < ?1
          AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
        LIMIT ${BATCH})`,
  )
    .bind(now - 7 * DAY_MS)
    .run();

  const invites = await env.DB.prepare(
    `DELETE FROM invites WHERE id IN (
       SELECT id FROM invites WHERE MIN(expires_at, COALESCE(accepted_at, expires_at), COALESCE(revoked_at, expires_at)) < ?1
        LIMIT ${BATCH})`,
  )
    .bind(now - 30 * DAY_MS)
    .run();

  // Chat trims itself as it writes, so there is nothing to do for it here.
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 13);
  const usage = await env.DB.prepare("DELETE FROM usage_daily WHERE day < ?1")
    .bind(cutoff.toISOString().slice(0, 10))
    .run();

  // Help and feedback: tickets closed a year ago.
  const help = await env.DB.prepare(
    `DELETE FROM help_tickets WHERE id IN (SELECT id FROM help_tickets WHERE status = 'closed' AND closed_at < ?1 LIMIT ${BATCH})`,
  )
    .bind(now - 365 * DAY_MS)
    .run();

  // Sign-in codes past their ten minutes, once their address's hour of sends is over too (email-codes.ts).
  const emailCodes = await env.DB.prepare(
    `DELETE FROM email_codes WHERE email IN (SELECT email FROM email_codes WHERE expires_at < ?1 AND window_start < ?1 - 3600000 LIMIT ${BATCH})`,
  )
    .bind(now)
    .run();

  // Desktop sign-in codes nobody traded in their two minutes (desktop.ts).
  const desktopCodes = await env.DB.prepare(
    `DELETE FROM desktop_codes WHERE code_hash IN (SELECT code_hash FROM desktop_codes WHERE expires_at < ?1 LIMIT ${BATCH})`,
  )
    .bind(now)
    .run();

  // Agent sign-in codes nobody traded in time, and apps that registered and never brought an agent in (oauth.ts).
  const oauthCodes = await env.DB.prepare(
    `DELETE FROM oauth_codes WHERE code_hash IN (SELECT code_hash FROM oauth_codes WHERE expires_at < ?1 LIMIT ${BATCH})`,
  )
    .bind(now)
    .run();
  const oauthClients = await env.DB.prepare(
    `DELETE FROM oauth_clients WHERE id IN (SELECT id FROM oauth_clients c WHERE created_at < ?1
       AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.oauth_client = c.id) LIMIT ${BATCH})`,
  )
    .bind(now - 30 * DAY_MS)
    .run();

  return {
    sessions: deleted(sessions),
    guests: deleted(guests),
    invites: deleted(invites),
    usage: deleted(usage),
    help: deleted(help),
    emailCodes: deleted(emailCodes),
    desktopCodes: deleted(desktopCodes),
    oauthCodes: deleted(oauthCodes),
    oauthClients: deleted(oauthClients),
  };
}
