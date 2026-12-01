// Draws TinyFloor's mark (components/app/Logo.tsx: two diamonds, white and mint,
// overlapping on a cobalt squircle, a pale fold across the mint one) into every icon both sites ship. Run it again
// if the mark changes, with sharp installed somewhere, pointed at if it isn't
// resolvable from here:
//
//     SHARP=/path/to/sharp/dist/index.cjs node web-shared/scripts/make-icons.mjs
//
// Writes favicon.ico, icon.svg and apple-icon.png into each app's src/app;
// icon-192.png, icon-512.png and icon-maskable-512.png into each public folder
// and web-shared/public; the README's logos; and, for listings elsewhere,
// out/brand/ (Product Hunt's 240, a 1024 and full-bleed avatars).
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const sharp = createRequire(import.meta.url)(process.env.SHARP ?? "sharp");
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** Superellipse (n = 5) squircle path in a 0..100 box, 96 points. */
function squirclePath(points = 96) {
  const p = [];
  for (let i = 0; i < points; i++) {
    const t = (i / points) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    p.push(`${(50 + 50 * Math.sign(c) * Math.abs(c) ** 0.4).toFixed(1)} ${(50 + 50 * Math.sign(s) * Math.abs(s) ** 0.4).toFixed(1)}`);
  }
  return `M${p.join("L")}Z`;
}
/** How large the diamonds sit in the tile: 86%, with an even margin; the favicon, seen at 16px, a little larger. */
const MARK = 0.86, FAVICON = 0.92;
// The diamonds: s 46, centres 37.5 and 62.5, corner 12, rotated 45 degrees.
const S = 46, R = 12, L = 37.5, Rx = 62.5;
const diamond = (cx) => `<rect x="${cx - S / 2}" y="${50 - S / 2}" width="${S}" height="${S}" rx="${R}" transform="rotate(45 ${cx} 50)"/>`;

/** The mark: tile + diamonds. `shape`: "squircle" | "square" (full bleed, for Apple and maskable). `scale` of the diamonds. */
function svg({ shape = "squircle", scale = MARK, id = "tf" } = {}) {
  const tile = shape === "squircle" ? `<path d="${squirclePath()}"/>` : `<rect width="100" height="100"/>`;
  const k = scale, tr = `translate(${50 - 50 * k} ${50 - 50 * k}) scale(${k})`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<defs>
<linearGradient id="${id}-t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d8bff"/><stop offset="1" stop-color="#0b34e6"/></linearGradient>
<radialGradient id="${id}-r" cx=".3" cy=".15" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".25"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="${id}-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5effc4"/><stop offset="1" stop-color="#14eaa0"/></linearGradient>
<linearGradient id="${id}-s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
<clipPath id="${id}-c"><rect x="${L - S / 2}" y="${50 - S / 2}" width="${S}" height="${S}" rx="${R}" transform="rotate(45 ${Rx} 50) rotate(45 ${L} 50)"/></clipPath>
</defs>
<g fill="url(#${id}-t)">${tile}</g>
<g fill="url(#${id}-r)">${tile}</g>
<g fill="url(#${id}-g)">${tile}</g>
<g transform="${tr}">
<g fill="#fff">${diamond(L)}</g>
<g fill="url(#${id}-b)">${diamond(Rx)}</g>
<g fill="#c4ffea" clip-path="url(#${id}-c)">${diamond(Rx)}</g>
<g fill="url(#${id}-s)">${diamond(L)}${diamond(Rx)}</g>
</g>
</svg>`;
}

const png = (s, size) => sharp(Buffer.from(s), { density: 600 }).resize(size, size).png().toBuffer();
const put = (file, data) => { mkdirSync(ROOT + file.replace(/[^/]+$/, ""), { recursive: true }); writeFileSync(ROOT + file, data); };

/** An .ico holding PNGs (every current browser reads PNG inside ICO). */
async function ico(sizes) {
  const imgs = await Promise.all(sizes.map((n) => sharp(Buffer.from(svg({ scale: FAVICON })), { density: 600 }).resize(n, n).png().toBuffer()));
  const head = Buffer.alloc(6 + 16 * imgs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(imgs.length, 4);
  let offset = head.length;
  imgs.forEach((img, i) => {
    const e = 6 + 16 * i, n = sizes[i];
    head.writeUInt8(n >= 256 ? 0 : n, e); head.writeUInt8(n >= 256 ? 0 : n, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(img.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += img.length;
  });
  return Buffer.concat([head, ...imgs]);
}


const files = {
  "icon.svg": svg({ scale: FAVICON }),
  "favicon.ico": await ico([16, 32, 48]),
  "apple-icon.png": await png(svg({ shape: "square", scale: 0.8 }), 180),
  "icon-192.png": await png(svg(), 192),
  "icon-512.png": await png(svg(), 512),
  "icon-maskable-512.png": await png(svg({ shape: "square", scale: 0.72 }), 512),
};
for (const app of ["app-frontend", "marketing-frontend"]) {
  for (const name of ["icon.svg", "favicon.ico", "apple-icon.png"]) put(`${app}/src/app/${name}`, files[name]);
  for (const name of ["icon-192.png", "icon-512.png", "icon-maskable-512.png"]) put(`${app}/public/${name}`, files[name]);
}
for (const name of ["icon-192.png", "icon-512.png", "icon-maskable-512.png"]) put(`web-shared/public/${name}`, files[name]);
put(".github/readme/logo-light.svg", svg());
put(".github/readme/logo-dark.svg", svg());
put("out/brand/producthunt-240.png", await png(svg(), 240));
put("out/brand/logo-1024.png", await png(svg(), 1024));
put("out/brand/avatar-400.png", await png(svg({ shape: "square", scale: 0.84 }), 400));
put("out/brand/avatar-1024.png", await png(svg({ shape: "square", scale: 0.84 }), 1024));
console.log("icons written");
