import { openClaims, signClaims, type MediaKind, type VideoQuality } from "shared-protocol";

/**
 * Signed claims for meeting media (sfu-route.ts). The room hands out grants;
 * the route hands back session and pull tokens. Signed with TICKET_SECRET
 * (shared-protocol ticket.ts), under a key of their own.
 */
export type SfuGrant = {
  k: "g";
  sub: string;
  room: string;
  exp: number;
  /** Tracks the holder may receive; none, and it only lets them open a session. */
  pull?: { u: string; k: MediaKind; s: string; q?: VideoQuality }[];
};
/** Proof that a session at the SFU is this person's, in this room. */
export type SessionToken = { k: "s"; sid: string; sub: string; room: string; exp: number };
/** What one received track (by its mid) was granted: a layer change can't point it at anything else. */
export type PullToken = { k: "p"; sid: string; mid: string; s: string; kind: MediaKind; exp: number };
type Token = SfuGrant | SessionToken | PullToken;

export const GRANT_LIFETIME_MS = 30_000;
/** Longer than any meeting: a connection kept past it makes a new session. */
export const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Under a key of their own, so none of them can pass as a room ticket. */
const keyOf = (secret: string) => `sfu:${secret}`;

export const signSfu = (token: Token, secret: string): Promise<string> => signClaims(token, keyOf(secret));

/** The claims of a genuine, unexpired token of that kind, or null. */
export async function verifySfu<K extends Token["k"]>(text: unknown, kind: K, secret: string, now = Date.now()): Promise<Extract<Token, { k: K }> | null> {
  const token = await openClaims(text, keyOf(secret));
  return token?.k === kind && typeof token.exp === "number" && token.exp >= now ? (token as Extract<Token, { k: K }>) : null;
}
