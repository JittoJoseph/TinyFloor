import { createHash } from "node:crypto";
import { readFile, writeFile, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

// Read just the leading positive class. Escaped Tailwind names like
// sm\:gap-3 and w-\[42px\] must be compared to their literal HTML tokens.
// Never infer absence from :is(), :not(), nested selectors or attributes.
function leadingClass(selector) {
  const match = /^\.((?:[\w-]|\\(?:[\da-fA-F]{1,6} ?|.))+)(?=$|[ .:>#~+[\]])/.exec(selector);
  return match?.[1].replace(/\\([\da-fA-F]{1,6}) ?|\\(.)/g, (_, hex, char) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : char,
  );
}

function compact(source, classes) {
  const root = source.clone();
  function prune(rule) {
    const absent = rule.selectors.every((s) => {
      const first = leadingClass(s);
      return first && !classes.has(first);
    });
    if (absent) rule.remove();
  }
  root.walkRules((rule) => {
    if (/^\._[\w-]+_[a-z0-9]+_\d+/.test(rule.selector)) prune(rule);
  });
  root.walkAtRules("layer", (layer) => {
    // Responsive and feature-gated utilities live inside @media and @supports.
    if (layer.params === "utilities") layer.walkRules(prune);
  });
  return root.toString();
}

async function batch(list, fn) {
  for (let i = 0; i < list.length; i += 12) await Promise.all(list.slice(i, i + 12).map(fn));
}

// Reuse the same CSS URL across languages. Hydrating tools keep every
// utility, including states that only exist after someone edits a form.
export async function pageStyles(output) {
  const root = fileURLToPath(output);
  const files = (await readdir(root, { recursive: true })).filter((path) => path.endsWith(".html"));
  const groups = new Map();
  const styles = new Map();
  const stylesheet = /<link rel="stylesheet" href="(\/_astro\/[\w.-]+\.css)">/;
  const viewport = /<meta name="viewport"[^>]*>/;
  await batch(files, async (path) => {
    const html = await readFile(join(root, path), "utf8");
    const href = html.match(stylesheet)?.[1];
    if (!href || !viewport.test(html)) return;
    const slug = path.split(sep).join("/").replace(/\.html$/, "").replace(/^[a-z]{2}(?:\/|$)/, "");
    const family = !slug || slug === "index" ? "home" : slug.split("/")[0];
    const name = ["home","pricing","download","guides","blog","help","tools"].includes(family) ? family : "other";
    const key = href + name;
    if (!groups.has(key)) groups.set(key, { href, name, files: [], classes: new Set(["hidden","sr-only","revealing","pointer-events-none"]) });
    const group = groups.get(key);
    group.files.push(path);
    if (name !== "tools") {
      for (const [, value] of html.matchAll(/\s(?:class|data-pro-unavailable)="([^"]+)"/g)) {
        // React serializes e.g. [&_svg]:size-3 as [&amp;_svg]:size-3.
        // Match the browser's decoded class list, including arbitrary variants.
        const decoded = value.replaceAll("&quot;", '"').replaceAll("&#x27;", "'")
          .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
        for (const token of decoded.split(/\s+/)) group.classes.add(token);
      }
    }
  });
  for (const { href, name, files, classes } of groups.values()) {
    let target = href;
    let embedded;
    if (name !== "tools") {
      if (!styles.has(href)) styles.set(href, postcss.parse(await readFile(join(root, href), "utf8")));
      const css = compact(styles.get(href), classes);
      // These single-page families have a dedicated sheet per route. Ship it
      // with the document so first paint doesn't wait on a second response.
      // Multi-page families still share a cacheable CSS file across visits.
      if (name === "home" || name === "pricing") {
        if (/<\/style/i.test(css)) throw new Error("Unsafe closing style tag in " + href);
        embedded = '<style data-page="' + name + '">' + css + "</style>";
      } else {
        const hash = createHash("sha256").update(css).digest("hex").slice(0, 16);
        target = "/_astro/" + name + "." + hash + ".css";
        await writeFile(join(root, target), css);
      }
    }
    await batch(files, async (file) => {
      const path = join(root, file);
      const html = await readFile(path, "utf8");
      if (embedded) {
        // Keep image hints and metadata first. Use a callback so CSS dollar
        // signs cannot be interpreted as string replacement patterns.
        await writeFile(path, html.replace(stylesheet, () => embedded));
        return;
      }
      // Start CSS with the first bytes of HTML. Apply it after the inline
      // setup scripts so the parser doesn't wait for the network.
      const link = '<link rel="stylesheet" href="' + target + '">';
      const hint = '<link rel="preload" as="style" href="' + target + '">';
      await writeFile(path, html.replace(stylesheet, "").replace(viewport, "$&" + hint).replace("<title>", link + "<title>"));
    });
  }
}
