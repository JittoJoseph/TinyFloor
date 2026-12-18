import { useSyncExternalStore } from "react";
import atlas from "shared-protocol/catalog/atlas.json";
import artJson from "shared-protocol/catalog/art.json";
import { FLOORS, TILE } from "shared-protocol/shell";
import { cn } from "web-shared/lib/utils";
import { CATALOG_BY_ID, FLOOR_COLORS } from "@/lib/editor/model";

const FRAMES = atlas.frames as unknown as Record<string, [number, number, number, number]>;
const ART = artJson as unknown as Record<string, [number, number, number, number]>;
const IMAGE = `/${atlas.image}`;

/**
 * Things laid out on a patch of floor, drawn to one scale so they sit where
 * they would: the patch (its colour, if it's a carpet) [w, h] in pixels, and
 * the things on it from its top left.
 */
const depth = ({ frame, y }: { frame: string; y: number }) => (CATALOG_BY_ID.get(frame)?.mount === "rug" ? -1e6 : 0) + y + (FRAMES[frame]?.[3] ?? 0);

export function Scene({ frames, size: [w, h], fit, floor }: { frames: Array<{ frame: string; x: number; y: number }>; size: [number, number]; fit: number; floor?: string }) {
  const scale = fit / Math.max(w, h);
  return (
    <span className="relative block shrink-0" style={{ width: w * scale, height: h * scale }} aria-hidden>
      {floor && <FloorTile floor={floor} tile={TILE * scale} className="absolute inset-0 rounded-[2px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]" />}
      {/* As on the floor: rugs under everything, then further back first, what stands lower down in front. */}
      {[...frames].sort((a, b) => depth(a) - depth(b)).map(({ frame, x, y }, i) => {
        const f = FRAMES[frame];
        if (!f) return null;
        return (
          <span
            key={i}
            className="absolute"
            style={{
              left: x * scale,
              top: y * scale,
              width: f[2] * scale,
              height: f[3] * scale,
              backgroundImage: `url(${IMAGE})`,
              backgroundPosition: `${-f[0] * scale}px ${-f[1] * scale}px`,
              backgroundSize: `${atlas.width * scale}px ${atlas.height * scale}px`,
            }}
          />
        );
      })}
    </span>
  );
}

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

// ---------- floors ----------

/** The floor sheet: the room builder's floors and the pack's (lab/build.mjs). */
const SHEET = `/${atlas.sheet}`;
const tiles = new Map<string, string>();
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

/** Each floor's plain tile, cut from the sheet once, as a picture to repeat. */
function loadTiles() {
  loading ??= (async () => {
    const image = new Image();
    image.src = SHEET;
    await image.decode();
    const columns = image.width / TILE;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = TILE;
    const context = canvas.getContext("2d")!;
    for (const [floor, index] of Object.entries(FLOORS)) {
      context.clearRect(0, 0, TILE, TILE);
      context.drawImage(image, (index % columns) * TILE, Math.floor(index / columns) * TILE, TILE, TILE, 0, 0, TILE, TILE);
      tiles.set(floor, canvas.toDataURL());
    }
    listeners.forEach((listener) => listener());
  })().catch(() => {
    loading = null;
  });
}

function useTile(floor: string): string | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      loadTiles();
      return () => listeners.delete(listener);
    },
    () => tiles.get(floor),
    () => undefined,
  );
}

/** A patch of a floor as it's laid: its own tile, repeated, each this many pixels; its colour until the tile's in. */
export function FloorTile({ floor, tile, className }: { floor: string; tile: number; className?: string }) {
  const src = useTile(floor);
  return (
    <span
      className={cn("block", className)}
      style={{
        backgroundColor: FLOOR_COLORS[floor],
        backgroundImage: src ? `url(${src})` : undefined,
        backgroundSize: `${tile}px ${tile}px`,
        imageRendering: "pixelated",
      }}
      aria-hidden
    />
  );
}

// ---------- pictures for the panel ----------

const loaded = new Map<string, Promise<HTMLImageElement>>();
function picture(src: string): Promise<HTMLImageElement> {
  if (!loaded.has(src)) {
    const image = new Image();
    image.src = src;
    loaded.set(
      src,
      image.decode().then(
        () => image,
        (error) => {
          loaded.delete(src);
          throw error;
        },
      ),
    );
  }
  return loaded.get(src)!;
}

/** An item's own pixels: [left, top, width, height] within its frame. */
export function artBox(id: string): [number, number, number, number] {
  const f = FRAMES[id] ?? [0, 0, TILE, TILE];
  const art = ART[id] ?? [0, 0, f[2], f[3]];
  return [art[0], art[1], Math.max(1, art[2] - art[0]), Math.max(1, art[3] - art[1])];
}

/**
 * The scale an item's picture is shown at in the panel, and how many columns
 * it takes: one and a half times, or its own size, in one column, then two,
 * then three (whole device pixels, so it stays crisp), so a long table spans
 * the row instead of shrinking to a strip.
 */
