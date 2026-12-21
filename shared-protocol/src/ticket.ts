import type { StatusNote } from "./messages";

export type RoomRole = "admin" | "member" | "guest";

/**
 * What the API vouches for when it lets someone into a room. Signed with
 * TICKET_SECRET, valid for a minute, and checked by the realtime Worker without
 * touching the database.
 */
export interface RoomTicket {
  v: 1;
  room: string;
  sub: string;
  name: string;
  character: string;
  /** Their photo or colour, off the floor (profile.ts); missing on a ticket from before it. */
  face?: string;
  role: RoomRole;
  cap: number;
  /** An office's meeting hours a month, from its plan (docs/pricing.md). Lobby copies have their own. */
  hours?: number;
  /** Their status note as they walk in, while it lasts. */
  note?: StatusNote;
  /** A chat's: how many days back its messages can be read and searched (the office's plan); none is all of them. */
  history?: number;
  /** An AI agent (agent.ts), not a person, with the tool it runs in ("mcp" when not known): marked on the floor, and never counted toward a floor's limit. */
  agent?: string;
  /** The session it's for: a chat knows which of someone's devices have it open, and pushes only to the others. */
  sid?: string;
  exp: number;
}

export const TICKET_LIFETIME_MS = 60_000;

/**
 * Whether a ticket was issued before someone's access was taken away (at
 * `revokedAt`): such a ticket is still unexpired for up to a minute, and must
 * not let them back in. Issued at = expiry less its lifetime.
 */
export const issuedBefore = (ticket: Pick<RoomTicket, "exp">, revokedAt: number | undefined) =>
  revokedAt !== undefined && ticket.exp - TICKET_LIFETIME_MS <= revokedAt;

/** How long a removal is remembered, for refusing tickets issued before it: longer than any ticket lives. */
export const REVOKED_FOR_MS = TICKET_LIFETIME_MS * 3;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keys = new Map<string, Promise<CryptoKey>>();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array | null {
  try {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
    const binary = atob(padded);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function key(secret: string): Promise<CryptoKey> {
  let made = keys.get(secret);
  if (!made) {
    made = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, made);
  }
  return made;
}

/** Claims as `body.signature`, both base64url, signed with HMAC-SHA256: room tickets, and the realtime Worker's media tokens. */
export async function signClaims(claims: object, secret: string): Promise<string> {
  const body = encoder.encode(JSON.stringify(claims));
  const signature = await crypto.subtle.sign("HMAC", await key(secret), body);
  return `${toBase64Url(body)}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The claims of a genuinely signed token, unchecked otherwise; null for anything else. */
export async function openClaims(token: unknown, secret: string): Promise<Record<string, unknown> | null> {
  if (typeof token !== "string" || token.length > 8192) return null;
  const [bodyPart, signaturePart, extra] = token.split(".");
  if (!bodyPart || !signaturePart || extra !== undefined) return null;
  const body = fromBase64Url(bodyPart);
  const signature = fromBase64Url(signaturePart);
  // subtle.verify compares in constant time.
  if (!body || !signature || !(await crypto.subtle.verify("HMAC", await key(secret), signature, body))) return null;
  try {
    const claims = JSON.parse(decoder.decode(body)) as unknown;
    return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const signTicket = (ticket: RoomTicket, secret: string): Promise<string> => signClaims(ticket, secret);

/** The ticket's claims when the signature is genuine and it hasn't expired, otherwise null. */
export async function verifyTicket(token: string | null, secret: string, now = Date.now()): Promise<RoomTicket | null> {
  const ticket = (await openClaims(token, secret)) as RoomTicket | null;
  return ticket && ticket.v === 1 && typeof ticket.exp === "number" && ticket.exp >= now ? ticket : null;
}
