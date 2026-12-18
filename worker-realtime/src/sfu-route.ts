import { MEDIA_KINDS, VIDEO_QUALITIES, type MediaKind, type SfuPulled, type VideoQuality } from "shared-protocol";
import { SfuApi, SfuError, simulcast } from "./sfu";
import { SESSION_LIFETIME_MS, signSfu, verifySfu, type SessionToken } from "./sfu-token";

/** `/sfu/:op`: a meeting's media requests to the SFU, sent by the browser itself (SfuMeeting). */
export const SFU_PATH = /^\/sfu\/(publish|pull|answer|layer|close)$/;

/** A session description of a big meeting runs to tens of kilobytes; nothing asked here comes near this. */
const MOST_BODY_BYTES = 256 * 1024;
const MOST_MIDS = 64;

type Body = Record<string, unknown>;
class Refused extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

/**
 * The browser's requests to Cloudflare's SFU, with our credentials added. The
 * room no longer makes them: it decides who may receive what (grants, signed
 * in room.ts) and this only checks the signatures and builds each request
 * from what they say, so nobody can ask for a session or a track they weren't
 * given. Each request is a Worker of its own, with nothing else waiting on it.
 * The body is JSON sent as text/plain, so the browser asks no preflight.
 */
export async function routeSfu(request: Request, env: Env, op: string): Promise<Response> {
  const origin = request.headers.get("Origin");
  const allowed = !!origin && env.SITE_ORIGINS.split(",").includes(origin);
  const cors: Record<string, string> = allowed ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {};
  if (request.method === "OPTIONS") {
    return new Response(null, { status: allowed ? 204 : 403, headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
  }
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  if (!allowed) return reply({ error: "forbidden" }, 403);
  if (request.method !== "POST") return reply({ error: "bad_request" }, 405);

  try {
    const text = await request.text();
    if (text.length > MOST_BODY_BYTES) throw new Refused("bad_request", 413);
    let body: Body;
    try {
      body = JSON.parse(text) as Body;
    } catch {
      throw new Refused("bad_request", 400);
    }
    if (!body || typeof body !== "object") throw new Refused("bad_request", 400);
    const sfu = new SfuApi(env.REALTIME_APP_ID, env.REALTIME_APP_SECRET);
    const secret = env.TICKET_SECRET;
    switch (op) {
      case "publish":
        return reply(await publish(sfu, secret, body));
      case "pull":
        return reply(await pull(sfu, secret, body));
      case "answer": {
        const session = await sessionOf(body, secret);
        await sfu.renegotiate(session.sid, sdpOf(body));
        return reply({});
      }
      case "layer":
        return reply(await layer(sfu, secret, body));
      default: {
        const session = await sessionOf(body, secret);
        const mids = Array.isArray(body.mids) ? body.mids : [];
        if (!mids.length || mids.length > MOST_MIDS || !mids.every(isMid)) throw new Refused("bad_request", 400);
        await sfu.closeTracks(session.sid, mids as string[]);
        return reply({});
      }
    }
  } catch (error) {
    if (error instanceof Refused) return reply({ error: error.code }, error.status);
    if (error instanceof SfuError) return reply({ error: error.code }, error.code === "sfu_timeout" ? 504 : 502);
    throw error;
  }
}

/** Our sending tracks onto the session, a new one made first for someone holding a grant. */
async function publish(sfu: SfuApi, secret: string, body: Body) {
  const tracks = Array.isArray(body.tracks) ? (body.tracks as { mid?: unknown; kind?: unknown }[]) : [];
  const valid =
    tracks.length > 0 &&
    tracks.length <= MEDIA_KINDS.length &&
    tracks.every((track) => isMid(track.mid) && MEDIA_KINDS.includes(track.kind as MediaKind)) &&
    new Set(tracks.map((track) => track.kind)).size === tracks.length;
  if (!valid) throw new Refused("bad_request", 400);
  const sdp = sdpOf(body);
  const { sid, token } = await sessionOrNew(sfu, secret, body);
  const result = await sfu.newTracks(
    sid,
    tracks.map((track) => ({ location: "local" as const, mid: track.mid as string, trackName: track.kind as string })),
    sdp,
  );
  if (!result.sessionDescription) throw new SfuError(result.tracks?.find((track) => track.errorCode)?.errorCode ?? "sfu_error");
  const failed = tracks.filter((_, index) => result.tracks?.[index]?.errorCode).map((track) => track.kind as MediaKind);
  return { session: token, sdp: result.sessionDescription.sdp, ...(failed.length ? { failed } : {}) };
}

/**
 * The tracks a grant lists, onto the person's receiving session (made now,
 * the first time). Some can fail (not sending yet) while the rest go through:
 * the SFU's offer covers those, and the failures come back to ask for again.
 */
async function pull(sfu: SfuApi, secret: string, body: Body) {
  const grant = await verifySfu(body.grant, "g", secret);
  if (!grant?.pull?.length) throw new Refused("unauthorized", 401);
  const { sid, token, owner } = await sessionOrNew(sfu, secret, body, grant);
  if (owner.sub !== grant.sub || owner.room !== grant.room) throw new Refused("unauthorized", 403);
  const result = await sfu.newTracks(
    sid,
    grant.pull.map((item) => ({
      location: "remote" as const,
      sessionId: item.s,
      trackName: item.k,
      ...(item.k === "mic" ? {} : { simulcast: simulcast(item.k, item.q) }),
    })),
  );
  const exp = Date.now() + SESSION_LIFETIME_MS;
  const tracks: SfuPulled[] = [];
  const failed: { userId: string; kind: MediaKind; code: string }[] = [];
  for (const [index, item] of grant.pull.entries()) {
    const placed = result.tracks?.[index];
    if (placed?.mid && !placed.errorCode) {
      const pull = item.k === "mic" ? undefined : await signSfu({ k: "p", sid, mid: placed.mid, s: item.s, kind: item.k, exp }, secret);
      tracks.push({ userId: item.u, kind: item.k, mid: placed.mid, ...(pull ? { pull } : {}) });
    } else failed.push({ userId: item.u, kind: item.k, code: placed?.errorCode ?? "sfu_error" });
  }
  const sdp = result.requiresImmediateRenegotiation ? result.sessionDescription?.sdp : undefined;
  return { session: token, ...(sdp ? { sdp } : {}), tracks, failed };
}

/** Which layer of received cameras and screens the SFU forwards: a stage's worth of changes at once. */
async function layer(sfu: SfuApi, secret: string, body: Body) {
  const session = await sessionOf(body, secret);
  const changes = Array.isArray(body.changes) ? (body.changes as { pull?: unknown; quality?: unknown }[]) : [];
  if (!changes.length || changes.length > MOST_MIDS) throw new Refused("bad_request", 400);
  const tracks = await Promise.all(
    changes.map(async ({ pull, quality }) => {
      const pulled = await verifySfu(pull, "p", secret);
      if (!pulled || pulled.sid !== session.sid || pulled.kind === "mic") throw new Refused("unauthorized", 403);
      if (!VIDEO_QUALITIES.includes(quality as VideoQuality)) throw new Refused("bad_request", 400);
      return { location: "remote" as const, sessionId: pulled.s, trackName: pulled.kind, mid: pulled.mid, simulcast: simulcast(pulled.kind, quality) };
    }),
  );
  const result = await sfu.updateTracks(session.sid, tracks);
  const sdp = result.requiresImmediateRenegotiation ? result.sessionDescription?.sdp : undefined;
  return sdp ? { sdp } : {};
}

async function sessionOf(body: Body, secret: string): Promise<SessionToken> {
  const session = await verifySfu(body.session, "s", secret);
  if (!session) throw new Refused("unauthorized", 401);
  return session;
}

/** The session the body's token names, or a new one for the grant's holder. */
async function sessionOrNew(sfu: SfuApi, secret: string, body: Body, verified?: { sub: string; room: string }) {
  if (body.session !== undefined) {
    const owner = await sessionOf(body, secret);
    return { sid: owner.sid, token: body.session as string, owner };
  }
  const grant = verified ?? (await verifySfu(body.grant, "g", secret));
  if (!grant) throw new Refused("unauthorized", 401);
  const sid = await sfu.newSession();
  const owner: SessionToken = { k: "s", sid, sub: grant.sub, room: grant.room, exp: Date.now() + SESSION_LIFETIME_MS };
  return { sid, token: await signSfu(owner, secret), owner };
}

function sdpOf(body: Body): string {
  if (typeof body.sdp !== "string" || !body.sdp) throw new Refused("bad_request", 400);
  return body.sdp;
}

function isMid(mid: unknown): mid is string {
  return typeof mid === "string" && mid.length > 0 && mid.length <= 16;
}