export function thingFit(id: string, [one, two, three]: [number, number, number], height: number): { scale: number; span: 1 | 2 | 3 } {
  const [, , w, h] = artBox(id);
  const scales = [1.5, 1];
  for (const [span, width] of [[1, one], [2, two], [3, three]] as const) {
    const scale = scales.find((s) => w * s <= width && h * s <= height);
    if (scale) return { scale, span };
  }
  // Too big even at its own size (a large rug): as large as fits, in one column or two.
  const fits = [one, two].map((width) => Math.min(width / w, height / h));
  return fits[1] > fits[0] * 1.2 ? { scale: fits[1], span: 2 } : { scale: fits[0], span: 1 };
}

/** An item at a set scale: only its own pixels, crisp. */
export function Thing({ id, scale, className }: { id: string; scale: number; className?: string }) {
  const f = FRAMES[id] ?? [0, 0, TILE, TILE];
  const [left, top, w, h] = artBox(id);
  return (
    <span
      className={cn("block shrink-0", className)}
      style={{
        width: w * scale,
        height: h * scale,
        backgroundImage: `url(${IMAGE})`,
        backgroundPosition: `${-(f[0] + left) * scale}px ${-(f[1] + top) * scale}px`,
        backgroundSize: `${atlas.width * scale}px ${atlas.height * scale}px`,
        // Whole device pixels stay sharp; anything between is smoothed rather than losing rows.
        imageRendering: (scale * 2) % 1 === 0 ? "pixelated" : "auto",
      }}
      aria-hidden
    />
  );
}

const scenes = new Map<string, string>();
const drawing = new Set<string>();
const sceneListeners = new Set<() => void>();

/** Draws a scene at full size, then takes it down by halves to the size shown: small, it still reads as the floor does. */
async function drawScene(frames: Array<{ frame: string; x: number; y: number }>, [w, h]: [number, number], floor: string | undefined, [tw, th]: [number, number]): Promise<string> {
  const [items, sheet] = await Promise.all([picture(IMAGE), floor ? picture(SHEET) : null]);
  let canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w, h];
  const context = canvas.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  if (sheet && floor) {
    const index = FLOORS[floor] ?? FLOORS.plank;
    const columns = sheet.width / TILE;
    const [sx, sy] = [(index % columns) * TILE, Math.floor(index / columns) * TILE];
    for (let y = 0; y < h; y += TILE) for (let x = 0; x < w; x += TILE) context.drawImage(sheet, sx, sy, TILE, TILE, x, y, TILE, TILE);
  }
  for (const { frame, x, y } of [...frames].sort((a, b) => depth(a) - depth(b))) {
    const f = FRAMES[frame];
    if (f) context.drawImage(items, f[0], f[1], f[2], f[3], x, y, f[2], f[3]);
  }
  while (canvas.width / 2 >= tw && canvas.height / 2 >= th) {
    const half = document.createElement("canvas");
    [half.width, half.height] = [Math.round(canvas.width / 2), Math.round(canvas.height / 2)];
    const halfContext = half.getContext("2d")!;
    halfContext.imageSmoothingQuality = "high";
    halfContext.drawImage(canvas, 0, 0, half.width, half.height);
    canvas = half;
  }
  const out = document.createElement("canvas");
  [out.width, out.height] = [tw, th];
  const outContext = out.getContext("2d")!;
  outContext.imageSmoothingEnabled = tw < canvas.width;
  outContext.imageSmoothingQuality = "high";
  outContext.drawImage(canvas, 0, 0, tw, th);
  return out.toDataURL();
}

/**
 * Things laid out on a patch of floor (a carpet, if it has one), fitted into
 * a box and drawn once as a picture: what an area looks like put down.
 */
export function ScenePicture({ frames, size: [w, h], floor, box: [bw, bh], className }: { frames: Array<{ frame: string; x: number; y: number }>; size: [number, number]; floor?: string; box: [number, number]; className?: string }) {
  const fit = Math.min(bw / w, bh / h, 1);
  const [cw, ch] = [Math.round(w * fit), Math.round(h * fit)];
  const ratio = typeof window === "undefined" ? 2 : Math.min(3, Math.ceil(window.devicePixelRatio || 1));
  const key = JSON.stringify([frames, w, h, floor, cw, ch, ratio]);
  const src = useSyncExternalStore(
    (listener) => {
      sceneListeners.add(listener);
      if (!scenes.has(key) && !drawing.has(key)) {
        drawing.add(key);
        drawScene(frames, [w, h], floor, [cw * ratio, ch * ratio])
          .then((url) => {
            scenes.set(key, url);
            sceneListeners.forEach((one) => one());
          }, () => {})
          .finally(() => drawing.delete(key));
      }
      return () => sceneListeners.delete(listener);
    },
    () => scenes.get(key),
    () => undefined,
  );
  return (
    <span className={cn("relative block shrink-0", className)} style={{ width: cw, height: ch }} aria-hidden>
      {src ? <span className="block size-full bg-[length:100%_100%]" style={{ backgroundImage: `url(${src})` }} /> : <span className="block size-full rounded-[3px] bg-foreground/[0.05]" />}
    </span>
  );
}
