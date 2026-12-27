import { readFile } from "node:fs/promises";

export async function GET() {
  return new Response(await readFile("src/app/icon.svg"), { headers: { "Content-Type": "image/svg+xml" } });
}
