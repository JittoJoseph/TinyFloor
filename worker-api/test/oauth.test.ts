import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { hashToken, randomToken } from "../src/crypto";
import { call, makeUser } from "./helpers";

const API = "https://api.tinyfloor.com";
const BACK = "https://claude.ai/api/mcp/auth_callback";
let addresses = 0;

/** What an app sends: from anywhere, no cookies. */
async function app(path: string, init: { method?: string; json?: unknown; form?: Record<string, string>; token?: string } = {}) {
  const headers: Record<string, string> = { "CF-Connecting-IP": `10.8.0.${++addresses}` };
  let body: string | undefined;
  if (init.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  } else if (init.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(init.form).toString();
  }
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  const response = await exports.default.fetch(`${API}${path}`, { method: init.method ?? (body ? "POST" : "GET"), headers, body });
  return { status: response.status, headers: response.headers, body: (await response.json().catch(() => null)) as Record<string, any> };
}

const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } } };

/** Registering as Claude does, then signing in as someone with an office, up to the code. */
async function signIn(name = "Priya") {
  const person = await makeUser(name);
  const office = (await call<{ office: { id: string } }>(person, "POST", "/v1/offices", { name: `${name} Co` })).body.office.id;
  const registered = await app("/register", { json: { client_name: "Claude", redirect_uris: [BACK] } });
  const clientId = registered.body.client_id as string;
  const verifier = randomToken();
  const challenge = await hashToken(verifier);
  const allow = (extra: Record<string, unknown> = {}) =>
    call<{ redirect: string; agentId: string }>(person, "POST", "/v1/oauth/approve", {
      clientId,
      redirectUri: BACK,
      challenge,
      challengeMethod: "S256",
      state: "xyz",
      officeId: office,
      ...extra,
    });
  return { person, office, clientId, verifier, challenge, allow, registered };
}

const codeFrom = (redirect: string) => new URL(redirect).searchParams.get("code")!;

