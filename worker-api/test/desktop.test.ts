import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { hashToken, randomToken } from "../src/crypto";
import { call, makeUser, SITE } from "./helpers";

const API = "https://api.tinyfloor.com";
let addresses = 0;

/** The app's side: a secret it keeps and the challenge it sends to the browser. */
async function pair() {
  const verifier = randomToken();
  return { verifier, challenge: await hashToken(verifier) };
}

async function exchange(body: unknown, cookie?: string) {
  const response = await exports.default.fetch(`${API}/v1/auth/desktop/exchange`, {
    method: "POST",
    headers: {
      Origin: SITE,
      "Content-Type": "application/json",
      "CF-Connecting-IP": `10.9.0.${++addresses}`,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  const setCookie = response.headers.get("Set-Cookie");
  return { status: response.status, body: (await response.json()) as Record<string, any>, cookie: setCookie?.split(";")[0], setCookie };
}

describe("signing in to the desktop app through the browser", () => {
  it("gives the app a session of its own for the account signed in in the browser, once", async () => {
    const browser = await makeUser("Mara");
    const { verifier, challenge } = await pair();
    const made = await call<{ code: string }>(browser, "POST", "/v1/auth/desktop/codes", { challenge });
    expect(made.status).toBe(201);

    const app = await exchange({ code: made.body.code, verifier });
    expect(app.status).toBe(200);
    expect(app.body.user).toMatchObject({ id: browser.id, displayName: "Mara", guest: false });
    expect(app.setCookie).toMatch(/Max-Age=7776000/);
    expect(app.cookie).not.toBe(browser.cookie);
    expect((await call({ id: browser.id, cookie: app.cookie! }, "GET", "/v1/session")).body).toMatchObject({ user: { id: browser.id } });

    // A code works once.
    expect((await exchange({ code: made.body.code, verifier })).status).toBe(400);
  });

  it("refuses a code without the app's secret", async () => {
    const browser = await makeUser("Mara");
    const { challenge } = await pair();
    const made = await call<{ code: string }>(browser, "POST", "/v1/auth/desktop/codes", { challenge });
    const stolen = await exchange({ code: made.body.code, verifier: randomToken() });
    expect(stolen.status).toBe(400);
    expect(stolen.setCookie).toBeNull();
  });

  it("refuses a code past its two minutes", async () => {
    const browser = await makeUser("Mara");
    const { verifier, challenge } = await pair();
    const made = await call<{ code: string }>(browser, "POST", "/v1/auth/desktop/codes", { challenge });
    await env.DB.prepare("UPDATE desktop_codes SET expires_at = ? WHERE code_hash = ?")
      .bind(Date.now() - 1, await hashToken(made.body.code))
      .run();
    expect((await exchange({ code: made.body.code, verifier })).status).toBe(400);
  });

  it("makes codes only for accounts, and only with a challenge", async () => {
    const guest = await makeUser("Visitor", { guest: true });
    const { challenge } = await pair();
    expect((await call(guest, "POST", "/v1/auth/desktop/codes", { challenge })).status).toBe(403);
    expect((await call(null, "POST", "/v1/auth/desktop/codes", { challenge })).status).toBe(401);
    expect((await call(await makeUser("Mara"), "POST", "/v1/auth/desktop/codes", { challenge: "short" })).status).toBe(400);
  });
});
