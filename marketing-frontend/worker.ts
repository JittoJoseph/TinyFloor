// The site's worker (wrangler.jsonc `main`). Every page is built ahead of time
// and deployed as a file at its own address (Astro), which
// Cloudflare serves without running this at all. What reaches it is every
// address with no file: the analytics relay, the redirects (old app links,
// retired pages, `/en/...`), and the 404 page. Run the Worker locally for production redirect and error checks.
import { defaultLocale, localeCodes } from "../web-shared/src/lib/i18n/routing";
import { PROBE } from "../web-shared/src/lib/probe";
import { RELAY_PATH } from "../web-shared/src/lib/relay";
import { APP_PATH } from "../web-shared/src/lib/site";
import { RETIRED } from "./src/lib/retired";

interface Env {
  ASSETS: { fetch(input: Request | string | URL, init?: RequestInit): Promise<Response> };
  /** Where the app is (wrangler.jsonc `vars`): app links found here go on there. */
  APP_URL: string;
}

/** What every answer of the site says; the files get the same from _headers. */
const SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

const LOCALES = new Set<string>(localeCodes);

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith(`${RELAY_PATH}/`)) return relay(request, url);
    const response = route(request, url, env);
    return withHeaders(response instanceof Promise ? await response : response);
  },
};
export default worker;

function route(request: Request, url: URL, env: Env): Response | Promise<Response> {
  const { pathname, search } = url;
  // `/pricing/` is `/pricing`. (A file's own address with a slash is redirected before this runs.)
  if (pathname.length > 1 && pathname.endsWith("/")) return redirect(`${pathname.replace(/\/+$/, "") || "/"}${search}`, url, 308);

  // Scanners probing for WordPress, PHP, dotfiles and the like.
  if (PROBE.test(pathname)) return plainNotFound();

  const [, first = ""] = pathname.split("/");
  const locale = LOCALES.has(first) ? first : null;
  const rest = locale ? pathname.slice(first.length + 1) || "/" : pathname;

  // Files carry no locale (`/sv/credits.txt` is `/credits.txt`), and one that isn't there is a plain 404.
  if (/\.[^/]+$/.test(pathname)) return locale && !rest.slice(1).includes("/") ? redirect(`${rest}${search}`, url, 308) : plainNotFound();

  // The app moved to its own address: its links, including every one shared before the move, go on there as they are.
  if (APP_PATH.test(rest)) return redirect(`${pathname}${search}`, new URL(env.APP_URL), 308);

  // The retired public directories no longer have page modules in the static output.
  const prefix = locale && locale !== defaultLocale ? `/${locale}` : "";
  if (rest === "/people") return redirect(`${prefix || "/"}${search}`, url, 308);
  if (rest === "/rooms") return redirect(`${prefix}/lobby${search}`, new URL(env.APP_URL), 308);

  const retired = RETIRED[rest];
  if (retired) return redirect(`${prefix}${retired}${search}`, url, 308);

  // English is never prefixed: `/en/pricing` is `/pricing`.
  if (locale === defaultLocale) return redirect(`${rest}${search}`, url, 308);

  return missing(locale ?? defaultLocale, request, env);
}

/** The 404 page in the address's language, built ahead of time (app/[locale]/missing). */
async function missing(locale: string, request: Request, env: Env): Promise<Response> {
  const page = await env.ASSETS.fetch(new URL(`/cdn-cgi/_pages/${locale}/missing`, request.url));
  if (!page.ok) {
    await page.body?.cancel();
    return plainNotFound();
  }
  return new Response(request.method === "HEAD" ? null : page.body, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate" },
  });
}

function redirect(to: string, base: URL, status: 301 | 308): Response {
  return new Response(null, { status, headers: { location: new URL(to, base).toString() } });
}

function plainNotFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600", "x-robots-tag": "noindex" },
  });
}

function withHeaders(response: Response): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!response.headers.has(name)) response.headers.set(name, value);
  }
  return response;
}

/**
 * PostHog through our own address (web-shared/lib/relay.ts): `/tf/static/...`
 * and `/tf/array/...` from its asset host, everything else (events,
 * recordings, flags) from its event host. No cookies go along, but the
 * visitor's IP does, so their country is still theirs and not Cloudflare's.
 */
async function relay(request: Request, url: URL): Promise<Response> {
  const path = url.pathname.slice(RELAY_PATH.length) + url.search;
  const host = path.startsWith("/static/") || path.startsWith("/array/") ? "us-assets.i.posthog.com" : "us.i.posthog.com";
  const headers = new Headers(request.headers);
  for (const name of ["cookie", "authorization", "host"]) headers.delete(name);
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("x-forwarded-for", ip);
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  return fetch(`https://${host}${path}`, { method: request.method, headers, body, redirect: "manual" });
}
