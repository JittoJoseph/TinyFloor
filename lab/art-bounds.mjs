// Writes each atlas item's own pixels, [left, top, right, bottom] in its frame
// (right and bottom past the last), to shared-protocol/src/catalog/art.json:
// what working an office out needs of the art (seat outlines, a desk's
// things in their spots), so the app and the room can do it without the art.
// Run after `pnpm --dir lab build`: `node lab/art-bounds.mjs`.
import { readFile, writeFile } from "node:fs/promises";
import pngjs from "pngjs";

const root = new URL("../", import.meta.url);
const atlas = JSON.parse(await readFile(new URL("shared-protocol/src/catalog/atlas.json", root), "utf8"));
const png = pngjs.PNG.sync.read(await readFile(new URL("private-assets/catalog/floor-items.png", root)));
const art = {};
for (const [id, [fx, fy, fw, fh]] of Object.entries(atlas.frames)) {
  let [left, top, right, bottom] = [fw, fh, 0, 0];
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (!png.data[((fy + y) * png.width + fx + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  art[id] = [left, top, right, bottom];
}
const sorted = Object.fromEntries(Object.entries(art).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(new URL("shared-protocol/src/catalog/art.json", root), JSON.stringify(sorted) + "\n");
console.log(`${Object.keys(sorted).length} items' pixels`);
