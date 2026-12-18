import { CAMPUS_LAYOUT, cleanLayout, layoutFloor, layoutProblems, MAX_ITEMS } from "shared-protocol/layout";
import { requireAdmin } from "./admin";
import { realtime, requireOffice } from "./access";
import { HttpError, json, readJson } from "./http";
import type { Router } from "./router";
import { requireUser } from "./session";

/** A layout sent in is a few tens of kilobytes; nothing an editor makes comes near this. */
const MOST_BYTES = 256 * 1024;

/**
 * An office's own layout (shared-protocol layout.ts, docs/customization.md):
 * its admins arrange it in the office editor and publish it; the office's
 * room keeps it and the floor it makes, and moves everyone onto it.
 */
/** The layout as the editor opens it: the office's own, or Campus; whose desk is whose, by desk. */
async function openLayout(env: Env, officeId: string) {
  const kept = await realtime(env).officeLayout(officeId);
  const layout = (kept.layout && cleanLayout(kept.layout)) || CAMPUS_LAYOUT;
  return json({ layout, version: kept.version, desks: kept.desks, limits: { items: MAX_ITEMS } });
}

/** Publishing: checked, worked out into its floor, and handed to the room, onto the version the editor started from. */
async function publishLayout(env: Env, request: Request, officeId: string) {
  if (Number(request.headers.get("Content-Length") ?? 0) > MOST_BYTES) throw new HttpError(413, "too_large", "That layout is too large");
  const body = await readJson(request);
  const base = body.base;
  if (!Number.isInteger(base) || (base as number) < 0) throw new HttpError(400, "bad_base", "Say which version the layout was made from");
  const layout = cleanLayout(body.layout);
  if (!layout) throw new HttpError(400, "bad_layout", "That isn't a layout this office can have");
  const problems = layoutProblems(layout);
  if (problems.length) return json({ error: { code: "layout_problems", message: "The layout has problems to fix first" }, problems }, { status: 422 });
  // Whatever the checks above let through and still can't be built is the layout's to fix, said as a problem, not a failure.
  let floor;
  try {
    floor = layoutFloor(layout, (base as number) + 1);
  } catch (error) {
    console.error("layout can't be built", officeId, error instanceof Error ? error.message : String(error));
    return json({ error: { code: "layout_problems", message: "The layout has problems to fix first" }, problems: [{ code: "other" }] }, { status: 422 });
  }
  const published = await realtime(env).publishOfficeLayout(officeId, layout, JSON.stringify(floor), base as number);
  if (!published.ok) return json({ error: { code: "layout_changed", message: "Someone published a layout since" }, version: published.version }, { status: 409 });
  await env.DB.prepare("UPDATE offices SET layout_version = ? WHERE id = ?").bind(published.version, officeId).run();
  return json({ version: published.version });
}

/** An office the team arranges from the admin panel: there, but not one of its members. */
async function staffOffice(env: Env, request: Request, ctx: ExecutionContext, id: string) {
  await requireAdmin(env, request, ctx);
  const office = await env.DB.prepare("SELECT id FROM offices WHERE id = ?").bind(id).first<{ id: string }>();
  if (!office) throw new HttpError(404, "no_office", "No such office");
  return office;
}

export function layoutRoutes(router: Router): void {
  router
    .add("GET", "/v1/offices/:id/layout", async ({ request, env, ctx, params }) => {
      const user = await requireUser(env, request, ctx);
      const office = await requireOffice(env, params.id, user.id, ["admin"]);
      return openLayout(env, office.id);
    })
    .add("PUT", "/v1/offices/:id/layout", async ({ request, env, ctx, params }) => {
      const user = await requireUser(env, request, ctx);
      const office = await requireOffice(env, params.id, user.id, ["admin"]);
      return publishLayout(env, request, office.id);
    })

    // The same, for the team from the admin panel: an office arranged for its people, as one of its admins would.
    .add("GET", "/v1/admin/offices/:id/layout", async ({ request, env, ctx, params }) => openLayout(env, (await staffOffice(env, request, ctx, params.id)).id))
    .add("PUT", "/v1/admin/offices/:id/layout", async ({ request, env, ctx, params }) =>
      publishLayout(env, request, (await staffOffice(env, request, ctx, params.id)).id),
    )

    // The floor the office is on, for everyone in it: its own (as JSON, as the room keeps it), or Campus (version 0, no floor).
    .add("GET", "/v1/offices/:id/floor", async ({ request, env, ctx, params }) => {
      const user = await requireUser(env, request, ctx);
      const office = await requireOffice(env, params.id, user.id);
      const own = await realtime(env).officeFloor(office.id);
      const tag = `"floor-${own?.version ?? 0}"`;
      const headers = { ETag: tag, "Cache-Control": "private, no-cache", "Content-Type": "application/json" };
      if (request.headers.get("If-None-Match") === tag) return new Response(null, { status: 304, headers });
      // Passed on as the room keeps it: tens of kilobytes not read and written again.
      return new Response(own ? `{"version":${own.version},"floor":${own.floor}}` : `{"version":0}`, { headers });
    });
}
