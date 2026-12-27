#!/usr/bin/env node
// node scripts/audit-astro.mjs [dist] [optional-previous-site]
// Audit the emitted files without importing the generator or making network requests.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[2] || fileURLToPath(new URL("../dist/", import.meta.url)));
const locales = new Set(readdirSync(new URL("../messages/", import.meta.url)).filter((s) => /^[a-z]{2}\.json$/.test(s)).map((s) => s.slice(0, 2)));
const failures = new Map();
function issue(kind, where, detail = "") {
  const group = failures.get(kind) ?? { count: 0, samples: new Set() };
  group.count++;
  if (group.samples.size < 3) group.samples.add([where, detail].filter(Boolean).join(" → ").slice(0, 200));
  failures.set(kind, group);
}

function inventory(dir) {
  const paths = new Set();
  function collect(prefix) {
    for (const entry of readdirSync(dir + prefix, { withFileTypes: true })) {
      const key = prefix + "/" + entry.name;
      if (entry.isDirectory()) collect(key);
      else if (entry.isFile()) paths.add(key);
    }
  }
  collect("");
  return paths;
}
const files = inventory(root);
function read(path) {
  if (!files.has(path)) {
    issue("Missing file", path);
    return "";
  }
  return readFileSync(root + path, "utf8");
}

function split(path) {
  const code = path.split("/", 2)[1];
  return locales.has(code) ? [code, path.slice(code.length + 1) || "/"] : ["en", path];
}
function route(file) {
  return file.replace(/(?:\/index)?\.html$/, "") || "/";
}
function isPage(file) {
  return file.endsWith(".html") && !/^\/(?:google[0-9a-f]+\.html|cdn-cgi\/|404\.html$)/.test(file);
}
const pages = new Map();
for (const file of files) {
  if (!isPage(file)) continue;
  const page = route(file);
  if (pages.has(page)) issue("Duplicate route", page, file);
  if (/^\/en(?:\/|$)/.test(page)) issue("English prefix bypasses redirect", page);
  pages.set(page, file);
}

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/gi, (_, key) => entities[key] ?? "'");
function attrs(tag) {
  const result = Object.create(null);
  for (const [, key, dq, sq, bare] of tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    result[key.toLowerCase()] = decode(dq ?? sq ?? bare);
  }
  return result;
}
const index = read("/sitemap.xml");
const firstLoc = index.match(/<loc>([^<]+)<\/loc>/)?.[1];
const branch = process.env.WORKERS_CI_BRANCH;
const expectedSite = branch === undefined ? undefined : branch !== "master" ? "https://preview.tinyfloor.com" : "https://www.tinyfloor.com";
const origin = URL.parse(expectedSite || firstLoc)?.origin || "https://www.tinyfloor.com";
const production = origin === "https://www.tinyfloor.com";
const indexed = new Set();
const translations = new Map();
const anchors = new Map();
const fragments = new Map();
const missingAssets = new Set();

// URL resolution handles fragment-only links, queries, relative paths and encoded filenames.
function target(value, from, absolute = false) {
  const url = URL.parse(value, absolute ? undefined : origin + from);
  if (!url || (absolute && (url.origin !== origin || url.search || url.hash))) {
    issue("Malformed or noncanonical URL", from, value);
    return;
  }
  if (url.origin !== origin) return;
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    issue("Invalid URL encoding", from, value);
    return;
  }
  if (!absolute) path = path.replace(/\/+$/, "") || "/";
  return path;
}

// These paths are handled by the edge Worker even though no corresponding file exists.
const redirects = /^\/(account|admin|auth|connect|create|dashboard|home|join|lobby|invite|office|map-render|video-demo|tag-lab|online-study-room|virtual-classroom)(?:\/|$)/;
function checkLink(value, from, asset = false) {
  if (!value || /^(?:data|mailto|tel|blob):/i.test(value)) return;
  const path = target(value, from);
  if (!path) return;
  if (asset) {
    if (!files.has(path) && !missingAssets.has(path)) {
      issue("Missing asset", from, path);
      missingAssets.add(path);
    }
    return;
  }
  const [, slug] = split(path);
  if (redirects.test(slug)) return;
  const key = /^\/en(?:\/|$)/.test(path) ? slug : path;
  if (!pages.has(key)) {
    if (!files.has(path)) issue("Broken link", from, value);
    return;
  }
  const hash = value.split("#")[1]?.split(":~:")[0];
  if (hash) {
    try {
      const id = decodeURIComponent(hash);
      fragments.set(key + "#" + id, { key, id, from });
    } catch {
      issue("Invalid fragment encoding", from, value);
    }
  }
}
function checkSources(value, from) {
  if (!value || value.includes("data:")) return;
  for (const entry of value.split(",")) checkLink(entry.trim().split(/\s/)[0], from, true);
}

