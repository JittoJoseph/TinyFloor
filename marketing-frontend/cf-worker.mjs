// The marketing site's worker entry (wrangler.jsonc `main`): OpenNext's worker,
// with the site's security headers on what it answers. The pages built ahead of
// time are files at their own addresses (static-pages.mjs --as-files), which
// Cloudflare serves without running this worker; it only sees what has no
// file: redirects, the 404 page and the analytics relay.
import next from "./.open-next/worker.js";
import { SECURITY_HEADERS, withHeaders } from "../web-shared/scripts/static-worker.mjs";

export { BucketCachePurge, DOQueueHandler, DOShardedTagCache } from "./.open-next/worker.js";

const worker = {
  async fetch(request, env, ctx) {
    return withHeaders(await next.fetch(request, env, ctx), SECURITY_HEADERS);
  },
};

export default worker;
