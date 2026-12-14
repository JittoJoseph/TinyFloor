import atlas from "shared-protocol/catalog/atlas.json";
import artJson from "shared-protocol/catalog/art.json";
import { cn } from "web-shared/lib/utils";

const FRAMES = atlas.frames as unknown as Record<string, [number, number, number, number]>;
const ART = artJson as unknown as Record<string, [number, number, number, number]>;
const IMAGE = `/${atlas.image}`;

/**
 * Something on the floor, as its own picture from the atlas, fitted into a
 * box: only its own pixels (not the space round them), at whole-pixel scales
 * where it fits, so the pixel art stays crisp.
 */
export function Sprite({ frames, size, className }: { frames: Array<{ frame: string; x?: number; y?: number }>; size: number; className?: string }) {
  const parts = frames.map(({ frame, x = 0, y = 0 }) => {
    const f = FRAMES[frame] ?? [0, 0, 32, 32];
    const art = ART[frame] ?? [0, 0, f[2], f[3]];
    return { f, art, x, y };
  });
  const left = Math.min(...parts.map((p) => p.x + p.art[0]));
  const top = Math.min(...parts.map((p) => p.y + p.art[1]));
  const right = Math.max(...parts.map((p) => p.x + p.art[2]));
  const bottom = Math.max(...parts.map((p) => p.y + p.art[3]));
  const w = Math.max(1, right - left);
  const h = Math.max(1, bottom - top);
  const fit = size / Math.max(w, h);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  return (
    <span className={cn("relative block shrink-0", className)} style={{ width: size, height: size }} aria-hidden>
      <span className="absolute" style={{ width: w * scale, height: h * scale, left: (size - w * scale) / 2, top: (size - h * scale) / 2 }}>
        {parts.map(({ f, x, y }, i) => (
          <span
            key={i}
            className="absolute"
            style={{
              left: (x - left) * scale,
              top: (y - top) * scale,
              width: f[2] * scale,
              height: f[3] * scale,
              backgroundImage: `url(${IMAGE})`,
              backgroundPosition: `${-f[0] * scale}px ${-f[1] * scale}px`,
              backgroundSize: `${atlas.width * scale}px ${atlas.height * scale}px`,
              imageRendering: scale >= 1 ? "pixelated" : "auto",
            }}
          />
        ))}
      </span>
    </span>
  );
}