const maps = new Set();
if (!index.includes("</sitemapindex>")) issue("Invalid sitemap index", "/sitemap.xml");
for (const [, raw] of index.matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const map = target(decode(raw), "/sitemap.xml", true);
  if (!map) continue;
  maps.add(map);
  const xml = read(map);
  if (!xml.includes("</urlset>") || !xml.includes("<url>")) issue("Invalid or empty sitemap", map);
  for (const [, entry] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const path = target(decode(entry.match(/<loc>([^<]+)<\/loc>/)?.[1] || ""), map, true);
    if (!path) continue;
    if (!pages.has(path)) issue("Sitemap points to missing page", map, path);
    if (indexed.has(path)) issue("Duplicate sitemap URL", map, path);
    indexed.add(path);
    const [locale, slug] = split(path);
    if (!translations.has(slug)) translations.set(slug, new Map());
    translations.get(slug).set(locale, path);
    if (!/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/.test(entry)) issue("Missing sitemap date", path);
    for (const [, image] of entry.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) checkLink(decode(image), map, true);
  }
}
for (const part of ["pages", "guides", "blog", "tools", "changelog"]) {
  if (!maps.has("/sitemap-" + part + ".xml")) issue("Sitemap omitted from index", part);
}

// Legal, changelog and English fallback pages deliberately share an English canonical.
const fallback = /^\/(?:privacy|terms|refunds|how-it-works|facts|help|changelog)(?:\/|$)/;
function auditPage(path, file, missingLocale) {
  const html = read(file);
  const [locale, slug] = missingLocale ? [missingLocale, path] : split(path);
  const doc = attrs(html.match(/<html\b[^>]*>/i)?.[0] || "");
  if (doc.lang !== locale) issue("Document language", path, doc.lang);
  if ((doc.dir || "ltr") !== (["ar", "he"].includes(locale) ? "rtl" : "ltr")) issue("Writing direction", path, doc.dir);
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || "";
  const style = head.indexOf('<link rel="stylesheet"');
  const preload = head.indexOf('<link rel="preload"');
  const css = head.match(/<link rel="stylesheet" href="([^"]+)"/)?.[1];
  const hint = attrs(head.match(/<link rel="preload"[^>]*>/)?.[0] || "");
  const embedded = head.match(/<style data-page="([^"]+)">([\s\S]*?)<\/style>/);
  if (slug === "/" || slug === "/pricing") {
    const family = slug === "/" ? "home" : "pricing";
    if (embedded?.[1] !== family || !embedded[2].includes(".tf-header") || !embedded[2].includes("@font-face")) {
      issue("Missing embedded page styles", path);
    } else {
      auditCss(embedded[2], path);
    }
    if (style >= 0 || /<link rel="preload" as="style"/.test(head)) issue("Duplicate page stylesheet", path);
    if (slug === "/") {
      const phone = head.match(/<link[^>]*office-mobile\.webp[^>]*>/)?.[0] || "";
      if (attrs(phone.toLowerCase()).fetchpriority !== "high") issue("Missing mobile floor priority", path);
      if (!/<img [^>]*office\.webp[^>]*loading="eager"/.test(html)) issue("Office image deferred", path);
    }
    const font = head.match(/<link [^>]*href="\/type\/figtree-v6-latin\.woff2"[^>]*>/)?.[0] || "";
    if (attrs(font).media !== "(min-width: 1024px)") issue("Unconditional font preload", path);
  } else if (style < 0 || preload < 0 || preload >= style || hint.as !== "style" || hint.href !== css) {
    issue("Missing or late page stylesheet preload", path);
  }
  // An inline classic script following a stylesheet can stall the HTML
  // parser until CSS arrives, even when the script doesn't read layout.
  const main = html.indexOf("<main");
  const stylesheet = html.indexOf('<link rel="stylesheet"');
  if (stylesheet >= 0 && main > stylesheet) {
    for (const [tag] of html.slice(stylesheet, main).matchAll(/<script\b[^>]*>/gi)) {
      const script = attrs(tag);
      if (!script.type && !/\s(?:defer|async)\b/i.test(tag)) issue("Parser-blocking script before main", path);
    }
  }
  if (!head.includes('href="/type/figtree-v6-latin.woff2"')) {
    issue("Missing Figtree preload", path);
  }
  const meta = new Map();
  const alternates = new Map();
  const canonicals = [];
  let feed = false;
  for (const [tag] of head.matchAll(/<(?:link|meta)\s[^>]*>/gi)) {
    const a = attrs(tag);
    if (a.rel === "canonical") canonicals.push(a.href);
    if (a.rel === "alternate" && a.hreflang) {
      if (alternates.has(a.hreflang)) issue("Duplicate hreflang", path, a.hreflang);
      alternates.set(a.hreflang, target(a.href, path, true));
    }
    if (a.rel === "alternate" && a.type === "application/rss+xml" && target(a.href, path) === "/changelog.xml") feed = true;
    if (a.content) meta.set(a.name ?? a.property, a.content.trim());
    if (a.rel && !["canonical", "alternate", "preconnect", "dns-prefetch"].includes(a.rel)) checkLink(a.href, path, true);
    if (a.imagesrcset) checkSources(a.imagesrcset, path);
  }
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<!--[\s\S]*?-->/gi, "");
  if ((head.match(/<title>[^<]*\S[^<]*<\/title>/gi) || []).length !== 1) issue("Expected one title", path);
  if ((markup.match(/<h1\b/gi) || []).length !== 1) issue("Expected one H1", path);
  const noindex = /\b(?:noindex|none)\b/i.test(meta.get("robots") || "");
  const ids = new Set();
  anchors.set(path, ids);
  for (const [, id] of markup.matchAll(/\sid="([^"]+)"/g)) ids.add(decode(id));
  for (const [, id] of markup.matchAll(/<use\b[^>]*\shref="#(tf-icon-\d+)"/g)) {
    if (!ids.has(id)) issue("Missing navigation icon", path, id);
  }
  for (const [tag] of markup.matchAll(/<(?:a|img|source|video|audio|track)\s[^>]*>/gi)) {
    const a = attrs(tag);
    if (a.href) checkLink(a.href, path);
    for (const key of ["src", "poster"]) if (a[key]) checkLink(a[key], path, true);
    if (a.srcset) checkSources(a.srcset, path);
  }
  const alias = locale !== "en" && fallback.test(slug) && !indexed.has(path) && indexed.has(slug);
  const expected = alias ? slug : path;
  const types = new Set();
  for (const [, tag, body] of html.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script>/gi)) {
    const a = attrs(tag);
    if (a.src) checkLink(a.src, path, true);
    if (a.type !== "application/ld+json") continue;
    try {
      const schema = JSON.parse(body);
      const nodes = schema["@graph"] ?? [schema];
      if (!schema["@context"] || !nodes.length || nodes.some((node) => !node["@type"])) issue("Incomplete JSON-LD", path);
      for (const node of nodes) {
        types.add(node["@type"]);
        if (node["@id"]?.endsWith("#webpage")) {
          if (target(node.url, path, true) !== expected) issue("JSON-LD URL differs from canonical", path, node.url);
          if (node.inLanguage !== split(expected)[0]) issue("Incorrect JSON-LD language", path, node.inLanguage);
        }
        for (const image of [node.logo, node.image, node.screenshot].flat()) {
          if (typeof image === "string") checkLink(image, path, true);
        }
      }
    } catch {
      issue("Invalid JSON-LD", path);
    }
  }
  if (missingLocale) {
    if (!noindex) issue("404 must be noindex", path);
    return;
  }
  if (!types.has("WebSite") || !types.has("Organization")) issue("Missing site JSON-LD", path);
  if (!/^\/(privacy|terms|refunds)$/.test(slug) && !["WebPage", "CollectionPage", "AboutPage"].some((type) => types.has(type))) issue("Missing page JSON-LD", path);
  if (slug === "/changelog" && !feed) issue("Missing RSS discovery link", path);
  for (const key of ["description", "og:title", "og:description", "og:type", "og:url", "og:image", "twitter:card", "twitter:title", "twitter:description", "twitter:image"]) {
    if (!meta.get(key)) issue("Missing metadata " + key, path);
  }
  for (const key of ["og:image", "twitter:image"]) checkLink(meta.get(key), path, true);
  if (production && noindex && indexed.has(path)) issue("Indexed page has noindex", path);
  if (!production && !noindex) issue("Preview page must have noindex", path);
  if (canonicals.length !== 1 || target(canonicals[0], path, true) !== expected) issue("Incorrect canonical", path, canonicals.join(", "));
  if (target(meta.get("og:url"), path, true) !== expected) issue("Incorrect og:url", path, meta.get("og:url"));
  if (!indexed.has(path) && !alias) issue("Page omitted from sitemap", path);
  const group = translations.get(slug);
  if (!group || alias) {
    if (alternates.size) issue("Unexpected alternates on fallback", path);
    return;
  }
  if (group.size > 1 || alternates.size) {
    for (const [code, address] of group) if (alternates.get(code) !== address) issue("Missing or incorrect hreflang", path, code);
    if (alternates.get("x-default") !== (group.get("en") ?? group.values().next().value)) issue("Incorrect x-default", path);
    for (const code of alternates.keys()) if (code !== "x-default" && !group.has(code)) issue("Unpublished hreflang", path, code);
  }
}
for (const [path, file] of pages) auditPage(path, file);
for (const code of locales) {
  const prefix = code === "en" ? "" : "/" + code;
  for (const slug of ["/", "/pricing", "/guides", "/help", "/tools", "/features", "/about", "/download"]) {
    const path = (prefix + (slug === "/" ? "" : slug)) || "/";
    if (!pages.has(path)) issue("Missing localized route", path);
  }
  const missing = "/cdn-cgi/_pages/" + code + "/missing.html";
  auditPage(missing, missing, code);
}
if (process.argv[3]) {
  for (const file of inventory(resolve(process.argv[3]))) {
    if (isPage(file) && !redirects.test(split(route(file))[1]) && !pages.has(route(file))) issue("Previously served URL dropped", route(file));
  }
}

