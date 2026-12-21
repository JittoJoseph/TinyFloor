import { AGENT_CLIENTS, cleanDisplayName, clientFrom, isCharacter, type AgentClient } from "shared-protocol";
import { requireOffice } from "./access";
import { insertAgent, MCP_PATH, newKey } from "./agents";
import { hashToken, randomToken } from "./crypto";
import { HttpError, json, readJson } from "./http";
import type { Router } from "./router";
import { requireAccount } from "./session";

/**
 * Bringing an agent in by signing in, for people who use Claude or ChatGPT and
 * shouldn't have to handle a key (docs/agents.md). The app is pointed at /mcp
 * with nothing else; the 401 there names PROTECTED_RESOURCE_PATH, which names
 * this server as where to sign in (OAuth 2.1 as MCP uses it). The app registers
 * itself (dynamic client registration) or names itself by a URL (a client ID
 * metadata document), then opens /connect on the site with a PKCE challenge.
 * There the person, signed in, picks an office and which agent it connects as
 * (one of theirs there, or a new one they name) and allows it: that makes a
 * one-time code. Several agents from one app (five Claude Code sessions, say)
 * are several sign-ins, each a new agent. The app trades the code and its verifier at /token for the agent's key
 * as its access token, and a refresh token that gets it a new key later.
 */

export const PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";
const AUTH_SERVER_PATH = "/.well-known/oauth-authorization-server";
const TOKEN_PATH = "/token";
const REGISTER_PATH = "/register";

/** Long enough to get from allowing it back to the app. */
const CODE_MS = 2 * 60 * 1000;
/** What a refresh token starts with. */
const REFRESH_PREFIX = "tfr_";
/** A PKCE verifier, and its S256 challenge (43 characters). */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** At most this many addresses to send people back to, each at most this long. */
const REDIRECTS_MAX = 10;
const REDIRECT_MAX = 512;
/** A metadata document is a little JSON; anything bigger isn't one. */
const DOCUMENT_MAX = 16 * 1024;

/** Paths any site or app may call, so they answer CORS for everyone, without cookies. */
export const isOpenPath = (pathname: string) =>
  pathname.startsWith("/.well-known/") || pathname === TOKEN_PATH || pathname === REGISTER_PATH;
/** The paths that take writes from apps rather than the site, as the MCP endpoint does. */
export const isAppWrite = (pathname: string) => pathname === TOKEN_PATH || pathname === REGISTER_PATH;

/** How an app is shown when it's one we know. */
const APP_NAMES: Partial<Record<AgentClient, string>> = {
  claude: "Claude",
  claudeCode: "Claude Code",
  chatgpt: "ChatGPT",
  codex: "Codex",
  cursor: "Cursor",
  copilot: "Copilot",
  gemini: "Gemini",
  windsurf: "Windsurf",
};

interface Client {
  id: string;
  name: string;
  redirectUris: string[];
}

/** Somewhere it's safe to send a code: HTTPS, this machine over HTTP, or an app's own scheme. */
function safeRedirect(value: unknown): value is string {
  if (typeof value !== "string" || value.length > REDIRECT_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !["javascript:", "data:", "file:", "vbscript:", "blob:"].includes(url.protocol);
}

const cleanAppName = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 64) : "") || "App";

/** The app behind a client id: one that registered here, or one that names itself by a URL. */
async function clientOf(env: Env, clientId: string): Promise<Client | null> {
  if (clientId.startsWith("https://")) return documentClient(clientId);
  const row = await env.DB.prepare("SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?")
    .bind(clientId)
    .first<{ id: string; name: string; redirect_uris: string }>();
  return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[] } : null;
}

/** A client ID metadata document: the app's own JSON at its client id, naming itself and where it may be sent back. */
async function documentClient(clientId: string): Promise<Client | null> {
  try {
    const response = await fetch(clientId, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > DOCUMENT_MAX) return null;
    const doc = JSON.parse(text) as { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown };
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    const redirectUris = doc.redirect_uris.filter(safeRedirect).slice(0, REDIRECTS_MAX);
    return redirectUris.length ? { id: clientId, name: cleanAppName(doc.client_name), redirectUris } : null;
  } catch {
    return null;
  }
}

