import { defineConfig } from "astro/config";
import { loadEnv } from "vite";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";
import { pageStyles } from "./astro/styles.mjs";

const local = (path) => fileURLToPath(new URL(path, import.meta.url)).replaceAll("\\", "/");
const mode = process.argv.includes("dev") ? "development" : "production";
const env = loadEnv(mode, process.cwd(), "NEXT_PUBLIC_");
const branch = process.env.WORKERS_CI_BRANCH;
const preview = branch !== undefined ? branch !== "master" : process.argv.includes("preview-site");
// The deployment target owns the origins. A developer's .env must never leak
// localhost links (or a production sign-in endpoint) into a deployed site.
if (mode === "production") {
  env.NEXT_PUBLIC_SITE_URL = preview ? "https://preview.tinyfloor.com" : "https://www.tinyfloor.com";
  env.NEXT_PUBLIC_APP_URL = preview ? "https://app-preview.tinyfloor.com" : "https://app.tinyfloor.com";
  env.NEXT_PUBLIC_API_URL = preview ? "https://api-preview.tinyfloor.com/v1" : "https://api.tinyfloor.com/v1";
}
const site = (env.NEXT_PUBLIC_SITE_URL = (env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, ""));

// Keep the Workers Builds variables shared with the app. Only these public values
// can be compiled into a browser bundle. Never inject process.env wholesale.
const keys = ["SITE_URL", "APP_URL", "API_URL", "GOOGLE_CLIENT_ID", "POSTHOG_PROJECT_TOKEN", "POSTHOG_HOST", "GA_ID"];
const define = Object.fromEntries(
  keys.map((key) => {
    const name = "NEXT_PUBLIC_" + key;
    return ["process.env." + name, JSON.stringify(env[name] || undefined) ?? "undefined"];
  }),
);

export default defineConfig({
  site,
  srcDir: "./astro",
  output: "static",
  build: { format: "file", inlineStylesheets: "never" },
  server: { port: 3000 },
  devToolbar: { enabled: false },
  integrations: [
    {
      name: "tinyfloor-worker-headers",
      hooks: {
        "astro:build:done": async ({ dir }) => {
          await pageStyles(dir);
          // Workers caches static files at the edge by deployment. Keep the
          // browser's HTML window short: a release can replace its JS/CSS URLs.
          const lines = [
            "/*",
            "  Cache-Control: public, max-age=60, must-revalidate",
            "  Strict-Transport-Security: max-age=31536000",
            "  X-Content-Type-Options: nosniff",
            "  Referrer-Policy: strict-origin-when-cross-origin",
          ];
          if (new URL(site).hostname !== "www.tinyfloor.com") lines.push("  X-Robots-Tag: noindex");
          // Matching _headers rules accumulate. Replace the default rather
          // than sending two max-age values. Match media by extension because
          // /blog/ and /guides/ contain both articles and images.
          function cache(patterns, policy) {
            for (const pattern of patterns) lines.push(pattern, "  ! Cache-Control", "  Cache-Control: public, " + policy);
          }
          cache(["/_astro/*", "/type/*.woff2", "/fonts/*.woff2"], "max-age=31536000, immutable");
          cache(
            ["/*.avif", "/*.webp", "/*.jpg", "/*.jpeg", "/*.png", "/*.svg", "/*.ico", "/*.mp4", "/daylight/*.woff2"],
            "max-age=3600, stale-while-revalidate=86400",
          );
          cache(["/*.xml", "/*.txt", "/manifest.webmanifest"], "max-age=3600");
          lines.push("/credits.txt", "  X-Robots-Tag: noindex");
          // Replace the legacy Next build's public/_headers in this output only.
          await writeFile(new URL("_headers", dir), lines.join("\n") + "\n");
        },
      },
    },
  ],
  vite: {
    define,
    server: { watch: { ignored: ["**/.next/**", "**/.site/**", "**/astro-prototype/**", "**/.wrangler/**", "**/dist-preview/**"] } },
    // Prebundle the lazy browser modules so opening the first form doesn't
    // cause a Vite reload and discard the visitor's input during development.
    optimizeDeps: {
      include: [
        "react", "react-dom/client",
        "web-shared > clsx", "web-shared > tailwind-merge",
        "posthog-js/dist/module.slim", "posthog-js/dist/extension-bundles",
      ],
    },
    build: {
      rollupOptions: {
        onwarn(warning, warn) {
          // The same TSX templates can be rendered by the Next comparison build.
          if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes("use client")) return;
          warn(warning);
        },
      },
    },
    plugins: [
      tailwind(),
      {
        name: "tinyfloor-static-navigation",
        enforce: "pre",
        load(id) {
          if (id === local("./src/lib/i18n/navigation.ts")) return "export {Link} from '../../../astro/links.jsx'";
        },
      },
    ],
    css: { postcss: { plugins: [] } },
    esbuild: { jsx: "automatic" },
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: [
        { find: /^next-intl(\/server|\/routing)?$/, replacement: local("./astro/intl.mjs") },
        { find: "next/navigation", replacement: local("./astro/intl.mjs") },
        { find: "web-shared/lib/analytics", replacement: local("./astro/integrations/analytics.ts") },
        { find: "@/lib/i18n/navigation", replacement: local("./astro/links.jsx") },
        { find: "@", replacement: local("./src") },
      ],
    },
    ssr: { noExternal: ["web-shared"] },
  },
});