const robots = read("/robots.txt");
const blocked = /^Disallow:\s*\/\s*$/im.test(robots);
if (production ? blocked || !robots.includes(origin + "/sitemap.xml") : !blocked) issue("Unexpected crawl rules", "/robots.txt", origin);
const manifest = "/manifest.webmanifest";
try {
  const app = JSON.parse(read(manifest));
  checkLink(app.start_url, manifest);
  for (const icon of app.icons) checkLink(icon.src, manifest, true);
} catch {
  issue("Invalid web manifest", manifest);
}
const rss = read("/changelog.xml");
if (!rss.includes("</rss>") || !rss.includes("<item>")) issue("Invalid RSS", "/changelog.xml");
for (const [, raw] of rss.matchAll(/<link>([^<]+)<\/link>/g)) checkLink(decode(raw), "/changelog.xml");
for (const [, raw] of rss.matchAll(/<enclosure\s+url="([^"]+)"/g)) checkLink(decode(raw), "/changelog.xml", true);
for (const path of ["/llms.txt", "/llms-full.txt"]) {
  const text = read(path);
  if (!text.includes("TinyFloor") || !text.includes(origin)) issue("Missing site links", path);
}
for (const [hash, { key, id, from }] of fragments) {
  if (!anchors.get(key)?.has(id)) issue("Missing link target", from, hash);
}
function auditCss(source, path) {
  // Feature queries test syntax without making a request. Inspect the declarations inside them.
  const css = source.replace(/@supports\s+[^{]+\{/gi, "{");
  for (const [, raw] of css.matchAll(/url\(\s*["']?([^)'"]+)["']?\s*\)/gi)) {
    if (!raw.startsWith("#")) checkLink(raw.trim(), path, true);
  }
}
for (const path of files) {
  if (path.endsWith(".css")) auditCss(read(path), path);
}
console.log(`Checked ${pages.size} HTML routes, ${indexed.size} sitemap URLs, ${locales.size} locales and ${files.size} files for ${origin}.`);
for (const [kind, { count, samples }] of failures) console.error(`${kind} (${count})\n  ${[...samples].join("\n  ")}`);
if (failures.size) process.exitCode = 1;
