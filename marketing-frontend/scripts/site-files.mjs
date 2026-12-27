// After `next build`: the site as the files Cloudflare serves (.site, the
// assets of wrangler.jsonc), with no Next server behind them.
//
// - public/ as it is, and Next's scripts, styles and fonts at /_next/static.
// - Every page built ahead of time at its own address: `/de/pricing` is
//   de/pricing.html, English unprefixed (`/pricing` is pricing.html, the home
//   page index.html). Cloudflare serves them from its cache, `/pricing/` and
//   `/pricing.html` redirected to `/pricing`.
// - The files Next builds once (robots.txt, the sitemaps, the icons), with the
//   type and cache time Next gives them, written into _headers.
// - The 404 page in each language under /cdn-cgi/_pages, which only the
//   worker reads (worker.ts), so it never has an address of its own.
//
// Everything is built ahead of time (no page renders per request), so this is
// the whole site; the worker only answers addresses with no file here.
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const root = process.cwd();
const built = join(root, ".next/server/app");
const out = join(root, ".site");

// Emptied rather than removed: Windows refuses to remove a folder a process is in.
await mkdir(out, { recursive: true });
for (const entry of await readdir(out)) await rm(join(out, entry), { recursive: true, force: true });
await cp(join(root, "public"), out, { recursive: true });
await cp(join(root, ".next/static"), join(out, "_next/static"), { recursive: true });

async function copy(from, to) {
  await mkdir(dirname(join(out, to)), { recursive: true });
  await cp(join(built, from), join(out, to));
}

const meta = async (route) => JSON.parse(await readFile(join(built, `${route}.meta`), "utf8").catch(() => "{}"));

const { routes } = JSON.parse(await readFile(join(root, ".next/prerender-manifest.json"), "utf8"));
let pages = 0;
const notFound = [];
const files = [];
// Homepage artwork uses stable URLs. Reuse it across visits and refresh it in the background.
const rules = ["/daylight/*\n  Cache-Control: public,max-age=3600,stale-while-revalidate=86400"];
for (const route of Object.keys(routes)) {
  const [, first, ...rest] = route.split("/");

  // A file Next builds once (`/robots.txt`), outside any locale.
  if (/^\/[^/]+\.[a-z0-9]+$/i.test(route)) {
    const { status, headers = {} } = await meta(route);
    if ((status && status !== 200) || !(await stat(join(built, `${route}.body`)).catch(() => null))) continue;
    await copy(`${route}.body`, route);
    files.push(route);
    const kept = Object.entries(headers).filter(([name]) => name === "content-type" || name === "cache-control");
    if (kept.length) rules.push([route, ...kept.map(([name, value]) => `  ${name}: ${value}`)].join("\n"));
    continue;
  }

  // A page under a locale (`/de/about`), not Next's own (`/_not-found`).
  if (!/^[a-z]{2}$/.test(first)) continue;
  if (rest[0] === "missing") {
    await copy(`${route}.html`, `cdn-cgi/_pages${route}.html`);
    notFound.push(first);
    continue;
  }
  // Built pages that answer 404 get no file: the image page used only in development
  // (og-render), and a free tool in a language it isn't written in.
  const { status } = await meta(route);
  if (status && status !== 200) continue;
  if (!(await stat(join(built, `${route}.html`)).catch(() => null))) continue;
  await copy(`${route}.html`, `${route === "/en" ? "/index" : route.replace(/^\/en\//, "/")}.html`);
  pages++;
}

// What every answer of the site says; the worker adds the same to its own.
rules.push(["/*", "  Strict-Transport-Security: max-age=31536000", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: strict-origin-when-cross-origin"].join("\n"));
const headers = await readFile(join(out, "_headers"), "utf8").catch(() => "");
await writeFile(join(out, "_headers"), `${headers.trimEnd()}\n\n# Written by scripts/site-files.mjs.\n${rules.join("\n\n")}\n`);

console.log(`site files: ${pages} pages, ${files.length} files (${files.join(", ")}), 404 pages in ${notFound.length} languages`);
if (!pages || !notFound.length) {
  console.error("site files: no pages found; did `next build` run?");
  process.exit(1);
}
