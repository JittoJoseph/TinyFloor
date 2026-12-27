import { createElement } from "react";
import { prerender } from "react-dom/static";
import { perPage, translatorFor } from "./intl.mjs";
import { siteGraph } from "web-shared/lib/structured-data";
import { localeDirection } from "web-shared/lib/i18n/routing";
import { templates } from "./routes.mjs";

// Reuse repeated, unlabelled navigation paths. The containing SVG retains
// its viewBox, class, focus treatment and color. Never reuse gradient IDs.
function compactNavigation(markup) {
  const icons = new Map();
  const page = markup.replace(/<header\b[^>]*class="tf-header[^]*?<\/header>/, (header) => {
    return header.replace(/(<svg\b[^>]*>)([^]*?)(<\/svg>)/g, (svg, start, shapes, end) => {
      if (shapes.length < 120 || /\bid=|<defs|<title|<use|<style|<animate/.test(shapes)) return svg;
      if (!icons.has(shapes)) icons.set(shapes, "tf-icon-" + icons.size);
      const tag = start.replace(' xmlns="http://www.w3.org/2000/svg"', "").replace(' color="currentColor"', "").replace(' class=""', "");
      return tag + '<use href="#' + icons.get(shapes) + '"></use>' + end;
    });
  });
  if (!icons.size) return page;
  // Keep the path data for the menus behind the page content in the HTML
  // stream. Same-document references work without a script or a request.
  const defs = Array.from(icons, ([shapes, id]) => '<g id="' + id + '">' + shapes + "</g>").join("");
  return page + '<svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs>' + defs + "</defs></svg>";
}

export function render({ locale, key, path, args }) {
  return perPage(locale, path, async () => {
    const mod = templates[key];
    const input = { params: Promise.resolve({ locale, ...args }) };
    const meta = await mod.generateMetadata(input);
    const defaults = translatorFor("metadata");
    const title = meta.title?.absolute || (meta.title ? meta.title + " | TinyFloor" : defaults("title"));
    const description = meta.description || defaults("description");
    const { prelude } = await prerender(createElement(mod.default, input));
    const html = compactNavigation(await new Response(prelude).text());
    if (!html || !title) throw new Error("Incomplete page: " + locale + path);
    const keywords = defaults("keywords")
      .split(/\s*[,،、，]\s*/)
      .join(", ");
    return { html, meta, title, description, keywords, dir: localeDirection(locale), graph: siteGraph() };
  });
}
