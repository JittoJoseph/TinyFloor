import robots from "@/app/robots";
export function GET() {
  const { rules, sitemap } = robots();
  const lines = ["User-agent: " + rules.userAgent, rules.allow ? "Allow: " + rules.allow : "Disallow: " + rules.disallow];
  if (sitemap) lines.push("", "Sitemap: " + sitemap);
  return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
