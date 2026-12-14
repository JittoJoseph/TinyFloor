import type { RealtimeAdminApi } from "shared-protocol";
import { endTrials, graceEnd, trialEnd } from "./billing";
import { domainAccess, workDomain, type DomainAccess } from "./domains";
import { HttpError } from "./http";

export type OfficeRole = "admin" | "member";

/** Who can share the office's invite link. */
export type InvitePolicy = "everyone" | "admins";
export const INVITE_POLICIES: readonly InvitePolicy[] = ["everyone", "admins"];

export interface Office {
  id: string;
  name: string;
  plan: string;
  /** How many people can be members of this office. */
  seats: number;
  /** The caller's role here. */
  role: OfficeRole;
  ownerId: string;
  /** When the trial on its plan ends, while one runs (docs/pricing.md). */
  trialEndsAt: number | null;
  /** When the trial ended, until a plan is bought or Free is chosen (billing.ts, trialEnd). */
  trialEndedAt: number | null;
  /** After an ended trial, a Free office keeps everyone on the floor until then (billing.ts, graceEnd). */
  graceEndsAt: number | null;
  invitePolicy: InvitePolicy;
  /** The owner's company email domain, when it has one: colleagues there can find the office. */
  joinDomain: string | null;
  /** How they get in: ask an admin, walk straight in, or not find it. */
  domainJoin: DomainAccess;
  /** Which of its own layouts its floor is on (layouts.ts); 0 for Campus. */
  layoutVersion: number;
}

/**
 * The caller's office, or a 404 when they are not a member, so outsiders cannot
 * tell which offices exist. With `roles`, also a 403 unless the role is one of
 * them.
 */
export async function requireOffice(
  env: Env,
  officeId: string,
  userId: string,
  roles?: OfficeRole[],
): Promise<Office> {
  const row = await env.DB.prepare(
    `SELECT o.id, o.name, o.plan, o.seats, o.owner_id, o.trial_ends_at, m.role, o.invite_policy, o.domain_join, o.layout_version,
            CASE WHEN ow.email_verified = 1 THEN ow.email END AS owner_email
     FROM memberships m JOIN offices o ON o.id = m.office_id
     LEFT JOIN users ow ON ow.id = o.owner_id
     WHERE m.office_id = ? AND m.user_id = ?`,
  )
    .bind(officeId, userId)
    .first<{
      id: string;
      name: string;
      plan: string;
      seats: number;
      owner_id: string;
      trial_ends_at: number | null;
      role: OfficeRole;
      invite_policy: string | null;
      domain_join: string | null;
      layout_version: number | null;
      owner_email: string | null;
    }>();
  if (!row) throw new HttpError(404, "not_found", "No such office");
  if (roles && !roles.includes(row.role)) throw new HttpError(403, "not_allowed", "Only an admin can do that");
  // A trial that has just ended goes to Free before anything reads the plan.
  const now = Date.now();
  if (row.plan !== "free" && row.trial_ends_at && row.trial_ends_at > 0 && row.trial_ends_at <= now && (await endTrials(env, row.id, now))) {
    return requireOffice(env, officeId, userId, roles);
  }
  return {
    id: row.id,
    name: row.name,
    plan: row.plan,
    seats: row.seats,
    role: row.role,
    ownerId: row.owner_id,
    trialEndsAt: row.trial_ends_at && row.trial_ends_at > now ? row.trial_ends_at : null,
    trialEndedAt: trialEnd(row.plan, row.trial_ends_at, now),
    graceEndsAt: graceEnd(row.plan, row.trial_ends_at, now),
    invitePolicy: row.invite_policy === "admins" ? "admins" : "everyone",
    joinDomain: workDomain(row.owner_email),
    domainJoin: domainAccess(row.domain_join, workDomain(row.owner_email)),
    layoutVersion: row.layout_version ?? 0,
  };
}

/** The office behind a floor, without requiring membership. */
export async function findOffice(env: Env, officeId: string): Promise<Omit<Office, "role" | "floor" | "trialEndsAt" | "trialEndedAt" | "graceEndsAt" | "invitePolicy" | "joinDomain" | "domainJoin" | "layoutVersion"> | null> {
  const row = await env.DB.prepare("SELECT id, name, plan, seats, owner_id FROM offices WHERE id = ?")
    .bind(officeId)
    .first<{ id: string; name: string; plan: string; seats: number; owner_id: string }>();
  if (!row) return null;
  return { id: row.id, name: row.name, plan: row.plan, seats: row.seats, ownerId: row.owner_id };
}

/** Seats taken. Membership is the seat: an invitation is not, and neither is being online. */
export async function seatsUsed(env: Env, officeId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM memberships WHERE office_id = ?")
    .bind(officeId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export function realtime(env: Env): RealtimeAdminApi {
  return env.REALTIME as unknown as RealtimeAdminApi;
}

/** Names for offices: single spaces, no control characters, trimmed to length. */
export function cleanName(value: unknown, maxLength = 48): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}