describe("bringing an agent in by signing in", () => {
  it("points an app with no key to where it signs in", async () => {
    const bare = await app("/mcp", { json: initialize });
    expect(bare.status).toBe(401);
    expect(bare.headers.get("WWW-Authenticate")).toBe(`Bearer resource_metadata="${API}/.well-known/oauth-protected-resource"`);
    expect(bare.headers.get("Access-Control-Allow-Origin")).toBe("*");

    const resource = await app("/.well-known/oauth-protected-resource/mcp");
    expect(resource.body).toMatchObject({ resource: `${API}/mcp`, authorization_servers: [API] });
    const server = await app("/.well-known/oauth-authorization-server");
    expect(server.body).toMatchObject({
      issuer: API,
      authorization_endpoint: `${env.APP_URL}/connect`,
      token_endpoint: `${API}/token`,
      registration_endpoint: `${API}/register`,
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
    });
    expect(server.body.scopes_supported).toContain("offline_access");
  });

  it("makes the person's agent in the office they pick, and the app connects with what it trades the code for", async () => {
    const flow = await signIn();
    expect(flow.registered.status).toBe(201);
    expect((await call(flow.person, "POST", "/v1/oauth/app", { clientId: flow.clientId, redirectUri: BACK })).body).toEqual({ name: "Claude", client: "claude" });

    const allowed = await flow.allow();
    expect(allowed.status).toBe(200);
    const back = new URL(allowed.body.redirect);
    expect(back.origin + back.pathname).toBe(BACK);
    expect(back.searchParams.get("state")).toBe("xyz");

    const agents = (await call<{ agents: Array<Record<string, any>> }>(flow.person, "GET", `/v1/offices/${flow.office}/agents`)).body.agents;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ displayName: "Priya's Claude", client: "claude", signIn: true, owner: { id: flow.person.id } });

    const tokens = await app("/token", {
      form: { grant_type: "authorization_code", code: codeFrom(allowed.body.redirect), code_verifier: flow.verifier, client_id: flow.clientId, redirect_uri: BACK },
    });
    expect(tokens.status).toBe(200);
    expect(tokens.body.token_type).toBe("Bearer");
    expect(tokens.body.access_token).toMatch(/^tfa_/);
    expect(tokens.body.refresh_token).toMatch(/^tfr_/);

    const connected = await app("/mcp", { json: initialize, token: tokens.body.access_token });
    expect(connected.status).toBe(200);
    expect(connected.body.result.serverInfo).toBeTruthy();

    // A code works once.
    const again = await app("/token", {
      form: { grant_type: "authorization_code", code: codeFrom(allowed.body.redirect), code_verifier: flow.verifier, client_id: flow.clientId },
    });
    expect(again.body.error).toBe("invalid_grant");

    // The refresh token gets a new key; the old key and refresh token stop working.
    const refreshed = await app("/token", { form: { grant_type: "refresh_token", refresh_token: tokens.body.refresh_token, client_id: flow.clientId } });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).not.toBe(tokens.body.access_token);
    expect((await app("/mcp", { json: initialize, token: tokens.body.access_token })).status).toBe(401);
    expect((await app("/mcp", { json: initialize, token: refreshed.body.access_token })).status).toBe(200);
    expect((await app("/token", { form: { grant_type: "refresh_token", refresh_token: tokens.body.refresh_token } })).body.error).toBe("invalid_grant");
  });

  it("connects as the agent they pick, or a new one they name, so one app can bring several in", async () => {
    const flow = await signIn("Omar");
    const first = await flow.allow();
    const again = await flow.allow({ agentId: first.body.agentId });
    expect(again.body.agentId).toBe(first.body.agentId);
    const another = await flow.allow({ name: "Research" });
    expect(another.body.agentId).not.toBe(first.body.agentId);
    const agents = (await call<{ agents: Array<{ displayName: string }> }>(flow.person, "GET", `/v1/offices/${flow.office}/agents`)).body.agents;
    expect(agents.map((one) => one.displayName)).toEqual(["Omar's Claude", "Research"]);

    // Only their own agents, in that office.
    const other = await makeUser("Other");
    const theirOffice = (await call<{ office: { id: string } }>(other, "POST", "/v1/offices", { name: "Other Co" })).body.office.id;
    const mine = await call(other, "POST", "/v1/oauth/approve", {
      clientId: flow.clientId,
      redirectUri: BACK,
      challenge: flow.challenge,
      challengeMethod: "S256",
      officeId: theirOffice,
      agentId: first.body.agentId,
    });
    expect(mine.status).toBe(404);
  });

  it("refuses a code without the app's verifier, or for another app", async () => {
    const flow = await signIn("Lena");
    const allowed = await flow.allow();
    const code = codeFrom(allowed.body.redirect);
    expect((await app("/token", { form: { grant_type: "authorization_code", code, code_verifier: randomToken(), client_id: flow.clientId } })).body.error).toBe(
      "invalid_grant",
    );
    const other = await flow.allow();
    expect(
      (await app("/token", { form: { grant_type: "authorization_code", code: codeFrom(other.body.redirect), code_verifier: flow.verifier, client_id: "someone-else" } }))
        .body.error,
    ).toBe("invalid_grant");
  });

  it("sends nobody to an address the app didn't register, and needs an account in that office", async () => {
    const flow = await signIn("Ines");
    expect((await call(flow.person, "POST", "/v1/oauth/app", { clientId: flow.clientId, redirectUri: "https://evil.example/cb" })).status).toBe(400);
    expect((await flow.allow({ redirectUri: "https://evil.example/cb" })).status).toBe(400);
    expect((await call(flow.person, "POST", "/v1/oauth/app", { clientId: "nope", redirectUri: BACK })).status).toBe(400);

    const stranger = await makeUser("Stranger");
    const theirs = await call(stranger, "POST", "/v1/oauth/approve", {
      clientId: flow.clientId,
      redirectUri: BACK,
      challenge: flow.challenge,
      challengeMethod: "S256",
      officeId: flow.office,
    });
    expect(theirs.status).toBe(404);
    expect((await call(await makeUser("Guest", { guest: true }), "POST", "/v1/oauth/approve", {})).status).toBe(403);

    expect((await app("/register", { json: { redirect_uris: ["javascript:alert(1)"] } })).body.error).toBe("invalid_redirect_uri");
    expect((await app("/register", { json: { redirect_uris: ["http://evil.example/cb"] } })).body.error).toBe("invalid_redirect_uri");
    expect((await app("/register", { json: { client_name: "Cursor", redirect_uris: ["cursor://anysphere.cursor-mcp/oauth/callback"] } })).status).toBe(201);
  });

  it("ends the sign-in's refresh when someone makes a key by hand", async () => {
    const flow = await signIn("Kai");
    const allowed = await flow.allow();
    const tokens = await app("/token", {
      form: { grant_type: "authorization_code", code: codeFrom(allowed.body.redirect), code_verifier: flow.verifier, client_id: flow.clientId },
    });
    await call(flow.person, "POST", `/v1/offices/${flow.office}/agents/${allowed.body.agentId}/key`);
    expect((await app("/token", { form: { grant_type: "refresh_token", refresh_token: tokens.body.refresh_token } })).body.error).toBe("invalid_grant");
  });
});