/** The app and where to send the person back, both checked, or a 400 to show instead of sending them anywhere. */
async function checkedClient(env: Env, clientId: unknown, redirectUri: unknown): Promise<Client & { redirectUri: string }> {
  if (typeof clientId !== "string" || !clientId || clientId.length > REDIRECT_MAX) throw new HttpError(400, "unknown_app", "This app isn't set up to connect");
  const client = await clientOf(env, clientId);
  if (!client) throw new HttpError(400, "unknown_app", "This app isn't set up to connect");
  if (typeof redirectUri !== "string" || !client.redirectUris.includes(redirectUri)) {
    throw new HttpError(400, "bad_redirect", "This app asked to go back somewhere it didn't register");
  }
  return { ...client, redirectUri };
}

/** What kind of app it is, for its mark: from its name, as from what it says when it connects. */
const markOf = (name: string): AgentClient | null => clientFrom(name);

/** An OAuth error as the token endpoint answers them. */
const oauthError = (error: string, description: string, status = 400) =>
  json({ error, error_description: description }, { status, headers: { "Cache-Control": "no-store" } });

/** The token endpoint takes a form (as OAuth says) or JSON. */
async function readForm(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("Content-Type") ?? "";
  if (type.startsWith("application/json")) return readJson(request);
  const form = await request.formData().catch(() => null);
  if (!form) return {};
  return Object.fromEntries([...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/**
 * A new key for the agent and a new refresh token, the old ones dead at once.
 * Signing in (`fresh`), it isn't connected until the app calls with the key,
 * so whoever is watching for that sees it even when it connected a minute ago.
 */
async function tokensFor(env: Env, agentId: string, fresh: boolean): Promise<Response> {
  const { key, hash } = await newKey();
  const refresh = `${REFRESH_PREFIX}${randomToken()}`;
  await env.DB.prepare(`UPDATE agents SET key_hash = ?, refresh_hash = ?${fresh ? ", used_at = NULL" : ""} WHERE id = ?`)
    .bind(hash, await hashToken(refresh), agentId)
    .run();
  return json(
    { access_token: key, token_type: "Bearer", refresh_token: refresh, scope: "offline_access" },
    { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
  );
}

export function oauthRoutes(router: Router): void {
  const metadata = async ({ request }: { request: Request }) => {
    const origin = new URL(request.url).origin;
    return json({
      resource: `${origin}${MCP_PATH}`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: ["offline_access"],
      resource_name: "TinyFloor",
    });
  };

  router
    // Where the MCP endpoint's 401 points: what it is, and who signs people in for it.
    .add("GET", PROTECTED_RESOURCE_PATH, metadata)
    .add("GET", `${PROTECTED_RESOURCE_PATH}${MCP_PATH}`, metadata)

    // How to sign in here: the page on the site, the token endpoint, registering.
    .add("GET", AUTH_SERVER_PATH, async ({ request, env }) => {
      const origin = new URL(request.url).origin;
      return json({
        issuer: origin,
        authorization_endpoint: `${env.APP_URL}/connect`,
        token_endpoint: `${origin}${TOKEN_PATH}`,
        registration_endpoint: `${origin}${REGISTER_PATH}`,
        response_types_supported: ["code"],
        response_modes_supported: ["query"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: ["offline_access"],
        client_id_metadata_document_supported: true,
      });
    })

    // An app registers itself: a name and where to send people back. No secret: it's a public client.
    // Not rate limited by address: apps register from their own servers, for all their users at once.
    .add("POST", REGISTER_PATH, async ({ request, env }) => {
      const body = await readJson(request);
      const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
      if (!uris.length || uris.length > REDIRECTS_MAX || !uris.every(safeRedirect)) {
        return oauthError("invalid_redirect_uri", "Give one to ten redirect URIs: HTTPS, loopback HTTP, or an app's own scheme");
      }
      const id = crypto.randomUUID();
      const name = cleanAppName(body.client_name);
      const now = Date.now();
      await env.DB.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
        .bind(id, name, JSON.stringify(uris), now)
        .run();
      return json(
        {
          client_id: id,
          client_id_issued_at: Math.floor(now / 1000),
          client_name: name,
          redirect_uris: uris,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
        { status: 201 },
      );
    })

    // The sign-in page asks which app this is before showing anything.
    .add("POST", "/v1/oauth/app", async ({ request, env }) => {
      const body = await readJson(request);
      const client = await checkedClient(env, body.clientId, body.redirectUri);
      const mark = markOf(client.name);
      return json({ name: (mark && APP_NAMES[mark]) ?? client.name, client: mark });
    })

    // Allowed: the person's agent in that office for this app, and a code to send the app back with.
    .add("POST", "/v1/oauth/approve", async ({ request, env, ctx }) => {
      const user = await requireAccount(env, request, ctx);
      const body = await readJson(request);
      const client = await checkedClient(env, body.clientId, body.redirectUri);
      if (body.challengeMethod !== "S256" || typeof body.challenge !== "string" || !CHALLENGE.test(body.challenge)) {
        throw new HttpError(400, "bad_challenge", "This app didn't start signing in properly. Try again from the app");
      }
      if (typeof body.officeId !== "string") throw new HttpError(400, "office_required", "Pick an office");
      await requireOffice(env, body.officeId, user.id);

      // The agent it connects as: one of theirs in that office they picked, or a new one.
      const mark = markOf(client.name);
      let agentId: string;
      if (typeof body.agentId === "string" && body.agentId) {
        const theirs = await env.DB.prepare("SELECT id FROM agents WHERE id = ? AND office_id = ? AND owner_id = ?")
          .bind(body.agentId, body.officeId, user.id)
          .first<{ id: string }>();
        if (!theirs) throw new HttpError(404, "not_found", "That agent isn't yours in this office");
        agentId = theirs.id;
        // From here on it's this app's; a key it had stops when the app trades the code.
        await env.DB.prepare("UPDATE agents SET oauth_client = ? WHERE id = ?").bind(client.id, agentId).run();
      } else {
        const appName = (mark && APP_NAMES[mark]) ?? client.name;
        const name = cleanDisplayName(body.name) || cleanDisplayName(`${user.displayName.split(" ")[0]}'s ${appName}`) || appName;
        // Nothing connects with this key: the app gets the real one when it trades the code.
        agentId = await insertAgent(env, {
          officeId: body.officeId,
          ownerId: user.id,
          name,
          character: isCharacter(body.character) ? body.character : undefined,
          client: mark && (AGENT_CLIENTS as readonly string[]).includes(mark) ? mark : "mcp",
          keyHash: await hashToken(randomToken()),
          oauthClient: client.id,
        });
      }

      const code = randomToken();
      await env.DB.prepare(
        "INSERT INTO oauth_codes (code_hash, agent_id, client_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
        .bind(await hashToken(code), agentId, client.id, client.redirectUri, body.challenge, Date.now() + CODE_MS)
        .run();
      const back = new URL(client.redirectUri);
      back.searchParams.set("code", code);
      if (typeof body.state === "string" && body.state) back.searchParams.set("state", body.state);
      back.searchParams.set("iss", new URL(request.url).origin);
      return json({ redirect: back.toString(), agentId });
    })

    // The app trades a code and its verifier, or a refresh token, for the agent's key.
    // Not rate limited by address either: every Claude user's refresh comes from Anthropic's few. Codes and
    // refresh tokens are 32 random bytes, so there's nothing to guess.
    .add("POST", TOKEN_PATH, async ({ request, env }) => {
      const body = await readForm(request);
      const clientId = typeof body.client_id === "string" ? body.client_id : "";

      if (body.grant_type === "authorization_code") {
        const { code, code_verifier: verifier, redirect_uri: redirectUri } = body;
        if (typeof code !== "string" || typeof verifier !== "string" || !VERIFIER.test(verifier)) {
          return oauthError("invalid_request", "Send the code and its code_verifier");
        }
        const row = await env.DB.prepare(
          "DELETE FROM oauth_codes WHERE code_hash = ? AND expires_at > ? RETURNING agent_id, client_id, redirect_uri, challenge",
        )
          .bind(await hashToken(code), Date.now())
          .first<{ agent_id: string; client_id: string; redirect_uri: string; challenge: string }>();
        if (!row || (clientId && row.client_id !== clientId) || (redirectUri !== undefined && redirectUri !== row.redirect_uri)) {
          return oauthError("invalid_grant", "This code doesn't work. Sign in again");
        }
        if ((await hashToken(verifier)) !== row.challenge) return oauthError("invalid_grant", "The code_verifier doesn't match");
        return tokensFor(env, row.agent_id, true);
      }

      if (body.grant_type === "refresh_token") {
        const refresh = body.refresh_token;
        if (typeof refresh !== "string" || !refresh.startsWith(REFRESH_PREFIX)) return oauthError("invalid_request", "Send the refresh_token");
        const row = await env.DB.prepare("SELECT id, oauth_client FROM agents WHERE refresh_hash = ?")
          .bind(await hashToken(refresh))
          .first<{ id: string; oauth_client: string | null }>();
        if (!row || (clientId && row.oauth_client !== clientId)) return oauthError("invalid_grant", "This refresh token doesn't work. Sign in again");
        return tokensFor(env, row.id, false);
      }

      return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
    });
}
