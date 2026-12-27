import { readFile } from "node:fs/promises";

export async function GET() {
  return new Response(await readFile("src/app/apple-icon.png"), { headers: { "Content-Type": "image/png" } });
}
