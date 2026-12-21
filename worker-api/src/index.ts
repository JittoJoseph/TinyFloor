import { adminRoutes } from "./admin";
import { agentRoutes, MCP_PATH } from "./agents";
import { authRoutes } from "./auth";
import { emailCodeRoutes } from "./email-codes";
import { billingRoutes, endTrials } from "./billing";
import { calendarRoutes } from "./calendar";
import { callRoutes } from "./calls";
import { allowedOrigin, assertSafeWrite, errorResponse, HttpError, json, preflight, withCors } from "./http";
import { floorRoutes } from "./floor";
import { layoutRoutes } from "./layouts";
import { desktopRoutes } from "./desktop";
import { googleRoutes } from "./google";
import { helpRoutes } from "./help";
import { officeRoutes } from "./offices";
import { pushRoutes } from "./push";
import { spotifyRoutes } from "./spotify";
import { teamRoutes } from "./team";
import { waitingRoutes } from "./waiting";
import { assertSafeUpload, fileRoutes, UPLOAD_PATH } from "./files";
import { pictureRoutes } from "./pictures";
import { runRetention } from "./retention";
import { Router } from "./router";


const WEBHOOK_PATH = "/v1/billing/webhook";

const router = new Router().add("GET", "/v1/health", async ({ env }) => {
  const database = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
  return json({ service: "tinyfloor-api", ok: true, database: database?.ok === 1 });
});
authRoutes(router);
emailCodeRoutes(router);
googleRoutes(router);
desktopRoutes(router);
calendarRoutes(router);
officeRoutes(router);
teamRoutes(router);
waitingRoutes(router);
fileRoutes(router);
pictureRoutes(router);
floorRoutes(router);
layoutRoutes(router);
callRoutes(router);
billingRoutes(router);
adminRoutes(router);
helpRoutes(router);
pushRoutes(router);
spotifyRoutes(router);
agentRoutes(router);

export default {
  async fetch(request, env, ctx) {
    const origin = allowedOrigin(request, env);
    if (request.method === "OPTIONS") return preflight(origin);

    let response: Response;
    try {
      const { pathname } = new URL(request.url);
      // Creem's webhook and agents' MCP are the writes that don't come from the site: a signature, or an agent's key, is their proof.
      if (request.method === "POST" && UPLOAD_PATH.test(pathname)) assertSafeUpload(request, origin);
      else if (request.method !== "GET" && pathname !== WEBHOOK_PATH && pathname !== MCP_PATH) assertSafeWrite(request, origin);
      const match = router.match(request.method, pathname);
      if (!match) throw new HttpError(404, "not_found", "No such endpoint");
      response = await match.handler({ request, env, ctx, params: match.params });
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      response = errorResponse(error);
    }
    return withCors(response, origin);
  },

  /** The daily clean-up, at 03:00 UTC. */
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runRetention(env).then((report) => console.log("retention", JSON.stringify(report))));
    ctx.waitUntil(endTrials(env).then((ended) => console.log("trials ended", ended)));
  },
} satisfies ExportedHandler<Env>;
