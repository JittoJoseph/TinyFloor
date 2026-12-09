import { hashToken, randomToken } from "./crypto";
import { HttpError, json, readJson } from "./http";
import { limitAuth } from "./limits";
import type { Router } from "./router";
import { ACCOUNT_SESSION_MS, createSession, currentUser, endSession, requireAccount } from "./session";
import { account } from "./email-codes";
import { publicUser } from "./auth";

/**
 * Signing in to the desktop app through the browser (docs/desktop.md). Google
 * won't sign in inside an app's webview, so the app opens the browser with a
 * challenge: the SHA-256 of a secret it keeps. Signed in there, the browser
 * asks for a one-time code bound to that challenge and hands it to the app
 * through `tinyfloor://auth?code=`. The app trades the code and its secret for
 * a session of its own. The code alone is useless: whoever catches it on the
 * way would need the secret too.
 */

/** Long enough to get from the browser back to the app. */
const CODE_MS = 2 * 60 * 1000;
/** 32 bytes as unpadded base64url, the shape of both the secret and its hash. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function desktopRoutes(router: Router): void {
  router
    // The browser, signed in, makes a code for the app that sent the challenge.
    .add("POST", "/v1/auth/desktop/codes", async ({ request, env, ctx }) => {
      const user = await requireAccount(env, request, ctx);
      const body = await readJson(request);
      if (typeof body.challenge !== "string" || !TOKEN.test(body.challenge)) {
        throw new HttpError(400, "challenge_required", "Open sign-in from the TinyFloor app again");
      }
      const code = randomToken();
      await env.DB.prepare("INSERT INTO desktop_codes (code_hash, user_id, challenge, expires_at) VALUES (?, ?, ?, ?)")
        .bind(await hashToken(code), user.id, body.challenge, Date.now() + CODE_MS)
        .run();
      return json({ code }, { status: 201 });
    })
    // The app trades the code and its secret for a session. A code works once.
    .add("POST", "/v1/auth/desktop/exchange", async ({ request, env, ctx }) => {
      await limitAuth(env, request);
      const body = await readJson(request);
      const { code, verifier } = body;
      if (typeof code !== "string" || !TOKEN.test(code) || typeof verifier !== "string" || !TOKEN.test(verifier)) {
        throw new HttpError(400, "code_expired", "Sign-in didn't finish. Try again");
      }
      const row = await env.DB.prepare(
        "DELETE FROM desktop_codes WHERE code_hash = ? AND expires_at > ? RETURNING user_id, challenge",
      )
        .bind(await hashToken(code), Date.now())
        .first<{ user_id: string; challenge: string }>();
      if (!row || row.challenge !== (await hashToken(verifier))) {
        throw new HttpError(400, "code_expired", "Sign-in didn't finish. Try again");
      }

      // Signing in from a guest session ends it, as the other ways in do.
      const current = await currentUser(env, request, ctx);
      if (current?.isGuest) ctx.waitUntil(endSession(env, request));
      const { sessionId, cookie } = await createSession(env, request, row.user_id, ACCOUNT_SESSION_MS);
      const user = await account(env, row.user_id, sessionId);
      return json({ user: publicUser(user) }, { headers: { "Set-Cookie": cookie } });
    });
}
