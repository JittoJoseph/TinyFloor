import { COMPAT } from "@/lib/compat";

// Built with the app: what its pages must agree on (lib/compat.ts) and which build this is, for open pages to
// compare with their own (lib/updates.ts).
export const dynamic = "force-static";

export function GET() {
  return Response.json({ compat: COMPAT, build: process.env.APP_BUILD }, { headers: { "Cache-Control": "no-cache" } });
}
