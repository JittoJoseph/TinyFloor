// Workers Builds runs the build and deploy commands separately. Catch stale
// output before Wrangler can publish the wrong URLs or robots directives.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const [, , target, directory = "dist"] = process.argv;
if (!["production", "preview"].includes(target)) throw new Error("Expected production or preview");
const preview = target === "preview";
const site = preview ? "https://preview.tinyfloor.com" : "https://www.tinyfloor.com";
const app = preview ? "https://app-preview.tinyfloor.com" : "https://app.tinyfloor.com";
const read = (name) => readFileSync(resolve(directory, name), "utf8");
const home = read("index.html");
if (
  !home.includes(`rel="canonical" href="${site}/"`) ||
  !home.includes(`href="${app}/home?mode=signup"`) ||
  /^Disallow:\s*\/\s*$/im.test(read("robots.txt")) !== preview ||
  /name="robots" content="noindex/.test(home) !== preview ||
  !read("sitemap.xml").includes(`<loc>${site}/sitemap-`)
) {
  throw new Error(`Wrong marketing build for ${target}. Run pnpm run ${preview ? "build:preview" : "build:worker"} first.`);
}
