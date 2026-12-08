// After `opennextjs-cloudflare build`: every page built ahead of time, as
// plain files the worker can hand out without starting Next (see
// cf-worker.mjs): the page's HTML, its RSC payload (what the app fetches to
// navigate to it) and the segments of that payload it prefetches. Next serves
// a built page by reading its cache entry (all of those together, 1MB and
// more), parsing and hashing it on every request; the files are streamed as
// they are, so a request costs a millisecond or so.
//
// Only pages Next answers with a 200 are copied; a built redirect or 404 keeps
// going through Next. The files go under /cdn-cgi, which only the worker can
// read, so they are never served at a second address.
//
// With `--as-files` (the site) each page's HTML goes at its own address
// instead (`/de/pricing` is de/pricing.html, `/pricing` pricing.html), with
// the files Next builds once (robots.txt, the sitemaps, the icon): Cloudflare
// hands those out from its cache without running the worker at all, which
// then only sees what has no file (redirects, 404s, the analytics relay). The
// site's links are plain links (lib/i18n/navigation), so neither the payload
// nor its segments are ever asked for, and only the HTML goes up.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// Run from the frontend being built: `node ../web-shared/scripts/static-pages.mjs`,
// with `--app` for the app (its pages are served at NEXT_PUBLIC_APP_URL).
const root = process.cwd();
const app = join(root, ".next/server/app");
const assets = join(root, ".open-next/assets");
const asFiles = process.argv.includes("--as-files");
const out = asFiles ? assets : join(assets, "cdn-cgi/_pages");

/** Pages reached only through the middleware, never at their own address. */
const SKIP = new Set(["missing"]);

const { routes } = JSON.parse(await readFile(join(root, ".next/prerender-manifest.json"), "utf8"));

async function copy(from, to) {
  const content = await readFile(join(app, from));
  await mkdir(dirname(join(out, to)), { recursive: true });
  await writeFile(join(out, to), content);
  return content;
}

/**
 * Each page by address (`/de/about`): the ETag of its HTML, the headers Next
 * sends with it (how long the app may keep it, for one), and the segments of
 * its payload there are files for.
 */
const pages = {};
/** Built pages that answer 404: a free tool in a language it isn't written in, which the middleware never lets through. */
const unreached = [];
for (const [route, entry] of Object.entries(routes)) {
  // Pages under a locale (/de/about), not Next's internals or metadata files.
  const [, locale, ...rest] = route.split("/");
  if (!entry.dataRoute || !/^[a-z]{2}$/.test(locale)) continue;
  if (SKIP.has(rest[0])) continue;
  const meta = JSON.parse(await readFile(join(app, `${route}.meta`), "utf8").catch(() => "{}"));
  if (meta.status === 404) unreached.push(route);
  if (meta.status && meta.status !== 200) continue;

  if (asFiles) {
    await copy(`${route}.html`, `${addressOf(route)}.html`);
    pages[route] = {};
    continue;
  }
  const html = await copy(`${route}.html`, `${route}.html`);
  await copy(`${route}.rsc`, `${route}.rsc`);
  const segments = [];
  for (const segment of meta.segmentPaths ?? []) {
    await copy(`${route}.segments${segment}.segment.rsc`, `${route}.segments${segment}.segment.rsc`);
    segments.push(segment);
  }
  pages[route] = {
    etag: `"${createHash("sha1").update(html).digest("base64url").slice(0, 16)}"`,
    // Without the cache tags, which only Next's own cache reads.
    headers: Object.fromEntries(Object.entries(meta.headers ?? {}).filter(([name]) => name !== "x-next-cache-tags")),
    segments,
  };
}

/** Where a page's file goes: English unprefixed (`/en/pricing` is pricing.html), its home index.html. */
function addressOf(route) {
  return route === "/en" ? "/index" : route.replace(/^\/en\//, "/");
}

/** The files Next builds once, outside any locale (robots.txt, the sitemaps, the icon), copied with --as-files. */
const files = [];
if (asFiles) {
  const rules = [];
  for (const route of Object.keys(routes)) {
    if (!/^\/[^/]+\.[a-z0-9]+$/i.test(route)) continue;
    const meta = JSON.parse(await readFile(join(app, `${route}.meta`), "utf8").catch(() => "{}"));
    if (meta.status && meta.status !== 200) continue;
    if (!(await stat(join(app, `${route}.body`)).catch(() => null))) continue;
    await copy(`${route}.body`, route);
    files.push(route);
    // Its type and how long it's kept, as Next would send them.
    const headers = Object.entries(meta.headers ?? {}).filter(([name]) => name === "content-type" || name === "cache-control");
    if (headers.length) rules.push([route, ...headers.map(([name, value]) => `  ${name}: ${value}`)].join("\n"));
  }
  // What every answer of the site says; the worker adds the same to its own (SECURITY_HEADERS).
  rules.push(["/*", "  Strict-Transport-Security: max-age=31536000", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: strict-origin-when-cross-origin"].join("\n"));
  const existing = await readFile(join(assets, "_headers"), "utf8").catch(() => "");
  await writeFile(join(assets, "_headers"), `${existing.trimEnd()}\n\n# Written by static-pages.mjs --as-files.\n${rules.join("\n\n")}\n`);
  console.log(`static pages: ${files.length} files at their own addresses (${files.join(", ")})`);
}

const site = process.argv.includes("--app")
  ? new URL(process.env.NEXT_PUBLIC_APP_URL ?? "https://app.tinyfloor.com")
  : new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.tinyfloor.com");
const paths = Object.keys(pages).sort();
const locales = [...new Set(paths.map((path) => path.split("/")[1]))];
await writeFile(join(root, ".open-next/static-pages.json"), `${JSON.stringify({ host: site.hostname, locales, pages })}\n`);
console.log(`static pages: ${paths.length} built pages served as files${asFiles ? " at their own addresses" : ""}, for ${site.hostname}`);

// OpenNext also keeps every built page as a cache entry (the HTML, payload and
// segments again, in one file under a folder named for the build), so each
// page went up twice on every deploy. The pages served as files never reach
// that cache; only those still answered by Next (a built redirect or 404) keep
// theirs. Should a request for one of these pages ever reach Next after all,
// it renders it instead of reading it.
const buildId = (await readFile(join(root, ".next/BUILD_ID"), "utf8")).trim();
// Still in .open-next/cache here: the deploy copies it into the assets (populate-cache).
const cache = join(root, ".open-next/cache", buildId);
let dropped = 0;
for (const route of [...paths, ...unreached, ...files]) {
  const entry = join(cache, `${route}.cache`);
  if (!(await stat(entry).catch(() => null))) continue;
  await rm(entry);
  dropped++;
}
console.log(`static pages: ${dropped} cache entries left out of the upload (${paths.length} pages served as files, ${unreached.length} never reached)`);
if (paths.length && !dropped) console.warn(`static pages: no cache entries found under ${cache}; has OpenNext moved them?`);
